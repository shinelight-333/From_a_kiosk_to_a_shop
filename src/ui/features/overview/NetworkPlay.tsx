import { WaitingButton } from './Waiting'
import { batchFor } from '@shared/recovery'
import { useState, type ReactNode } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import type { SaveView } from '@contracts/save'
import { FIRST, working, branches, STORE_IDS, type NetworkMode } from '@shared/network'
import { kopecks } from '@shared/money'
import { decisions } from '@shared/journal'
import { names } from '@shared/hall'
import { useGame } from '../../store/morning'
import { JournalLink } from '../journal/Journal'
import { CheckHistory, Notices } from '../automation/Notices'
import { Rules } from '../automation/Rules'
import { StatisticsButton } from './SalesStatistics'
import { Morning } from './Morning'
import { Trading, Popup } from './Trading'
import { Transfer } from './Transfer'
import { Departments } from './Departments'
import { clock, money, type Play } from './play'
import s from './NetworkPlay.module.css'

type Section = 'hall' | 'buy' | 'prices'
type Panel = { index: number, page: 'sections' | 'alerts' | 'finance' | 'stock' }
type Props = Omit<Play, 'report'> & {
  view: SaveView
  game: GameSnapshot
  remember: (mode: NetworkMode) => void
  disabled: boolean
  controls: ReactNode
  tools: ReactNode
  finance: ReactNode
}

function storefront(blue: boolean) {
  return <svg viewBox="0 0 42 38" width="38" aria-hidden="true">
    <rect x="4" y="7" width="34" height="30" rx="4" fill="#f3d09d" />
    <rect x="8" y="18" width="12" height="11" rx="2" fill="#add7c8" />
    <path d="M24 37V18h9v19" fill="#1c493f" />
    <path d="M1 4h40v7H1z" fill="#fffdf3" />
    <path d="M1 1h40v4H1z M1 5h8v6a4 4 0 0 1-8 0z M17 5h8v6a4 4 0 0 1-8 0z M33 5h8v6a4 4 0 0 1-8 0z"
      fill={blue ? '#166e65' : '#be401c'} />
  </svg>
}

function Stat({ label, value }: { label: string, value: ReactNode }) {
  return <div className={s.stat}><span>{label}</span><b>{value}</b></div>
}

