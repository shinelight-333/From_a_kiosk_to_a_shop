import { branches } from '@shared/network'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import type { SaveView } from '@contracts/save'
import type { CommandResult, SimulationAction, SimulationProgress } from '@shared/economy'
import { Icon } from '../overview/Kiosk'
import { clock, money } from '../overview/play'
import { Popup } from '../overview/Trading'
import { RunJournal } from '../journal/Journal'
import layout from '../settings/SaveScreens.module.css'
import { duration, period, storageForecast, supplies } from './period'
import s from './Simulation.module.css'

export type SimulationCommand = (action: SimulationAction, done: (result: CommandResult) => void) => void
type Props = { game: GameSnapshot, command: SimulationCommand, close: () => void }

function Hourglass() {
  return <svg className={s.hourglass} aria-hidden="true" viewBox="0 0 24 24" stroke="#542f17" strokeWidth="1.25">
    <path d="M5 4h14v2c0 3-3 5-5 6 2 1 5 3 5 6v2H5v-2c0-3 3-5 5-6-2-1-5-3-5-6z" fill="#dcf8ef" />
    <path d="M7 7h10l-5 5zM7 19l5-4 5 4z" fill="#f3a322" stroke="none" />
    <path d="M12 11v5" stroke="#f3a322" />
    <rect x="3" y="1" width="18" height="3.5" rx="1" fill="#ffca55" />
    <rect x="3" y="19.5" width="18" height="3.5" rx="1" fill="#e99a2c" />
  </svg>
}

export function SimulationButton({ open, disabled }: { open: () => void, disabled: boolean }) {
  return <button className={s.launch} disabled={disabled} onClick={open}><Hourglass />Симуляция</button>
}

export function SimulationProgressScreen({ game, run, command, close, openReport }: Props & {
  run: SimulationProgress, openReport: () => void
}) {
  const { busy, send, error } = useRequest(command)
  const paused = run.status === 'paused'
  const stopping = !paused && (busy || run.stopping)
  const state = paused ? 'Симуляция на паузе' : stopping ? 'Останавливаем…' : 'Идёт расчёт'
  const position = run.day - run.startDay + 1
  const day = position ? 'День ' + run.day + ' · ' + position + '-й из ' + run.requestedDays :
    'Начало с утра дня ' + run.startDay
  const periodLabel = run.startDay + '–' + (run.startDay + run.requestedDays - 1)
  function resume(mode: 'normal' | 'simulation') {
    send({ name: 'resume_simulation', simulationId: run.id, expectedRevision: run.revision, mode },
      mode === 'normal' ? close : undefined)
  }
  return <Screen game={game} day={run.day} phase={run.phase} title={paused ? 'Продолжение' : 'Симуляция'} error={error}
    badge={<span className={layout.badge} role="status">{paused ? 'Сохранено' : state}</span>}
    summary={<>
      <div className={s.progress}>Завершено дней · {run.percent}%<div><strong>{run.completedDays} из {run.requestedDays}</strong></div></div>
      <Row label="Запрошенный период">{periodLabel}</Row>
      <Row label="Игровой день">{run.day}</Row>
      <Row label="Впереди полных дней">{run.remainingFullDays}</Row>
      <div className={s.note}><strong>Текущее прохождение</strong>
        Операции сохраняются по мере расчёта. Время вне игры не учитывается.</div>
    </>}
    actions={paused ? <>
      <button className={layout.secondary} disabled={busy} onClick={() => resume('normal')}>Перейти к обычной игре</button>
      <button disabled={busy} onClick={() => resume('simulation')}>Продолжить симуляцию</button>
    </> : <><RunJournal run={run} className={layout.secondary}>Журнал периода</RunJournal>
    <button className={s.stop} disabled={stopping}
      onClick={() => send({ name: 'stop_simulation', simulationId: run.id })}>
      {stopping ? 'Останавливаем…' : 'Остановить симуляцию'}</button></>}>
    <h2>{paused ? state : day}</h2>
    {paused && <strong>{day}</strong>}
    <div className={s.progress}>
      <div>Завершено дней · {run.completedDays} из {run.requestedDays}<strong>{run.percent}%</strong></div>
      <progress aria-label="Завершено дней" value={run.completedDays} max={run.requestedDays} />
    </div>
    <div>
      {position > 0 && <Row label={'Визиты дня ' + run.day}>{run.nextVisit} из {run.totalVisits}</Row>}
      <small>Осталось визитов — {run.remainingVisits}. Полных дней впереди —&nbsp;{run.remainingFullDays}.</small>
    </div>
    <div>
      <Row label="Всего визитов">{run.processedVisits.toLocaleString('ru-RU')}</Row>
      <Row label="Оплаченных чеков">{run.receipts.toLocaleString('ru-RU')}</Row>
      <Row label="Поставок">{run.supplies.toLocaleString('ru-RU')}</Row>
      <Row label="Финансовых операций">{run.processedOperations.toLocaleString('ru-RU')}</Row>
    </div>
    {paused && <button className={layout.secondary} disabled={busy} onClick={openReport}>Отчёт за пройденную часть</button>}
    <div className={s.note}>{paused ? 'Операции сохранены. При переходе к обычной игре остаток периода не запустится автоматически.' :
      stopping ? 'Завершаем текущее действие и связанные проверки. Дождитесь сохранения позиции.' :
        'Можно остановить расчёт. После текущего действия сохраним позицию и все проведённые операции.'}</div>
  </Screen>
}

