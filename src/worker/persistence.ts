import { branches, working, isNetworkMode, SECOND } from '@shared/network'
import { firstMorning } from '@application/game/first-morning'
import { DAY_MS, TradingClock } from '@application/clock/trading'
import { completeChecks, recoverSimulation, serveUntil, simulatePeriod } from '@application/simulation/day'
import type { CommandResult } from '@shared/economy'
import { progress, SimulationRun } from './simulation'
import { feedback, outcome, visibleFloor } from './street'
import { restoreKiosk, type Kiosk } from '@application/game/kiosk'
import { snapshot } from '@application/journal/ledger'
import { balanced, validateSave } from '@application/persistence/validate'
import { SaveError, type Delta, type SavedGame } from '@application/ports/save'
import { isEconomyRequest, isSimulationRequest, isStopRequest, record } from '@contracts/economy'
import type { Feedback, SaveMessage, SaveView } from '@contracts/save'
import { isSnapshotQuery, PROTOCOL_VERSION } from '@contracts/worker-messages'
import { prepareMorning } from '@infrastructure/random/morning'
import { randomStream } from '@infrastructure/random/xoshiro'
import { readJournal } from './journal'
import { database } from '@infrastructure/storage/database'
import { SAVE_VERSION } from '@infrastructure/storage/format'
import { SaveStore } from '@infrastructure/storage/save-store'
import { alive, owns, registerSession, type Owner } from '@infrastructure/session/ownership'
import { commitBatch, createHandler } from './message-handler'

type Session = { save: SavedGame, owner: Owner }
type Notify = (message: SaveMessage) => void

function describe(error: unknown) {
  if (error instanceof SaveError) return { code: error.code, message: error.message }
  if (error instanceof Error && error.name === 'VersionError') {
    return { code: 'version', message: 'Обновите приложение для чтения более новой базы.' }
  }
  if (error instanceof Error && error.name === 'QuotaExceededError') {
    return { code: 'quota', message: 'Освободите место на устройстве и повторите загрузку. История сохранена.' }
  }
  return { code: 'storage', message: 'Проверьте доступ к локальному хранилищу и повторите загрузку. Не очищайте данные сайта.' }
}

