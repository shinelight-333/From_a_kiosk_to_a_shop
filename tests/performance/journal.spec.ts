import { test, expect, type Page } from '@playwright/test'
import { ask, button, growKiosk, growStore, observe, seed } from '../e2e/driver'
import type { SimulationProgress } from '@shared/economy'
import type { SaveView } from '@contracts/save'
import type { GameSnapshot } from '@contracts/economy'
import type { JournalReplies, Selection } from '@shared/journal'

// П313 готовит одну базу на оба профиля. При сбое не читаем файлы от предыдущего прогона.
test.describe.configure({ mode: 'serial' })
let checkpoint: string
let fullJournal: string
let reference: GameSnapshot
const tab = 'step-21-7'

async function open(page: Page) {
  await observe(page)
  await page.addInitScript(id => sessionStorage.setItem('kiosk.tab', id), tab)
  await page.goto('/')
}

// Наблюдаем запись позиции, не меняя ни данные, ни границу транзакции.
// Сообщение доставляется в окно, которое нажимает штатную кнопку остановки.
async function stopAt(page: Page, limit: number) {
  await page.evaluate(() => {
    const { gameWorker } = window as unknown as { gameWorker: Worker }
    gameWorker.addEventListener('message', ({ data }) => {
      if (data.type !== 'benchmark_limit') return
      performance.mark('stop')
      Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'Остановить симуляцию')!.click()
    })
  })
  await page.workers()[0]!.evaluate(limit => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args)
      if (this.name === 'simulations' && args[0].lastConfirmedSequence >= limit) {
        IDBObjectStore.prototype.put = put
        self.postMessage({ type: 'benchmark_limit' })
      }
      return request
    }
  }, limit)
}

async function position(page: Page) {
  await expect(button(page, 'Продолжить симуляцию')).toBeVisible({ timeout: 600_000 })
  return page.evaluate(() => (window as unknown as { currentView: SaveView }).currentView.simulation!)
}

test('П313. Подготовка сети и остановка перед последней тысячей записей', async ({ page }) => {
  await open(page)
  await expect(button(page, 'Начать игру')).toBeVisible()
  await seed(page)
  await button(page, 'Начать игру').click()
  await expect(page.getByRole('heading', { name: 'На полках' })).toBeVisible()
  const { run, snapshot } = await growStore(page, await growKiosk(page))
  await run('open_second_store', { expectedRevision: (await snapshot()).revision,
    amount: 500000, copyPrices: false, copyRules: false }, 'network')
  await run('next_morning', {}, 'network_day')
  const game = await snapshot()
  for (const storeId of [game.storeId, game.second!.storeId]) {
    for (const productId of ['water', 'milk', 'bread']) {
      await run('enable_automation_rule', { storeId, expectedRevision: (await snapshot()).revision,
        settings: { productId, threshold: 5, initialTarget: 18,
          supplierId: 'city_warehouse', cashReserve: 0, wholesaleFallback: 'skip' } }, storeId + productId)
    }
  }
  console.log('Сеть', game.day, game.lastEventSequence)
  await stopAt(page, 9000)
  const result = await ask(page, 'start_simulation', { expectedRevision: (await snapshot()).revision,
    confirmed: true, days: 90 }, 'cmd_benchmark')
  expect(result.payload).toMatchObject({ commandResult: { status: 'accepted', simulation: { stopReason: 'user' } } })
  const saved = await position(page)
  console.log('Остановка', saved)
  expect(saved.lastConfirmedSequence).toBeGreaterThanOrEqual(9000)
  expect(saved.lastConfirmedSequence).toBeLessThan(10000)
  checkpoint = test.info().outputPath('checkpoint.json')
  await page.context().storageState({ indexedDB: true, path: checkpoint })
})