export function NetworkPlay({ view, game, remember, controls, tools, finance, disabled, history, command, Scene }: Props) {
  const net = view.network!
  const { notices, deliveries } = useGame(state => state.feed)
  const [mode, select] = useState(net.mode)
  const [section, change] = useState<Section>('hall')
  const [initialItem, focusItem] = useState(-1)
  const [panel, show] = useState<Panel>()
  const [ruleScope, configure] = useState<string>()
  const [greeted, dismiss] = useState(false)
  const morning = game.phase === 'morning'
  const evening = game.phase === 'evening'
  const trading = game.phase === 'trading'
  const overview = mode === 'network'
  const points = [game, ...working(game)].map((point, i) => {
    const id = STORE_IDS[i]!
    const activity = net.activity[i]!
    const visits = view.street.history.filter(v => (v.storeId ?? FIRST) === id)
    const total = net.totals?.[i] ?? (i ? net.secondTotal : view.total - net.secondTotal)
    const snapshot: GameSnapshot = { ...game, ...point, recovery: batchFor(game.recovery, id),
      revenue: kopecks(activity.revenue), grossProfit: kopecks(activity.gross) }
    const empty = point.stock.filter(item => !item.quantity &&
      !snapshot.recovery?.items.some(row => row.productId === item.id && row.quantity))
    const value = point.stock.reduce((sum, item) => sum + item.ownedTotalCost, 0)
    const active = game.automationRules?.filter(rule => rule.storeId === id && rule.enabled) ?? []
    const alerts: { tone: string, text: string, reason: string, recordId?: string }[] = []
    if (point.maintenanceDebt) alerts.push({ tone: 'debt', text: 'Долг ' + money(point.maintenanceDebt),
      reason: 'Не оплачено содержание. До погашения долга вывод из сети закрыт.' })
    for (const row of notices) {
      if (row.storeId !== id || row.supplyId || !active.some(rule => rule.lastEvaluationId === row.id)) continue
      const { result, missingCash } = row.evaluation
      const reason = result === 'cash' ? 'Не хватает ' + money(missingCash) : decisions[result]
      alerts.push({ tone: 'warning', recordId: row.id, text: names[row.product] + ' · Пропуск заказа',
        reason: (row.phase === 'morning' ? 'Утро' : clock(row.time)) + ' · ' + reason +
          (row.count > 1 ? ' · За день ' + row.count : '') })
    }
    if (empty.length) alerts.push({ tone: 'warning', text: 'Пустых полок · ' + empty.length,
      reason: 'Нет в наличии · ' + empty.map(item => item.name).join(', ') })
    if (trading && activity.gross < game.dailyMaintenance) alerts.push({ tone: 'warning',
      text: 'До покрытия расходов ' + money(game.dailyMaintenance - activity.gross),
      reason: 'Содержание ' + money(game.dailyMaintenance) + ' − валовая прибыль ' + money(activity.gross) })
    if (activity.supplies) alerts.push({ tone: 'info', text: 'Принято поставок · ' + activity.supplies,
      reason: 'На закупки сегодня потрачено ' + money(activity.purchased) })
    if (!alerts.length) alerts.push({ tone: 'info', text: 'Все товары в наличии', reason: 'На полках есть все десять товаров.' })
    const low = point.stock.find(item => item.quantity > 0 && item.quantity < 5)
    const waiting = deliveries[id]
    const status = point.maintenanceDebt || point.cashBalance < game.dailyMaintenance ? 'Мало денег' :
      waiting ? 'Ожидается поставка' : empty.length ? 'Нет товара' : low ? 'Мало товара' : 'Всё в порядке'
    return { id, status, title: 'Магазин № ' + (i + 1), activity, snapshot, value, visits, total, alerts, active: active.length,
      stocked: point.stock.length - empty.length }
  })
  const index = Math.max(0, points.findIndex(p => p.id === mode))
  const other = index ? 0 : 1
  const current = points[index]!
  const neighbor = points[other]!
  const charge = evening ? game.accrued : game.dailyMaintenance * points.length
  function go(id: NetworkMode, next: Section = section, item = -1) {
    focusItem(item)
    show(undefined)
    change(id === 'network' ? 'hall' : next)
    select(id)
    if (view.owner) remember(id)
    window.scrollTo(0, 0)
  }
  const forPoint = (storeId: string): Play['command'] => (action, done) => {
    if (action.name === 'update_purchase_cart' || action.name === 'purchase_products' ||
      action.name === 'set_consignment_price' || action.name === 'set_retail_price' || action.name === 'reset_retail_price') {
      command({ ...action, storeId }, done)
    } else command(action, done)
  }

  const send = forPoint(current.id)
  const nav = <nav aria-label="Режим просмотра" className={s.nav}>
    <button aria-pressed={overview} onClick={() => go('network')}>Сеть</button>
    <select aria-label="Выбрать магазин" value={mode} onChange={event => go(event.target.value as NetworkMode)}>
      <option value="network">Вся сеть</option>
      {points.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
    </select>
    <strong className={trading && overview ? s.timer : undefined}>
      {points.length} {points.length === 5 ? 'магазинов' : 'магазина'} · {trading ? clock(game.gameTimeMs) + ' из 02:00' : 'День ' + game.day}
    </strong>
  </nav>

  const summary = <section className={s.board} aria-label="Обзор сети">
    <div className={s.city}>
      <div className={s.map} aria-label="Карта сети">
        {points.map((p, i) => <button className={s.pin} key={p.id} data-ok={p.status === 'Всё в порядке'}
          aria-label={'Карта · ' + p.title + ' · ' + p.status} onClick={() => go(p.id, 'hall')}>
          <b>{i + 1}</b></button>)}
      </div>
      <section className={s.directory}>
        <h2>Магазины · {points.length}</h2>
        {points.map((p, i) => <div key={p.id} className={s.storeRow}>
          <button onClick={() => go(p.id, 'hall')} aria-label={'Перейти · ' + p.title}>
            {storefront(!!i)} № {i + 1}<b>{money(p.snapshot.cashBalance)} ›</b>
          </button>
          <button data-ok={p.status === 'Всё в порядке'} onClick={() => show({ index: i, page:
            p.status === 'Мало денег' ? 'finance' : 'stock' })}>
            {p.status === 'Всё в порядке' ? '✓ ' : '! '}{p.status}</button>
        </div>)}
        <div className={s.tools}><Transfer game={game} command={command} disabled={disabled} />
          {morning && <button onClick={() => configure('network')}>Автозакупки сети · Включено {points.reduce((n, p) => n + p.active, 0)}</button>}
          <WaitingButton game={game} command={command} disabled={disabled} />
          {!morning && finance}
        </div>
      </section>
    </div>
    <div className={s.totals}>
      <div className={s.balances}>
        <Stat label="В кассах сети" value={money(game.cashBalance + branches(game).reduce((n, p) => n + p.cashBalance, 0))} />
        <Stat label="Содержание за день" value={money(charge)} />
      </div>
      <div className={s.metrics}>
        <Stat label="Запасы" value={money(points.reduce((n, p) => n + p.value, 0))} />
        <Stat label="Выручка" value={money(game.revenue)} />
        <Stat label="Валовая прибыль" value={money(game.grossProfit)} />
        <Stat label={evening ? 'Результат' : 'Итог дня'} value={money(game.grossProfit - charge)} />
        <Stat label="Личные деньги" value={money(game.personalBalance)} />
      </div>
    </div>
    {morning && <div className={s.launch}>
      <button disabled={disabled} onClick={() => command({ name: 'start_trading' })}>
        Начать торговлю в сети <span aria-hidden="true">→</span>
      </button>
      <span>Общий день начнётся во всех магазинах.</span>
    </div>}
    <div className={s.cards}>
      {points.map((_, i) => {
        const point = points[i]!
        const alert = point.alerts[0]!
        const open = () => show({ index: i, page: 'sections' })
        return <article key={i} className={s.card} aria-label={point.title}>
          <div className={s.head}>
            <button onClick={open} aria-label={'Разделы · ' + point.title}>{storefront(!!i)}{point.title} ›</button>
            <strong><span>Касса · </span>{money(point.snapshot.cashBalance)}</strong>
          </div>
          <div className={s.availability}>В наличии <b>{point.stocked} из 10</b></div>
          <div className={s.stats}>
            <Stat label="Стоимость запасов" value={money(point.value)} />
            {!morning && <>
              <Stat label="Выручка" value={money(point.activity.revenue)} />
              <Stat label="Валовая прибыль" value={money(point.activity.gross)} />
            </>}
            <Stat label="Активные правила" value={point.active} />
          </div>
          {trading && <progress aria-label={'Визиты · ' + point.title} value={point.visits.length} max={point.total} />}
          <button className={s.alert} data-tone={alert.tone} onClick={() => show({ index: i, page: 'alerts' })}>
            {alert.text}{point.alerts.length > 1 && ' · ещё ' + (point.alerts.length - 1)} ›
          </button>
          <div className={s.links}>
            <button onClick={() => go(point.id, 'hall')}>{evening ? 'Итоги' : 'В зал'} ›</button>
            <span>{trading ? point.visits.length + ' из ' + point.total : 'Корзина · ' + point.snapshot.cart.length}</span>
            <button onClick={open}>Разделы ›</button>
          </div>
        </article>
      })}
    </div>
    {!evening && <Notices />}
    {morning && <div className={s.automation}>
      <StatisticsButton game={game} />
    </div>}
  </section>

  const aside = <button className={s.neighbor} data-tone={neighbor.alerts[0]!.tone}
    onClick={() => show({ index: other, page: 'alerts' })}>
    <b>№ {other + 1} · {money(neighbor.snapshot.cashBalance)}</b>
    <span>{neighbor.alerts[0]!.text} ›</span>
  </button>

  function details(i: number) {
    const point = points[i]!
    return <>
      <Stat label="Касса" value={money(point.snapshot.cashBalance)} />
      <Stat label="Стоимость запасов" value={money(point.value)} />
      <Stat label="Закупки сегодня" value={money(point.activity.purchased)} />
      <Stat label="Выручка" value={money(point.activity.revenue)} />
      <Stat label="Себестоимость продаж" value={money(point.activity.revenue - point.activity.gross)} />
      <Stat label="Валовая прибыль" value={money(point.activity.gross)} />
      <Stat label="Долг" value={money(point.snapshot.maintenanceDebt)} />
      <Stat label="Визиты" value={point.visits.length + ' из ' + point.total} />
    </>
  }

  function sheet({ index: i, page }: Panel) {
    const point = points[i]!
    return <Popup title={point.title} close={() => show(undefined)}>
      <div className={s.menu}>
        {page === 'stock' ? <Departments game={point.snapshot} history={point.visits} focus={-1}
          {...(trading ? { trading: { command, disabled } } : {})}
          {...(morning ? { morning: {
            disabled, buy: (id: GameSnapshot['stock'][number]['id']) => go(point.id, 'buy', point.snapshot.stock.findIndex(row => row.id === id)),
            command: forPoint(point.id),
          } } : {})} /> : <>
          {page === 'alerts' && point.alerts.map(alert => <div key={alert.text} data-tone={alert.tone}>
            <strong>{alert.text}</strong><p>{alert.reason}</p>
            {alert.recordId && <JournalLink recordId={alert.recordId}>Расчёт пропуска →</JournalLink>}
            {alert.tone === 'debt' && <JournalLink view="expenses" storeId={point.id}>Расходы магазина →</JournalLink>}
          </div>)}
          {page === 'finance' ? details(i) : <Stat label="В кассе" value={money(point.snapshot.cashBalance)} />}
          {!evening && <button onClick={() => go(point.id, 'hall')}>В зал магазина № {i + 1}</button>}
          {morning && <>
            <button onClick={() => go(point.id, 'buy')}>Закупка товаров</button>
            <button onClick={() => go(point.id, 'prices')}>Товары и цены</button>
            <button onClick={() => { show(undefined); configure(point.id) }}>Автозакупки</button>
          </>}
          <button onClick={() => show({ index: i, page: 'stock' })}>Остатки и дефицит</button>
          {page !== 'finance' && <button onClick={() => show({ index: i, page: 'finance' })}>Финансы магазина</button>}
          {page === 'finance' && <Transfer game={game} disabled={disabled} command={command} initial={i} />}
          <JournalLink storeId={point.id} start={game.day}>Журнал магазина →</JournalLink>
          <CheckHistory storeId={point.id} />
          <small>Включено правил · {point.active}</small>
        </>}
      </div>
    </Popup>
  }

  const navigation = <>
    {morning && <header className={s.bar}><h1>{overview ? 'Сеть' : current.title}</h1>
      <span>День {game.day} · Утро</span>{tools}</header>}
    {nav}
  </>
  return <>
    {evening ? <>{nav}{overview ? summary : <div className={s.detail}>
      <strong>{current.title}</strong>{details(index)}
      <JournalLink storeId={current.id} start={game.day}>Журнал магазина →</JournalLink>
      {aside}
    </div>}</> : morning ? overview ? <div className={s.morning}>
      {navigation}{controls}{summary}
    </div> : <Morning key={mode} snapshot={current.snapshot} controls={controls} Scene={Scene}
      command={send} disabled={disabled} demo={() => {}} network={{ business: game, initialItem, navigation: nav, tools, finance, neighbor: aside, section, change,
        greeted, dismiss: () => dismiss(true) }} /> :
      <Trading key={mode} game={current.snapshot} save={tools} Scene={Scene} history={history} disabled={disabled}
        command={command} total={current.total} street={{ ...view.street, ...(index ? net.floors?.[index - 1] ?? net.secondFloor : {}),
          history: current.visits }} network={{ navigation: nav, neighbor: aside, total: view.total, processed: view.processed,
          ...(overview ? { overview: summary } : {}) }} />}
    {panel && sheet(panel)}
    {morning && ruleScope && <Rules game={game} disabled={disabled} command={command} initial="list"
      initialStoreId={ruleScope} close={() => configure(undefined)} />}
  </>
}