function useRequest(command: SimulationCommand) {
  const sending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  function send(action: SimulationAction, accepted?: () => void) {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    setError('')
    command(action, result => {
      sending.current = false
      setBusy(false)
      if (result.status === 'accepted') accepted?.()
      else setError(result.reason === 'stale_revision' ? 'Игра изменилась. Проверьте условия ещё раз.' :
        'Команда не выполнена. Проверьте состояние игры.')
    })
  }
  return { busy, send, error }
}

export function Row({ label, children }: { label: string, children: ReactNode }) {
  return <div className={s.row}><span>{label}</span><strong>{children}</strong></div>
}

export function Screen({ game, day, phase = game.phase, title, badge, summary, children, actions, error }: {
  phase?: GameSnapshot['phase']
  game: GameSnapshot, day: number, title: string, badge: ReactNode, summary: ReactNode,
  children: ReactNode, actions: ReactNode, error: string,
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }, [title])
  return <div className={layout.wrap}>
    <header className={layout.bar}>
      <strong><Icon name="kiosk" />{game.second ? 'Сеть' : game.isStore ? 'Магазин' : 'Ларёк'}</strong>
      <span>День {day} · {phase === 'morning' ? 'Утро' : phase === 'evening' ? 'Вечер' : 'День'}</span>
    </header>
    <main className={layout.main}>
      <div className={layout.title}>
        <h1 className={s.title} ref={heading} tabIndex={-1}><Hourglass />{title}</h1>{badge}
      </div>
      <div className={s.body}>
        <aside className={s.summary}>{summary}</aside>
        <section className={s.content}>{children}
          {error && <div role="alert" className={s.warning}>{error}</div>}
        </section>
      </div>
      <footer className={layout.actions + ' ' + s.actions}>{actions}</footer>
    </main>
  </div>
}

function Space({ visits }: { visits: number }) {
  const [estimate, setEstimate] = useState<StorageEstimate>()
  useEffect(() => {
    let active = true
    navigator.storage?.estimate?.().then(value => { if (active) setEstimate(value) }).catch(() => {})
    return () => { active = false }
  }, [])
  const space = storageForecast(estimate, visits)
  if (!space) return <div className={s.note}>Браузер не сообщил, сколько места доступно.
    При ошибке записи расчёт остановится.</div>
  return <div className={space.info || space.warn ? s.warning : s.space}>
    <Row label="Хранилище браузера">Занято {space.used}%</Row>
    <small>{space.projected > 100 ? 'По оценке, данные могут превысить квоту на ' + (space.projected - 100) + '%.' :
      'После запуска может быть занято около ' + space.projected + '% квоты.'} Объём зависит от числа операций.</small>
    {space.warn && <strong role="alert">Места может не хватить. Можно сократить срок.</strong>}
  </div>
}