async function resources(page: Page) {
  return page.evaluate(async () => ({
    bytes: (await navigator.storage.estimate()).usage,
    heap: (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize,
  }))
}

async function measureRun(page: Page, initial: SimulationProgress) {
  await stopAt(page, 10000)
  await page.evaluate(() => {
    const { gameWorker } = window as unknown as { gameWorker: Worker }
    const ticks: number[] = []
    let frames = 0
    const frame = () => { frames++; nextFrame = requestAnimationFrame(frame) }
    let nextFrame = requestAnimationFrame(frame)
    gameWorker.addEventListener('message', ({ data }) => {
      if (data.type !== 'simulation_progress') return
      if (data.payload.status === 'running' && !data.payload.stopping) ticks.push(performance.now())
      if (data.payload.status === 'paused') {
        cancelAnimationFrame(nextFrame)
        const end = performance.now()
        const seconds = (end - performance.getEntriesByName('resume')[0]!.startTime) / 1000
        const gaps = ticks.slice(1).map((t, i) => t - ticks[i]!)
        Object.assign(window, { stats: { seconds, fps: frames / seconds,
          progressHz: ticks.length / seconds, maxGap: Math.max(...gaps),
          stopMs: end - performance.getEntriesByName('stop')[0]!.startTime } })
      }
    })
    performance.mark('resume')
    Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'Продолжить симуляцию')!.click()
  })
  await expect(button(page, 'Остановить симуляцию')).toBeVisible()
  const end = await position(page)
  const stats = await page.evaluate(() => (window as unknown as { stats: { seconds: number } }).stats)
  console.log('Симуляция', stats, { daysPerSecond: (end.completedDays - initial.completedDays) / stats.seconds,
    operationsPerSecond: (end.processedOperations - initial.processedOperations) / stats.seconds }, end)
  expect(end.id).toBe(initial.id)
  expect(end.lastConfirmedSequence).toBeGreaterThanOrEqual(10000)
  expect(end.day).toBeGreaterThanOrEqual(30)
  return end
}

function summarize(samples: number[]) {
  const values = samples.slice(1).sort((a, b) => a - b)
  expect(values).toHaveLength(5)
  return [samples[0]!, values[2]!, values[4]!].map(n => Math.round(n * 10) / 10)
}

// Первым кадром считаем первый rAF с новыми строками или итогами в DOM.
async function display(page: Page, filter: boolean) {
  return page.evaluate(async filter => {
    const rows = () => document.querySelectorAll('button[class*="record"]')
    const summary = () => document.querySelector('[aria-label="Итоги всех страниц"] b')
    const old = rows()[0], previous = summary()
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    const start = performance.now()
    if (filter) {
      const field = document.querySelector<HTMLSelectElement>('[aria-label="Представление журнала"]')!
      field.value = 'sales'
      field.dispatchEvent(new Event('change', { bubbles: true }))
    } else {
      Array.from(document.querySelectorAll<HTMLButtonElement>('[aria-label="Разделы финансов"] button'))
        .find(b => b.textContent === 'Журнал')!.click()
    }
    let first = 0, total = 0
    while (!first || !total) {
      await frame()
      const elapsed = performance.now() - start
      if (elapsed > 30000) throw Error('Нет страницы или итогов: ' + document.body.innerText.slice(-450))
      if (!first && rows().length && rows()[0] !== old) first = elapsed
      if (!total && summary() && summary() !== previous) total = elapsed
    }
    return { first, total, count: summary()!.textContent, ids: Array.from(rows(), b => b.children[2]?.textContent) }
  }, filter)
}

