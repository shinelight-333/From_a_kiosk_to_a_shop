import { branches } from '@shared/network'
import { useLayoutEffect, useState, type ReactNode } from 'react'
import type { SaveAction, SaveFailure, SaveView } from '@contracts/save'
import { JournalLink } from '../journal/Journal'
import { CheckHistory, Notices } from '../automation/Notices'
import { PausedRules } from '../automation/Rules'
import { StatisticsButton } from '../overview/SalesStatistics'
import { RecoveryPanel } from '../overview/Recovery'
import { Evening } from '../overview/Evening'
import { FinanceButton } from '../overview/Finance'
import { Victory } from '../development/Victory'
import { Development } from '../development/Development'
import { NetworkPlay } from '../overview/NetworkPlay'
import { StartScreen, Icon } from '../overview/Kiosk'
import { Morning } from '../overview/Morning'
import { SimulationButton, SimulationProgressScreen, SimulationSetup, type SimulationCommand } from '../simulation/Simulation'
import { SimulationReport } from '../simulation/Report'
import s from './SaveScreens.module.css'

import type { Play } from '../overview/play'
import { Trading, Hall, History } from '../overview/Trading'

interface Props extends Play {
  command: Play['command'] & SimulationCommand
  view: SaveView | null
  pending: string
  error: SaveFailure | null
  retry: () => void
  send: (action: SaveAction) => void
}

const rubles = new Intl.NumberFormat('ru-RU', {
  style: 'currency', currency: 'RUB', minimumFractionDigits: 0, maximumFractionDigits: 2,
})
function money(value: number) { return rubles.format(value / 100) }
function clock(ms: number) {
  const minutes = Math.floor(ms / 60000)
  return [minutes, Math.floor(ms / 1000) % 60].map(n => String(n).padStart(2, '0')).join(':')
    + ',' + Math.floor(ms % 1000 / 100)
}

function Row({ label, children }: { label: string, children: ReactNode }) {
  return <div className={s.row}><span>{label}</span><strong>{children}</strong></div>
}

function Note({ title, children }: { title: string, children: ReactNode }) {
  return <div className={s.note}><strong>{title}</strong>{children}</div>
}

const phases = { morning: 'Утро', trading: 'День', evening: 'Вечер' }
const failures: Record<string, string> = {
  corrupt: 'Нарушена целостность сохранения', version: 'Версии не совпадают',
  quota: 'Недостаточно места', stale: 'Управление изменилось', worker: 'Связь прервана',
}