export function persistentWorker(notify: Notify) {
  const sessionId = crypto.randomUUID()
  const db = database((save, archive) => {
    validateSave(save)
    if (save.needsAudit || !balanced(save) || !restoreKiosk(save, archive).reconciliation().ok) {
      throw new SaveError('corrupt', 'Сохранение не сходится с журналом. Обновление отменено.')
    }
  })
  let store: SaveStore
  let current: Session | null = null
  let kiosk: Kiosk | null = null
  let running: SimulationRun | undefined
  let channel: BroadcastChannel | undefined
  let failed = false
  let usage: number | null = null
  let queue = Promise.resolve()
  let waiting = false
  const clock = new TradingClock()
  let restored = false
  let lastWrite = 0
  let framePending = false

  const owner = () => current !== null && owns(current.owner, store.identity)
  const status = (payload: string) => notify({ type: 'storage_status', payload })
  function view(): SaveView {
    const save = current?.save
    const street = { restored, ...visibleFloor(save),
      history: save?.results?.map(outcome) ?? [] }
    const network: SaveView['network'] = save?.activity && save.day.second && {
      floors: working(save.day).map(p => visibleFloor(save, p.storeId)),
      totals: [save.day, ...working(save.day)].map(p => save.plan.filter(v => (v.storeId ?? save.day.storeId) === p.storeId).length),
      mode: save.mode && (save.mode === 'network' || [save.day, ...working(save.day)].some(p => p.storeId === save.mode))
        ? save.mode : (save.day.second.activationDay === save.day.day ? SECOND : 'network'),
      activity: save.activity,
      secondFloor: visibleFloor(save, SECOND),
      secondTotal: save.plan.filter(visit => visit.storeId === SECOND).length,
    }
    const run = save?.simulation
    const simulation = run && progress(run)
    return { street, ...(simulation ? { simulation } : {}), ...(network ? { network } : {}), needsAudit: !!save?.needsAudit, sessionId, owner: owner(), pending: current?.owner.request?.sessionId === sessionId,
      snapshot: save ? snapshot(save.day) : null, savedAt: save?.savedAt ?? '',
      total: save?.plan.length ?? 0, processed: save?.nextVisit ?? 0, usage }
  }
  // Одноразовые подсказки для интерфейса. Загрузка архива их не создаёт.
  const messages: Feedback[] = []
  async function commit(active: Session, delta: Delta) {
    active.save = await store.commit(active.save, active.owner, delta)
    lastWrite = performance.now()
    if (delta.entries[0]?.executionMode !== 'simulation') messages.push(...feedback(delta.entries))
  }
  function show() {
    const payload = view()
    if (messages.length) payload.feedback = messages.splice(0)
    notify({ type: 'storage_result', payload })
  }
  function signal() { channel?.postMessage('refresh') }

  async function reload() {
    messages.length = 0
    clock.running = false
    current = await store.inspect()
    if (current) {
      validateSave(current.save)
      if (!balanced(current.save)) current.save.needsAudit = true
    }
    restored = current?.save.day.phase === 'trading'
    kiosk = null
    if (current && owner() && !current.save.needsAudit &&
      (current.save.day.pendingRuleChecks?.length || current.save.simulation?.status === 'running')) {
      const game = restoreKiosk(current.save, await store.archive(current.save.day.gameId, current.save.day.revision))
      if (!game.reconciliation().ok) current.save.needsAudit = true
      else {
        const active = current
        const run = active.save.simulation
        const save = (delta: Delta) => commit(active, delta)
        if (run?.status === 'running') await recoverSimulation(game, run, save)
        else await completeChecks(game, save)
        kiosk = game
        signal()
      }
    }
  }

  async function recoverRequest() {
    // Владелец мог закрыться между проверкой блокировки и записью запроса.
    // Снова читаем актуальную версию, не захватываем право по одному таймеру.
    const observed = current?.owner
    if (!observed || observed.request?.sessionId !== sessionId || await alive(observed)) return
    signal()
    if (!navigator.locks) await new Promise(resolve => setTimeout(resolve, 400))
    await store.request(observed, true)
    await reload()
    signal()
  }

  async function tick() {
    if (!store || !db.isOpen() || failed) return
    const wasOwner = owner()
    if (current && wasOwner) {
      if (!(await store.pulse(current.owner, current.save.day.revision, current.save.day.gameTimeMs))) return
      signal()
    }
    const token = () => [current?.owner.ownershipVersion, current?.save.day.gameId,
      current?.save.savedAt, current?.owner.request?.sessionId, current?.save.day.revision].join('/')
    const old = token()
    await reload()
    await recoverRequest()
    if (old !== token() || wasOwner !== owner()) show()
  }

  function scheduleTick() {
    if (waiting || failed) return
    waiting = true
    enqueue(async () => {
      waiting = false
      try { await tick() } catch (error) {
        if (!(error instanceof SaveError && error.code === 'stale')) throw error
        await reload()
        show()
      }
    })
  }

  async function open(tabId: string) {
    status('Загрузка игры…')
    db.on('blocked', () => status('Закройте другие вкладки с игрой, чтобы обновить хранилище.'))
    db.on('versionchange', () => stop(new SaveError('version', 'Обновите страницу для работы с новой версией базы.')))
    await db.open()
    if (db.verno !== SAVE_VERSION) throw new SaveError('version', 'Приложение не поддерживает эту версию базы.')
    store = new SaveStore(db, { tabId, sessionId })
    await registerSession(sessionId)
    status('Восстановление игры…')
    await reload()
    if (current && current.owner.tabId === tabId && !await alive(current.owner)) {
      await store.request(current.owner, true)
      await reload()
    }
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel('kiosk:ownership')
      channel.onmessage = scheduleTick
    }
    setInterval(scheduleTick, 3000)
    setInterval(() => {
      if (!clock.running || framePending || failed) return
      framePending = true
      enqueue(async () => {
        try { await advance(performance.now()) } finally { framePending = false }
      })
    }, 90)
    if (navigator.storage?.estimate) {
      const estimate = await navigator.storage.estimate().catch(() => null)
      if (estimate?.quota) usage = Math.floor((estimate.usage ?? 0) * 100 / estimate.quota)
    }
    show()
    if (owner()) void store.cleanup().catch(() => { /* Задание останется до следующего запуска. */ })
  }

  async function create() {
    messages.length = 0
    clock.running = false
    restored = false
    status('Сохранение…')
    const attendance = randomStream()
    const customers = randomStream()
    const game = firstMorning('game_' + crypto.randomUUID(), attendance.draw, customers.draw)
    const save = { ...game.progress(), savedAt: new Date().toISOString(), random: [
      { streamId: 'attendance_store_001', ...attendance.state },
      { streamId: 'customers_store_001', ...customers.state },
      { streamId: 'supplier_offers', ...randomStream().state },
    ] }
    validateSave(save)
    const assigned = await store.replace(save, game.delta(0), current?.owner ?? null, current?.save.day.revision)
    current = { save, owner: assigned }
    kiosk = game
    signal()
    show()
    void store.cleanup().catch(() => { /* Незавершённое задание сохранено. */ })
  }

  async function advance(now: number) {
    if (!current || !kiosk || !clock.running || !owner()) return
    const target = clock.at(now)
    const count = current.save.nextVisit
    const active = current
    await serveUntil(kiosk, target, delta => commit(active, delta))
    kiosk.setTime(target)
    current.save.day.gameTimeMs = target
    if (target === DAY_MS) {
      clock.running = false
      await economy({ protocolVersion: PROTOCOL_VERSION, type: 'command', sessionId,
        gameId: current.save.day.gameId, messageId: crypto.randomUUID(), requestId: crypto.randomUUID(),
        commandId: 'cmd_' + crypto.randomUUID(), payload: { name: 'finish_trading' } }, current)
      return
    }
    if (now - lastWrite >= 1800) {
      current.save.savedAt = await store.manual(current.owner, current.save.day.revision, target, true)
      lastWrite = now
    }
    if (current.save.nextVisit !== count) signal()
    show()
  }

  async function economy(data: unknown, active: Session) {
    const { day } = active.save
    const requestId = record(data) ? data.requestId : null
    const reply = { protocolVersion: PROTOCOL_VERSION, messageId: crypto.randomUUID(), requestId,
      sessionId, gameId: day.gameId, revision: day.revision }
    const error = (code: string) => ({ ...reply, type: 'error', payload: { code } })
    if (isSnapshotQuery(data) && !('sessionId' in data) && !('gameId' in data)) {
      return { ...reply, type: 'query_result', payload: snapshot(day) }
    }
    if (!isEconomyRequest(data) && !isSimulationRequest(data) && !isStopRequest(data)) return error('invalid_request')
    if (data.gameId !== day.gameId || data.sessionId !== sessionId) return error('wrong_session')
    if (data.type === 'command' && !owner()) return error('read_only')
    if (data.type === 'query' && data.payload.name === 'get_game_snapshot') {
      return { ...reply, type: 'query_result', payload: snapshot(day) }
    }
    if (data.type === 'query' && data.payload.name === 'sales_statistics') {
      if (data.payload.day > day.day) return error('invalid_period')
      return { ...reply, type: 'query_result', payload: await readJournal(db, day, data.payload) }
    }
    if (data.type === 'query' && (data.payload.name === 'journal_page' ||
      data.payload.name === 'journal_totals' || data.payload.name === 'journal_card')) {
      const q = data.payload
      const range = 'filter' in q ? q.filter : q
      if (range.through > day.lastEventSequence || ('end' in range && range.end > day.day)) return error('invalid_period')
      return { ...reply, type: 'query_result', payload: await readJournal(db, day, q) }
    }
    // Архив читается по запросу истории или при первом обращении к учёту после загрузки.
    if (!kiosk) {
      kiosk = restoreKiosk(active.save, await store.archive(day.gameId, day.revision))
      if (!kiosk.reconciliation().ok && !active.save.needsAudit) {
        active.save.needsAudit = true
        clock.running = false
        show()
      }
    }
    if (active.save.needsAudit && data.type === 'command') {
      return { ...reply, type: 'command_result', commandId: data.commandId, payload: {
        status: 'refused', commandId: data.commandId, reason: 'journal_mismatch',
        operationIds: [], processedRevision: day.revision } }
    }
    const game = kiosk
    const save = (delta: Delta) => commit(active, delta)
    if (isStopRequest(data)) {
      const payload = game.previousResult(data.commandId, data.payload) ?? {
        commandId: data.commandId, status: 'refused', reason: 'simulation_inactive',
        processedRevision: day.revision, operationIds: [],
      }
      return { ...reply, type: 'command_result', commandId: data.commandId, payload }
    }
    if (isSimulationRequest(data)) {
      const before = game.snapshot()
      if (clock.running && !game.result(data.commandId)) return error('pause_required')
      const simulationId = data.payload.name === 'resume_simulation' ? data.payload.simulationId : data.commandId
      const run = new SimulationRun(simulationId, payload => notify({
        type: 'simulation_progress', protocolVersion: PROTOCOL_VERSION, sessionId, gameId: day.gameId, payload,
      }), data.commandId)
      running = run
      let result: CommandResult | undefined
      try {
        result = await simulatePeriod(game, data.commandId, data.payload, save, () => prepareMorning(active.save),
          run, active.save.simulation)
      } finally {
        running = undefined
        run.finish(active.save.day.revision, result)
      }
      const after = game.snapshot()
      const response = { ...reply, commandId: data.commandId, revision: after.revision }
      if (before.revision === after.revision) {
        if (result.simulation?.stopReason === 'user' || result.simulation?.stopReason === 'normal') {
          signal()
          show()
        }
        return { ...response, type: 'command_result', payload: result }
      }
      restored = false
      signal()
      show()
      return { ...response, type: 'commit_batch', payload: commitBatch(game, before, after, result) }
    }
    const handle = createHandler(game, sessionId, true)
    async function compareDays(start: number, end: number, through: number) {
      if (start > end) return []
      const stored = (id: string) => db.table('storeDayStates').where('[gameId+storeId+day]')
        .between([day.gameId, id, start], [day.gameId, id, end], true, true).toArray()
      const saved = await stored(day.storeId)
      const differences = game.compareDays(saved.map(row => ({ day: row.day, summary: row.networkSummary ?? row.summary }))
        .filter(i => i.summary?.throughEventSequence <= through))
      if (day.second) {
        for (const { storeId: id } of [day, ...branches(day)]) {
          const rows = id === day.storeId ? saved : await stored(id)
          differences.push(...game.compareDays(rows.filter(row => row.summary?.throughEventSequence <= through), id))
        }
      }
      return [...new Set(differences)].sort((a, b) => a - b)
    }
    if (data.type === 'query' && data.payload.name === 'simulation_report') {
      const run = active.save.simulation
      const payload = game.journal(data.payload, run)
      if (run && 'report' in payload && payload.report) {
        const report = payload.report
        report.differentDays = await compareDays(run.startDay, run.startDay + run.completedDays - 1, run.lastConfirmedSequence)
        // Пересчитываемый дневной итог сам по себе даёт только предупреждение.
        if (!active.save.needsAudit && (report.issues.length || report.checks.some(c => c.difference))) {
          active.save.needsAudit = true
          clock.running = false
          show()
        }
      }
      return { ...reply, type: 'query_result', payload }
    }
    if (data.type === 'query' && data.payload.name === 'audit_period') {
      const result = handle(data)
      if (result.type !== 'query_result' || !record(result.payload)) return result
      const { start, end, through } = data.payload
      const differentDays = await compareDays(start, end, through)
      return { ...result, payload: { ...result.payload, differentDays } }
    }
    if (data.type === 'query' || game.result(data.commandId)) return handle(data)
    if (active.save.simulation?.status === 'paused') {
      return { ...reply, type: 'command_result', commandId: data.commandId, payload: {
        status: 'refused', commandId: data.commandId, reason: 'simulation_choice_required',
        operationIds: [], processedRevision: day.revision } }
    }
    const name = data.payload.name
    if (clock.running && name !== 'finish_trading') await advance(performance.now())
    status('Сохранение…')
    const before = game.snapshot()
    if (name === 'finish_trading' && before.phase === 'trading') {
      clock.running = false
      await serveUntil(game, DAY_MS, save)
    }
    const morning = name === 'next_morning' || name === 'wait_for_morning' ? prepareMorning(active.save) : undefined
    const response = handle(data, before, morning)
    if (response.type === 'error') throw new SaveError('corrupt', 'Не удалось сверить изменения с журналом.')
    const delta = game.delta(active.save.day.lastEventSequence, data.commandId)
    if (morning && delta.day.day !== active.save.day.day) delta.morning = morning
    await commit(active, delta)
    await completeChecks(game, save)
    if (response.type === 'commit_batch' && response.payload.commandResult.status === 'accepted') {
      const state = active.save.day
      if (state.phase !== 'trading' || state.isPaused) clock.running = false
      else if (name === 'start_trading' || name === 'resume_trading' || name === 'set_game_speed') {
        restored = false
        clock.begin(state.gameTimeMs, state.speed, lastWrite)
      }
    }
    signal()
    show()
    if (response.type === 'commit_batch' && response.revision !== active.save.day.revision) {
      return { ...response, revision: active.save.day.revision,
        payload: commitBatch(game, before, game.snapshot(), response.payload.commandResult) }
    }
    return response
  }

  async function process(data: unknown) {
    if (!record(data) || data.protocolVersion !== PROTOCOL_VERSION) {
      return { type: 'error', payload: { code: 'protocol_mismatch' } }
    }
    if (data.type !== 'storage') {
      if (!current) return { type: 'error', payload: { code: 'no_game' } }
      return economy(data, current)
    }
    if (!store && data.name === 'open' && typeof data.tabId === 'string' && data.tabId) {
      await open(data.tabId)
      return
    }
    if (!store || data.sessionId !== sessionId || data.gameId !== (current?.save.day.gameId ?? null)) {
      throw new SaveError('stale', 'Обновите сведения о прохождении.')
    }
    if (!current && data.name === 'create_game') return create()
    if (!current) throw new SaveError('missing', 'Сначала начните игру.')
    if (current.save.needsAudit) return show()
    if (data.name === 'transfer' && !owner()) {
      const observed = current.owner
      signal()
      const inactive = !await alive(observed)
      if (inactive && !navigator.locks) await new Promise(resolve => setTimeout(resolve, 400))
      await store.request(observed, inactive)
      signal()
      await reload()
      if (current.owner.request?.sessionId === sessionId) setTimeout(scheduleTick, 350)
      show()
      return
    }
    if (!owner()) throw new SaveError('stale', 'Вкладка открыта для просмотра.')
    if (isNetworkMode(data.name) && current.save.activity) {
      await store.rememberView(current.owner, current.save.day.revision, data.name)
      current.save.mode = data.name
      return show()
    }
    if (data.name === 'restart' && data.confirmed === true) return create()
    if (data.name === 'save') {
      status('Сохранение…')
      current.save.savedAt = await store.manual(current.owner, current.save.day.revision, current.save.day.gameTimeMs)
      signal()
      show()
    } else throw new SaveError('invalid', 'Действие недоступно в текущей фазе.')
  }

  function stop(reason: unknown) {
    failed = true
    kiosk = null
    notify({ type: 'storage_error', payload: describe(reason) })
  }

  function enqueue(task: () => Promise<void>) {
    queue = queue.then(async () => { if (!failed) await task() }).catch(stop)
  }

  return (data: unknown, send: (reply: unknown) => void) => {
    // Читаем только подтверждённый срез IndexedDB, без доступа к черновику очередного действия.
    if (running && current && isEconomyRequest(data) && data.type === 'query' &&
      (data.payload.name === 'journal_page' || data.payload.name === 'journal_totals' || data.payload.name === 'journal_card')) {
      void economy(data, current).then(send).catch(error => send({ type: 'error', protocolVersion: PROTOCOL_VERSION,
        requestId: data.requestId, messageId: crypto.randomUUID(), payload: describe(error) }))
      return
    }
    // Установка флага не запускает вторую задачу с правом записи. Через общую
    // очередь запрос остановки дошёл бы только после окончания всего периода.
    if (running && (isStopRequest(data) || isSimulationRequest(data) ||
      (isEconomyRequest(data) && data.type === 'command'))) {
      const reply = (payload: CommandResult) => send({
        protocolVersion: PROTOCOL_VERSION, type: 'command_result', gameId: data.gameId, sessionId,
        messageId: crypto.randomUUID(), requestId: data.requestId, commandId: data.commandId,
        revision: payload.processedRevision, payload,
      })
      const day = current?.save.day
      const deny = (reason: string) => reply({ commandId: data.commandId, status: 'refused', reason,
        processedRevision: day?.revision ?? 0, operationIds: [] })
      if (!day || data.gameId !== day.gameId || data.sessionId !== sessionId) return deny('wrong_session')
      if (!owner() || failed) return deny('read_only')
      if (!isStopRequest(data)) return deny('simulation_running')
      const previous = kiosk?.previousResult(data.commandId, data.payload)
      if (previous) return reply(previous)
      const reason = running.requestStop(data.payload.simulationId, data.commandId, reply)
      if (reason) deny(reason)
      return
    }
    enqueue(async () => {
      try {
        const reply = await process(data)
        if (reply) send(reply)
      } catch (error) {
        if (record(data) && data.type !== 'storage') {
          send({ type: 'error', protocolVersion: PROTOCOL_VERSION, messageId: crypto.randomUUID(),
            requestId: data.requestId, commandId: data.commandId, payload: describe(error) })
        }
        stop(error)
      }
    })
  }
}