async function journal(page: Page, game: GameSnapshot) {
  const { day: end, lastEventSequence: through, lastOperationSequence: operations } = game
  const filter: Selection = { start: 1, end, through, text: '', view: 'all', sources: [], types: [], products: [], kind: 'any' }
  const main: Selection = { ...filter, start: end - 6, view: 'sales', storeId: game.storeId }
  const click = (label: string) => button(page, label).click({ timeout: 10000 })
  await click('Перейти к обычной игре')
  await page.locator('header').getByRole('button', { name: 'Финансы', exact: true }).click()
  await page.getByLabel('Период отчёта').selectOption('all')
  await expect(page.getByText('Дни 1–' + end + ' включительно', { exact: false }).first()).toBeVisible()
  const measures: Record<string, number[]> = {}
  function log(name: string, value: number) {
    (measures[name] ??= []).push(value)
  }
  // Обычное представление скрывает проверки без срабатывания и неизменившиеся цели.
  const hidden = await page.evaluate(() => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open('KioskToRetailNetworkDB')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const events = db.transaction('gameEvents').objectStore('gameEvents').getAll()
      events.onerror = () => reject(events.error)
      events.onsuccess = () => resolve(events.result.filter(e =>
        (e.type === 'rule_checked' && e.evaluation.result === 'threshold') ||
        (e.type === 'adaptation_calculated' && e.details.previousTarget === e.details.newTarget)).length)
      db.close()
    }
  }))
  console.log('Скрыто в общем виде', hidden)
  let sales = '', id = ''
  for (let i = 0; i < 6; i++) {
    const all = await display(page, false)
    expect(all.count).toBe(through - hidden + ' / ' + operations)
    expect(all.ids).toHaveLength(50)
    log('page', all.first)
    log('totals', all.total)
    await click('Фильтры')
    await click('7 дней')
    await page.getByLabel('Точка журнала').selectOption(game.storeId)
    await expect(page.getByLabel('Итоги всех страниц')).toBeVisible()
    const result = await display(page, true)
    expect(result.ids).toHaveLength(50)
    sales = result.count!
    id = result.ids[0]!
    log('sales', result.first)
    log('salesTotals', result.total)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.getByRole('dialog', { name: 'Журнал', exact: true }).getByRole('button', { name: '← Назад' }).click()
  }
  console.log('Объём', through, operations, 'продажи', sales, id)
  async function timed(label: string, name: string, fields: object) {
    const start = performance.now()
    const response = await ask(page, name, fields)
    log(label, performance.now() - start)
    expect(response.type).toBe('query_result')
    return response.payload
  }
  const batch = (filter: Selection, before = through + 1) => ({ filter, before, limit: 50 })
  for (let i = 0; i < 6; i++) {
    for (const [label, selection] of Object.entries({
      byId: { ...filter, text: id }, byName: { ...filter, text: 'Вода' },
      compound: { ...main, products: ['water'], sources: ['customer'], kind: 'operation' } as Selection,
    })) {
      const { rows } = await timed(label, 'journal_page', batch(selection)) as JournalReplies['journal_page']
      expect(rows.length).toBeGreaterThan(0)
      if (label === 'byId') expect(rows.some(row => row.id === id)).toBe(true)
    }
    expect(await timed('card', 'journal_card', { id, through })).toMatchObject({ card: { row: { id } } })
    expect(await timed('period', 'get_period_report', { start: end - 29, end })).toMatchObject({
      start: end - 29, end, closing: { cash: game.cashBalance + game.second!.cashBalance },
    })
    const audit = await timed('audit', 'audit_period', { start: 1, end, through }) as JournalReplies['audit_period']
    expect(audit).toMatchObject({ status: 'verified', issues: [], differentDays: [] })
    for (const row of [...audit.checks, ...audit.inventory]) expect(row.actual).toBe(row.expected)
  }
  console.log('мс', Object.fromEntries(Object.entries(measures).map(([k, values]) => [k, summarize(values)])))
  // Полный обход независимо от подсчёта итогов в окне.
  let number = through, matches = 0
  let before: number | null = through + 1
  while (before !== null) {
    const data = (await ask(page, 'journal_page', batch({ ...filter, firstSequence: 1 }, before))).payload as JournalReplies['journal_page']
    for (const row of data.rows) {
      if (row.number !== number--) throw Error('Нарушена последовательность журнала у ' + row.id)
      if (row.type === 'sale' && row.storeId === main.storeId && row.day >= main.start) matches++
    }
    before = data.next
  }
  expect(number).toBe(0)
  expect(sales).toBe(matches + ' / ' + matches)
  expect((await ask(page, 'get_game_snapshot')).payload).toEqual(game)
}