export function SaveScreens({ view, pending, error, retry, send, Scene, command, history, report }: Props) {
  const [setup, setSetup] = useState(false)
  const [reportChoice, setReportChoice] = useState<{ id: string, status: string, open: boolean }>()
  const [fromStop, setFromStop] = useState(false)
  const [records, showRecords] = useState(false)
  const [page, setPage] = useState<'game' | 'details' | 'reset' | 'inspect' | 'hall'>('game')
  const game = view?.snapshot
  useLayoutEffect(() => {
    if (game?.phase === 'trading' || game?.phase === 'evening') window.scrollTo(0, 0)
  }, [game?.phase])
  const time = view?.savedAt ? new Date(view.savedAt).toLocaleTimeString('ru-RU') : '—'
  const readOnly = !!game && !view?.owner
  const busy = !!pending || !!view?.pending
  const state = pending || (view?.pending ? 'Ожидаем передачу…' : readOnly ? 'Режим просмотра' : 'Сохранено')
  const button = (label: string, run: () => void, secondary = false) =>
    <button className={secondary ? s.secondary : undefined} disabled={busy} onClick={run}>{label}</button>
  const back = button('К игре', () => setPage('game'), true)
  const saveButton = <button className={s.badge} disabled={busy} aria-label={state + ' · Сведения о сохранении'} onClick={() => {
    setPage(page === 'details' ? 'game' : 'details')
  }}><Icon name="box" /><span role="status">{state}</span>  ›</button>

  function layout(title: string, left: ReactNode, right: ReactNode, primary: ReactNode, secondary?: ReactNode) {
    return <div className={s.wrap}>
      <header className={s.bar}>
        <strong><Icon name="kiosk" />{game ? (game.second ? 'Сеть' : game.isStore ? 'Магазин' : 'Ларёк') : 'От ларька до торговой сети'}</strong>
        {game && <span>День {game.day} · {phases[game.phase]}</span>}
      </header>
      <main className={s.main}>
        <div className={s.title}>
          <h1>{title}</h1>
          {game?.phase === 'evening' && right === null && !error &&
            <Development game={game} disabled={busy || readOnly} command={command} Scene={Scene} />}
          {game && !error ? saveButton : <span className={s.badge} role="status">
            {error ? 'Ошибка' : pending || 'Первый запуск'}</span>}
        </div>
        {right === null ? left : <div className={s.body}><section className={s.card}>{left}</section>
          <section className={s.info}>{right}</section></div>}
        <footer className={s.actions} data-primary={!!primary && !game?.bankrupt}>{secondary}{primary}</footer>
      </main>
    </div>
  }

  if (error) return layout(failures[error.code] ?? 'Не удалось сохранить или загрузить игру',
    <div role="alert"><h2>Игра приостановлена</h2><p>{error.message}</p>
      {game && <><Row label="Последняя известная запись">{time}</Row>
        <Row label="Фаза">{phases[game.phase]}</Row></>}</div>,
    <Note title="Как продолжить">{error.code === 'version'
      ? 'Откройте совместимую версию игры в этом профиле браузера. '
      : 'Повторите загрузку, чтобы проверить последнюю успешную запись. '}
      Не удаляйте данные браузера. Новая игра автоматически не создаётся.</Note>,
    <button onClick={retry}>Повторить загрузку</button>)
  if (!view) return <main className="startup"><p role="status">{pending}</p></main>

  const storage = <>
    <Row label="Место хранения">Этот браузер</Row>
    <Row label="Сохранение">Одно</Row>
  </>
  const warning = <Note title="Прогресс сохранится здесь">
    При очистке данных сайта или удалении профиля можно потерять прохождение.
    Независимой резервной копии нет.</Note>
  if (!game) return <StartScreen Scene={Scene} busy={busy} start={() => send('create_game')}>
    <p>Подтверждённые операции записываются сразу. Для продолжения откройте игру по тому же адресу в этом профиле браузера.</p>
    {storage}{warning}
  </StartScreen>

  const run = view.simulation
  const showReport = (open: boolean) => {
    if (run) setReportChoice({ id: run.id, status: run.status, open })
  }
  const reportOpen = run && reportChoice?.id === run.id && reportChoice.status === run.status ? reportChoice.open : undefined
  const finished = run?.status === 'completed' || run?.status === 'bankrupt' || run?.status === 'refused'
  if (run && run.revision === game.revision && (finished || run.status === 'paused') &&
    (reportOpen ?? (finished && !readOnly && !view.needsAudit))) {
    return <SimulationReport key={run.id} game={game} run={run} close={() => showReport(false)} />
  }
  if (view.needsAudit) return <div className={s.wrap}>
    <main className={s.main}>
      <div className={s.title}><h1>Проверка сохранения</h1></div>
      <section role="alert">
        <h2>Экономические действия остановлены</h2>
        <p>{game.isStore ? 'Магазин' : 'Ларёк'} · День {game.day}. Данные не сходятся с журналом. История доступна для просмотра.</p>
      </section>
      <div className={s.strip}><JournalLink audit>Проверить баланс</JournalLink>
        {run && (finished || run.status === 'paused') && <button onClick={() => showReport(true)}>Отчёт запуска</button>}
        <JournalLink>Журнал</JournalLink></div>
    </main>
  </div>

  const journal = <>
    <button className={s.link} onClick={() => showRecords(true)}><Icon name="ticket" />Поставки и визиты</button>
    {records && <History history={history} day={game.day} close={() => showRecords(false)} />}
  </>
  const cash = <Row label={game.second ? 'Кассы сети' : game.isStore ? 'Касса магазина' : 'Касса ларька'}>{money(game.cashBalance + branches(game).reduce((n, p) => n + p.cashBalance, 0))}</Row>
  const moment = game.phase === 'evening' ? '02:00' : clock(game.gameTimeMs)
  const visits = <Row label="Обработано визитов">{view.processed} из {view.total}</Row>
  const info = <>
    <div className={s.hero}><span>Последняя запись</span><strong>{time}</strong></div>
    <Row label="Игровая отметка">{moment} из 02:00</Row>
    <Row label="Торговля">{game.phase === 'trading' ? (game.isPaused ? 'Пауза' : 'Идёт') + ' · ×' + game.speed : phases[game.phase]}</Row>
    {cash}{visits}
  </>
  const quota = view.usage !== null && view.usage >= 75 &&
    <p role="alert">Хранилище заполнено на {view.usage}%. Освободите место, сохранив данные игры.</p>
  const transfer = button('Перенести управление', () => send('transfer'))
  if (page === 'reset' && !readOnly) return layout('Начать заново?', info,
    <div role="alert"><h2>Текущее прохождение будет удалено</h2>
      <p>Вы потеряете открытые точки, деньги в кассах, товары, личные деньги, достижения и журнал. Восстановить их будет нельзя.</p>
      <p>Новая игра начнётся с пустого ларька и 10 000 ₽.</p></div>,
    button('Начать заново', () => send('restart')), button('Отмена', () => setPage(fromStop ? 'game' : 'details'), true))

  if (page === 'details') return layout('Сохранение', info, <>
    <h2>Состояние игры</h2>
    <Note title={readOnly ? 'Только просмотр' : 'Игра сохраняется автоматически'}>
      {readOnly ? 'Изменения доступны в управляющей вкладке.' :
        'Ручная запись обновляет это прохождение. Второй копии и отката покупок не будет.'}</Note>
    {storage}{quota}{warning}
    {!readOnly && <button className={s.link} disabled={busy} onClick={() => { setFromStop(false); setPage('reset') }}>Новая игра</button>}
  </>, readOnly ? transfer : button('Сохранить', () => send('save')), back)

  if (readOnly && page !== 'inspect') return layout('Вторая вкладка', info, <>
    <h2>Управление в другой вкладке</h2>
    <Note title="Как перенести управление">Дождёмся текущего действия и сохраним игру.
      После передачи прежняя вкладка перейдёт в режим просмотра.</Note>
    <Row label="Вносить изменения">Нельзя</Row><Row label="Смотреть состояние">Можно</Row>
    <p>Показаны данные последней успешной записи.</p>
  </>, transfer, button('Остаться в режиме просмотра', () => setPage('inspect'), true))

  if (!readOnly && run && (run.status === 'running' || run.status === 'paused')) {
    return <SimulationProgressScreen key={run.status} game={game} run={run} command={command}
      openReport={() => showReport(true)}
      close={() => setPage('inspect')} />
  }
  const canSimulate = !readOnly && !game.bankrupt
  if (setup && canSimulate && (game.phase !== 'trading' || game.isPaused)) {
    return <SimulationSetup game={game} view={view} command={command} close={() => setSetup(false)}
      badge={<span className={s.badge} role="status">{state}</span>} />
  }
  function openSimulation() {
    if (game?.phase === 'trading' && !game.isPaused) {
      command({ name: 'pause_trading' }, result => {
        if (result.status === 'accepted') setSetup(true)
      })
    } else setSetup(true)
  }
  const simulation = canSimulate && <SimulationButton disabled={busy} open={openSimulation} />
  const result = run && finished &&
    <div role="status" className={s.note}><strong>{run.status === 'completed' ? 'Симуляция завершена' :
      run.status === 'bankrupt' ? 'Симуляция остановлена из-за банкротства' : 'Запуск отклонён'}</strong>
      Завершено дней — {run.completedDays} из {run.requestedDays}. Визитов — {run.processedVisits}.
      Чеков — {run.receipts}. Поставок — {run.supplies}.
      <button className={s.link} onClick={() => showReport(true)}>Отчёт запуска</button></div>
  const finance = { game, disabled: busy || readOnly, command, history, report }
  const development = <Development key={game.day} game={game} disabled={busy || readOnly} command={command} Scene={Scene} />
  const access = <FinanceButton {...finance} />
  const aid = <>
    {!game.bankrupt && result}
    <RecoveryPanel game={game} report={report} command={command} disabled={busy || readOnly} />
    {game.bankrupt && result}
    <PausedRules game={game} command={command} disabled={busy || readOnly} />
  </>
  const restart = !readOnly && button('Новая игра', () => { setFromStop(true); setPage('reset') }, true)
  if (game.bankrupt && (game.phase === 'morning' || game.isStore)) return layout('Банкротство', aid, <>
    <Note title="Как сохранить бизнес">Помощь сохраняет точки, долги, историю операций и достижения.
      Новая игра удалит текущее прохождение после подтверждения.</Note>
    {cash}<Row label="Личные деньги">{money(game.personalBalance)}</Row>
    <p>Личные деньги нельзя вернуть в кассу.</p>
    <StatisticsButton game={game} />
    {access}<JournalLink start={game.day}>Журнал →</JournalLink>{journal}
  </>, restart)
  const network = view.network && <NetworkPlay game={game} view={view} command={command} history={history}
    Scene={Scene} disabled={busy || readOnly} remember={send} finance={<FinanceButton {...finance} icon={<Icon name="cash" />} />}
    tools={<>{game.phase !== 'evening' && development}{access}</>} simulation={simulation} saveButton={saveButton}
    controls={<>{quota}{aid}</>} />
  const trophy = !readOnly && game.victory && <Victory gameId={game.gameId} result={game.victory}
    restart={() => { setFromStop(true); setPage('reset') }} />
  if (network && (game.phase === 'morning' ||
    (game.phase === 'trading' && (!view.street.restored || page === 'inspect')))) return <>{network}{trophy}</>
  if (game.phase === 'morning' && page === 'hall') return <Hall Scene={Scene} back={() => setPage('game')} />
  if (game.phase === 'morning') return <Morning snapshot={game} Scene={Scene} command={command}
    disabled={busy || readOnly} demo={() => setPage('hall')}
    kiosk={{
      finance: <FinanceButton {...finance} icon={<Icon name="cash" />} />,
      alerts: <>{quota}{aid}</>,
      goal: development,
    }}
    simulation={simulation} controls={<>{journal}<StatisticsButton game={game} />{saveButton}</>} />

  if (game.phase === 'evening') {
    const nextMorning = <button disabled={busy || readOnly}
      onClick={() => command({ name: 'next_morning' })}>Следующее утро</button>
    return <><Evening Scene={Scene} {...finance} development={development} network={network}
      simulation={simulation} tools={<>{journal}{saveButton}</>} next={game.bankrupt ? restart : nextMorning}
      notices={<>{quota}{aid}{!!game.automationRules?.length && <><Notices /><CheckHistory /></>}</>} />{trophy}</>
  }

  if (!view.street.restored || page === 'inspect') return <Trading goal={development} history={history} Scene={Scene} command={command}
    game={game} street={view.street} total={view.total} disabled={busy || readOnly} simulation={simulation} save={<>{access}{saveButton}</>} />

  return layout('Продолжение', <>
    <div className={s.clock}>
      <Row label="Торговля на паузе">×{game.speed}</Row>
      <strong>{moment}</strong> из 02:00
      <progress value={game.gameTimeMs} max={120000} />
    </div>
    {visits}<p>Осталось визитов — {view.total - view.processed}.</p>
    <p>Последняя запись в {time} · Этот браузер</p>
  </>, <>{cash}<Note title={game.isStore ? 'Магазин на паузе' : 'Ларёк на паузе'}>
    За время отсутствия игра не продвинулась. До продолжения можно посмотреть запасы.</Note></>,
  button('Продолжить торговлю · ×' + game.speed, () => command({ name: 'resume_trading' })),
  <>{simulation}{button('Посмотреть состояние', () => setPage('inspect'), true)}</>)
}