export function SimulationSetup({ view, game, close, command, badge }: Props & { view: SaveView, badge: ReactNode }) {
  const [value, setValue] = useState('30')
  const [review, setReview] = useState(false)
  const [inventory, inspect] = useState(false)
  const { busy, send, error } = useRequest(command)
  const range = period(value, game)
  const paused = game.phase === 'trading'
  const evening = game.phase === 'evening'
  const remaining = view.total - view.processed
  const time = clock(game.gameTimeMs) + ',' + Math.floor(game.gameTimeMs % 1000 / 100)
  const { stock, enabled, total, risk, empty } = supplies(game)
  const cash = game.cashBalance + branches(game).reduce((n, p) => n + p.cashBalance, 0)
  const balances = <>
    <Row label={game.second ? 'Магазин № 1' : 'В кассе'}>{money(game.cashBalance)}</Row>
    {branches(game).map((p, i) => <Row key={p.storeId} label={'Магазин № ' + (i + 2)}>{money(p.cashBalance)}</Row>)}
    {game.isStore && <Row label="Включено правил">{enabled} из {total}</Row>}
  </>
  const label = range && (range.days === 1 ? 'День ' + range.start : 'Дни ' + range.start + '–' + range.end)
  const context = paused ? <>
    <Row label="Сегодня обработано">{view.processed} из {view.total}</Row>
    <Row label="Продолжим с">{time} · ×{game.speed}</Row>
    <Row label="Осталось визитов">{remaining}</Row>
  </> : null
  const full = range ? range.days - Number(!evening) : 0
  const visits = (evening ? 0 : remaining) + full * (game.second ? 120 * (branches(game).length + 1) : game.isStore ? 120 : 60)
  function proceed() {
    if (!range) return
    if (!review) return setReview(true)
    send({ name: 'start_simulation', days: range.days, confirmed: true, expectedRevision: game.revision }, close)
  }
  return <Screen game={game} day={game.day} title={review ? 'Перед запуском' : 'Симуляция'}
    badge={busy ? <span className={layout.badge} role="status">Запускаем…</span> : badge} error={error}
    summary={<>
      <div className={s.hero}>{review ? 'Период' : game.second ? 'Кассы сети' : 'В кассе'}
        <strong>{review && range ? duration(range.days) : money(cash)}</strong></div>
      {(review || game.second) ? balances : <>
        <Row label="На полках">{total - empty} из {total} видов</Row>
        {game.isStore && <Row label="Включено правил">{enabled} из {total}</Row>}
      </>}
      {context}
      {!paused && range && <Row label="Начало">День {range.start}</Row>}
      {game.phase === 'morning' && <Row label="Визитов сегодня">{view.total}</Row>}
      <div className={s.note}><strong>Обычные правила игры</strong>
        Продажи и автозакупки пройдут без анимаций. Расширение, переводы и помощь останутся за вами.</div>
    </>}
    actions={<>
      <button className={layout.secondary} disabled={busy} onClick={() => review ? setReview(false) : close()}>
        {review ? 'Изменить срок' : 'Отмена'}</button>
      <button disabled={busy || !range} onClick={proceed}>{busy ? 'Запускаем…' :
        review && range ? 'Запустить на ' + duration(range.days) : 'Проверить условия запуска'}</button>
    </>}>
    {review && range ? <>
      <h2>Обработать {label?.toLowerCase()}?</h2>
      <div className={s.mobile}><Row label="Период">{duration(range.days)}</Row>{balances}</div>
      {paused && <strong>Первым идёт остаток дня {game.day} · {remaining} визитов</strong>}
      <div className={s.warning}>
        <strong>{empty ? 'Пустых позиций на полках — ' + empty + ' из ' + total :
          risk ? 'Запас может закончиться' : 'Проверьте деньги на автозакупки'}</strong>
        {empty === total && enabled === 0 ? 'Без закупки не будет продаж. Расходы на содержание сохранятся.' :
          risk ? risk.label + ' · ' + risk.quantity + ' шт. без автозакупки.' :
          'Если в кассе не хватит денег, поставка может не состояться.'}
        {game.cart.length + branches(game).reduce((n, p) => n + p.cart.length, 0) > 0 && <div>Товары из корзины не будут куплены автоматически.</div>}
      </div>
      <Space visits={visits} />
      <div>Текущее сохранение изменится. Остановка сохранит проведённые операции.</div>
      <button className={layout.secondary} disabled={busy} onClick={() => inspect(true)}>
        {game.isStore ? 'Проверить запасы и правила' : 'Проверить запасы'} ›</button>
      {inventory && <Popup title={game.isStore ? 'Запасы и правила' : 'Запасы'} close={() => inspect(false)}
        cancel="Вернуться к подтверждению">
        {stock.map(item => <Row key={item.label} label={item.label}>{item.quantity} шт.
          {game.isStore && (item.enabled ? ' · правило включено' : ' · без правила')}</Row>)}
        {game.phase === 'morning' ? <button onClick={close}>К утренним настройкам</button> :
          <p>Закупить товары и изменить правила можно утром. Для этого отмените запуск.</p>}
      </Popup>}
    </> : <>
      <h2>{paused ? 'Запуск с дневной паузы' : 'Сколько дней обработать?'}</h2>
      <div className={s.presets} role="group" aria-label="Дней в периоде">
        {[1, 7, 30, 90].map(days => <button key={days} aria-pressed={range?.days === days}
          onClick={() => setValue(String(days))}>{days}</button>)}
      </div>
      <label className={s.field}>Свой срок · целое число от 1 до 365
        <span><input aria-label="Свой срок" inputMode="numeric" value={value} aria-invalid={!range}
          onChange={event => setValue(event.target.value)} />
          <strong aria-live="polite">{label}</strong></span>
      </label>
      {!range ? <div className={s.warning} role="alert">Введите целое число от 1 до 365.
        {Number(value) > 365 && <button className={layout.secondary} onClick={() => setValue('365')}>Подставить 365</button>}
      </div> : <div>{paused ? 'Остаток сегодняшнего дня' + (full ? ' и ещё ' + duration(full) : '') :
        evening ? 'Начнём со следующего утра.' : 'Считаем с сегодняшнего утра включительно.'}</div>}
      <div className={s.mobile}>{context}{balances}</div>
      <div className={s.warning}><strong>Игра изменит текущее сохранение</strong>
        Заказы и продажи попадут в журнал. {paused ? 'Отмена вернёт к паузе на скорости ×' + game.speed + '.' :
          'На следующем экране проверьте риски.'}</div>
    </>}
  </Screen>
}