for (const mobile of [false, true]) {
  const profile = mobile ? 'mobile' : 'desktop'
  test.describe(profile, () => {
    test.use({ isMobile: mobile, hasTouch: mobile, ...(mobile ? { viewport: { width: 390, height: 844 } } : {}) })
    test('П139. Продолжение до 10 000 записей', async ({ page, browser }) => {
      await page.context().setStorageState(checkpoint)
      await open(page)
      const initial = await position(page)
      console.log(profile, browser.version(), 'До', await resources(page))
      const end = await measureRun(page, initial)
      console.log('После', await resources(page))
      const game = (await ask(page, 'get_game_snapshot')).payload as GameSnapshot
      expect(game.lastEventSequence).toBe(end.lastConfirmedSequence)
      if (!mobile) {
        reference = game
        fullJournal = test.info().outputPath('journal.json')
        await page.context().storageState({ indexedDB: true, path: fullJournal })
      } else if (game.lastEventSequence === reference.lastEventSequence) {
        expect(game).toEqual(reference)
      }
      await page.reload()
      expect(await position(page)).toEqual(end)
      expect((await ask(page, 'get_game_snapshot')).payload).toEqual(game)
    })

    test('П137, П315. Загрузка, журнал, поиск и сверка', async ({ page }) => {
      await page.context().setStorageState(fullJournal)
      const errors: string[] = []
      page.on('pageerror', e => errors.push(e.message))
      await page.addInitScript(() => {
        function ready() {
          if (document.body?.innerText.includes('Продолжить симуляцию')) performance.mark('loaded')
          else requestAnimationFrame(ready)
        }
        requestAnimationFrame(ready)
      })
      const loads = []
      for (let i = 0; i < 6; i++) {
        if (i) await page.reload()
        else await open(page)
        await expect(button(page, 'Продолжить симуляцию')).toBeVisible()
        await page.waitForFunction(() => performance.getEntriesByName('loaded').length)
        loads.push(await page.evaluate(() => performance.getEntriesByName('loaded')[0]!.startTime))
        const game = await page.evaluate(() => (window as unknown as { currentView: SaveView }).currentView.snapshot!)
        expect(game).toEqual(reference)
      }
      console.log('Загрузка', summarize(loads), reference.day, reference.lastEventSequence, reference.lastOperationSequence)
      const run = await position(page)
      const start = performance.now()
      const cold = await ask(page, 'audit_period', { start: 1, end: run.day, through: run.lastConfirmedSequence })
      console.log('Сверка с чтением архива, мс', Math.round(performance.now() - start))
      expect(cold.payload).toMatchObject({ status: 'verified', issues: [], differentDays: [] })
      const result = await ask(page, 'simulation_report', { simulationId: run.id, through: run.lastConfirmedSequence })
      const report = (result.payload as JournalReplies['simulation_report']).report!
      expect(report).toMatchObject({ issues: [], differentDays: [], operations: run.processedOperations,
        visits: run.processedVisits, entries: run.lastConfirmedSequence - run.firstSequence + 1 })
      expect(report.checks.map(c => c.difference)).toEqual([0, 0, 0, 0, 0])
      await journal(page, reference)
      expect(errors).toEqual([])
    })

    test('П317. Страница журнала и пауза во время отчёта', async ({ page }) => {
      // Берём копию более раннего сохранения, чтобы торговля не вышла за 10 000.
      await page.context().setStorageState(checkpoint)
      await open(page)
      const run = await position(page)
      await button(page, 'Перейти к обычной игре').click()
      await expect(button(page, 'Продолжить')).toBeVisible()
      const filter: Selection = { start: 1, end: run.day, through: run.lastConfirmedSequence,
        text: '', view: 'all', sources: [], types: [], products: [], kind: 'any' }
      const start = performance.now()
      const elapsed: Record<string, number> = {}
      async function send(name: string, fields: object, commandId?: string) {
        const response = await ask(page, name, fields, commandId)
        elapsed[name] = Math.round(performance.now() - start)
        return response
      }
      const [resume, report, list, pause] = await Promise.all([
        send('resume_trading', {}, 'cmd_resume_bench'),
        send('get_period_report', { start: 1, end: run.day }),
        send('journal_page', { filter, before: filter.through + 1, limit: 50 }),
        send('pause_trading', {}, 'cmd_pause_bench'),
      ])
      console.log('Очередь, мс с начала', elapsed)
      for (const result of [resume, pause]) {
        expect(result).toMatchObject({ type: 'commit_batch', payload: { commandResult: { status: 'accepted' } } })
      }
      expect(report.payload).toMatchObject({ start: 1, end: run.day })
      expect((list.payload as JournalReplies['journal_page']).rows).toHaveLength(50)
      const saved = (await ask(page, 'get_game_snapshot')).payload
      expect(saved).toMatchObject({ isPaused: true, phase: 'trading' })
      await page.reload()
      await expect(button(page, 'Посмотреть состояние')).toBeVisible()
      expect((await ask(page, 'get_game_snapshot')).payload).toEqual(saved)
      expect((await ask(page, 'get_reconciliation')).payload).toMatchObject({ ok: true })
    })
  })
}
