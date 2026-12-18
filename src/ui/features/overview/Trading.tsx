import { ChoiceInfo } from './Waiting'
import { labelOf } from '@shared/network'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import type { AccountRow, Customer, Outcome, Street } from '@contracts/world'
import { speeds, type Speed } from '@shared/economy'
import { departments, names, labels, level } from '@shared/hall'
import { JournalLink } from '../journal/Journal'
import { skipDelivery, useGame } from '../../store/morning'
import { CheckHistory, Notices } from '../automation/Notices'
import { clock, money, type Play } from './play'
import { demoLanes, demoStock } from './demo'
import { Store } from './Store'
import shop from './Store.module.css'
import { Departments } from './Departments'
import { Icon, KioskBar, StreetScene } from './Kiosk'
import k from './Kiosk.module.css'
import { Popup } from './Popup'
import s from './Trading.module.css'

const reasons: Record<string, string> = {
  full_purchase: 'Полная покупка', partial_purchase: 'Частичная покупка',
  out_of_stock: 'Нет товара', price_refusal: 'Слишком дорого',
  sold: 'Продано', cancelled: 'Без основного товара', partial: 'Не хватило запаса',
}
export { Popup } from './Popup'

function SpeedBar({ paused, speed, pause, select, disabled, children }: {
  paused: boolean, speed: Speed, pause: () => void, select: (speed: Speed) => void,
  disabled?: boolean, children: ReactNode
}) {
  return <footer className={s.controls}>
    <button className={s.toggle} disabled={disabled} onClick={pause}>{paused ? 'Продолжить' : 'Пауза'}</button>
    {speeds.map(n => <button key={n} disabled={disabled} aria-pressed={speed === n}
      onClick={() => select(n)}>×{n}</button>)}
    {children}
  </footer>
}

function wishes(guest: Customer) {
  return guest.requests.map(r => names[r.productId] + ' ×' + r.requestedQuantity).join(' · ')
}

function path(guest: Customer | Outcome) {
  return guest.route?.departments.map(i => departments[i]!.title).join(' → ')
}

function result(row: Outcome) {
  const issue = row.items.find(i => i.status !== 'sold')
  return '№ ' + row.number + ' · ' + (issue ? names[issue.productId] + ' · ' + reasons[issue.status] :
    reasons[row.outcome]) + ' · ' + money(row.revenue)
}

function Visit({ row, open }: { row: Outcome, open?: () => void }) {
  return <section className={s.visit}>
    <h3>{result(row)}</h3>
    <p>Запрос и результат · {clock(row.time)}</p>
    {row.route && <p>{row.storeId && labelOf(row.storeId) + ' · '}{path(row)} → Касса {row.route.lane + 1} → Выход</p>}
    {row.route?.choice && <ChoiceInfo choice={row.route.choice} />}
    {row.items.map(i => <div key={i.productId} className={s.line}>
      <strong>{names[i.productId]} ×{i.requestedQuantity}</strong>
      <span>{i.purchasedQuantity > 0 && 'Куплено ' + i.purchasedQuantity + ' шт. '}
        {i.status === 'price_refusal' ? 'Дорого · отказ от ' + (i.requestedQuantity - i.purchasedQuantity) + ' шт.' :
          i.shortageQuantity > 0 ? 'Не хватило ' + i.shortageQuantity + ' шт.' :
          i.status === 'cancelled' ? 'Отменено без основного товара' : ''}</span>
    </div>)}
    {open && row.revenue > 0 && <button onClick={open}>Чек на {money(row.revenue)} →</button>}
    {!row.revenue && <p>Без покупки. Касса и остатки не изменились.</p>}
  </section>
}

function documentNumber(id: string) { return Number(id.split('_').at(-1)) }

function RecordDetails({ record }: { record: AccountRow }) {
  const { visit, payout, title, lines } = record
  return <section className={s.visit}>
    {visit && <Visit row={visit} />}
    {(!visit || record.receiptId) && <>
      <h3>{title}</h3>
      {lines.map(i => <div key={i.productId + String(i.consigned)} className={s.line}>
        <div><strong>{names[i.productId]}</strong>{i.consigned && ' · партия'}
          <br />{i.quantity} × {money(i.price)}
          {i.consigned && !visit && ' поставщику при продаже'}</div>
        <div>{(!i.consigned || visit) && <b>{money(i.quantity * i.price)}</b>}
          <br />{i.before} → {i.after} шт.</div>
      </div>)}
      <p><b>Касса</b> · {money(record.before)} → {money(record.after)}</p>
      <details><summary>Операция № {documentNumber(record.id)}</summary>
        <p>Изменение кассы · {money(record.amount)}</p>
        {record.receiptId && <p>Связанный чек № {documentNumber(record.receiptId)}</p>}
      </details>
      <JournalLink recordId={record.id}>Карточка операции →</JournalLink>
      {payout && <details><summary>Выплата поставщику · {money(payout.amount)}</summary>
        <p>Операция № {documentNumber(payout.id)} · В кассе осталось {money(payout.after)}</p></details>}
    </>}
  </section>
}

function DayRecords({ history, day, number, operation, storeId }: Pick<Play, 'history'> &
  { day: number, number?: number, operation?: number, storeId?: string | undefined }) {
  const [rows, setRows] = useState<AccountRow[]>()
  const [chosen, select] = useState<string>()
  const [expanded, expand] = useState(!!number || !!operation)
  const list = useRef<HTMLDivElement>(null)
  const position = useRef(0)
  useLayoutEffect(() => {
    if (!expanded && list.current) list.current.scrollTop = position.current
  }, [expanded])
  useEffect(() => history(day, items => setRows(storeId ? items.filter(row => row.storeId === storeId) : items)),
    [history, day, storeId])
  if (!rows) return <p role="status">Загрузка записей…</p>
  if (!rows.length) return <p>В этот день ещё нет операций и визитов.</p>
  const active = rows.find(row => chosen ? row.id === chosen : operation ?
    row.id.startsWith('op_') && documentNumber(row.id) === operation : number && row.visit?.number === number) ?? rows[0]!
  return <div className={s.history} data-expanded={expanded}>
    <div ref={list}>{rows.map(row => <button key={row.id} aria-pressed={active.id === row.id}
      onClick={() => { position.current = list.current?.scrollTop ?? 0; select(row.id); expand(true) }}>{row.visit ? result(row.visit) : row.title + ' · ' + money(row.amount)}</button>)}</div>
    <section className={s.record}>
      <button className={s.back} onClick={() => expand(false)}>← К списку</button>
      <RecordDetails key={active.id} record={active} />
    </section>
  </div>
}

export function History({ history, day, number, operation, close, storeId, first = 1 }: Pick<Play, 'history'> &
  { day: number, first?: number, storeId?: string, number?: number, operation?: number, close: () => void }) {
  const [date, choose] = useState(day)
  return <Popup icon={<Icon name="ticket" />} title="Поставки и визиты" close={close}>
    <div className={s.line}>
      <button disabled={date === first} onClick={() => choose(date - 1)}>← Раньше</button>
      <strong>День {date}</strong>
      <button disabled={date === day} onClick={() => choose(date + 1)}>Позже →</button>
    </div>
    {storeId && <strong>{labelOf(storeId)} · </strong>}
    <JournalLink start={first} end={day} {...(storeId ? { storeId } : {})}>Журнал</JournalLink>
    <DayRecords key={date} storeId={storeId} history={history} day={date} {...(date === day && number ? { number } : {})}
      {...(date === day && operation ? { operation } : {})} />
  </Popup>
}

interface Props extends Omit<Play, 'report'> {
  game: GameSnapshot
  street: Street
  total: number
  save: ReactNode
  goal?: ReactNode
  network?: { overview?: ReactNode, navigation: ReactNode, neighbor: ReactNode, total: number, processed: number }
  disabled: boolean
}

export function Trading({ game, street, total, save, goal, network, disabled, Scene, command, history: read }: Props) {
  const run = useGame(state => state.feed.deliveries[game.storeId])
  const { queue, secondLane, browsing, history } = street
  const [department, focus] = useState(-1)
  const lanes = [queue, secondLane]
  const departures = history.filter(row => game.gameTimeMs - row.time < 1800)
  function inspect(index: number) {
    focus(index)
    setDetail('stock')
  }
  const { isPaused, speed, gameTimeMs, stock } = game
  const units = (id: typeof stock[number]['id']) => game.recovery?.items.find(i => i.productId === id)?.quantity ?? 0
  const last = history.at(-1)
  const first = history.find(row => row.revenue)
  const [detail, setDetail] = useState<Customer | Outcome | 'stock' | 'history' | 'finish' | null>(null)
  const [selected, setSelected] = useState<Outcome>()
  const [busy, setBusy] = useState('')
  const [resume, setResume] = useState(false)
  const finishButton = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef(false)
  useLayoutEffect(() => {
    // После отмены автоматической паузы кнопка доступна только по ответу Worker.
    if (returnFocus.current && !detail && !busy && !disabled) {
      returnFocus.current = false
      finishButton.current?.focus({ preventScroll: true })
    }
  }, [detail, busy, disabled])
  const [receipt, setReceipt] = useState<number>()
  const visit = (row: Outcome) => <Visit row={row} open={() => setReceipt(row.number)} />
  const current = queue[0]
  function visitor(n: number) {
    setDetail([...queue, ...secondLane, ...browsing].find(g => g.number === n) ?? history.find(row => row.number === n) ?? null)
  }
  function toggle() {
    setBusy(isPaused ? 'Продолжаем…' : 'Пауза…')
    command({ name: isPaused ? 'resume_trading' : 'pause_trading' }, () => setBusy(''))
  }
  function finish() {
    setResume(!isPaused)
    if (isPaused) return setDetail('finish')
    setBusy('Пауза…')
    command({ name: 'pause_trading' }, () => {
      setBusy('')
      setDetail('finish')
    })
  }
  function close() {
    if (detail === 'finish') {
      returnFocus.current = true
      if (resume && !document.hidden) toggle()
    }
    setDetail(null)
  }
  const shelves = stock.map(row => {
    const rule = game.automationRules?.find(r => r.storeId === game.storeId && r.productId === row.id)
    return <div key={row.id}><div className={s.line}>
    <strong>{row.name}</strong><span>{labels[level(row.quantity + units(row.id))]}</span><b>{row.quantity}{units(row.id) > 0 && ' + ' + units(row.id) + ' под реализацию'} шт.</b>
    </div>
    {rule?.enabled && <button disabled={disabled} onClick={() =>
      command({ name: 'disable_automation_rule', storeId: game.storeId, ruleId: rule.id })}>
      Отключить автозакупку · {row.name}
    </button>}
    </div>
  })
  const completed = detail && typeof detail === 'object' && history.find(row => row.number === detail.number)
  const processed = network?.processed ?? history.length
  const planned = network?.total ?? total
  const controls = <SpeedBar paused={isPaused} speed={speed} pause={toggle} disabled={disabled || !!busy}
    select={speed => command({ name: 'set_game_speed', speed })}>
    <button ref={finishButton} disabled={disabled || !!busy} onClick={finish}>Завершить день</button>
  </SpeedBar>
  const visits = () => { setSelected(last); setDetail('history') }
  const locked = disabled || !!busy
  return <main className={network?.overview ? s.root : game.isStore ? k.day + ' ' + shop.shop : k.day} data-store={game.isStore} data-network={!!network}>
    {!game.isStore ? <>
      <KioskBar game={game} tools={save} stock={() => inspect(-1)} />
      <StreetScene level={game.earnedOn.length} time={gameTimeMs}>
        <Scene time={gameTimeMs} speed={speed} paused={isPaused} {...run}
          stock={stock.map(i => i.quantity + units(i.id))} queue={queue} last={last}
          onShelf={inspect} onVisitor={visitor} />
        {current && <button className={k.order} onClick={() => setDetail(current)}
          aria-label={'Заказ № ' + current.number + ' · ' + wishes(current)}>
          {current.requests.map(r => <span key={r.productId}>
            <Icon name={r.productId} />{names[r.productId]} ×{r.requestedQuantity}
          </span>)}
        </button>}
      </StreetScene>
      <div className={k.summary}>
        {goal}
        <button className={k.badge} onClick={visits}><Icon name="cash" />Выручка {money(game.revenue)}</button>
      </div>
      <div className={k.alerts} role="group" aria-label="Уведомления">
        {run && <button onClick={() => skipDelivery(game.storeId)}>Пропустить показ</button>}
        {!run && last && gameTimeMs - last.time < 1550 && <button onClick={() => setDetail(last)}>
          {last === first ? 'Первый чек · ' + money(last.revenue) : result(last)}
        </button>}
      </div>
      <div className={k.timeline}>
        <button onClick={visits} aria-description={'В очереди · ' + Math.max(0, queue.length - 1) + ' из 4'}>
          Визиты {processed} / {planned}
        </button>
        <div><Icon name="sun" /><progress aria-label="Торговый день" aria-valuetext={clock(gameTimeMs) + ' из 02:00'}
          value={gameTimeMs} max={120000} /><i aria-hidden="true" /></div>
      </div>
      <footer className={k.trading}>
        <button disabled={locked} onClick={toggle} aria-label={isPaused ? 'Продолжить' : 'Пауза'}>
          <span aria-hidden="true">{isPaused ? '▶' : '❚❚'}</span>
        </button>
        {speeds.map(n => <button key={n} disabled={locked} aria-pressed={speed === n}
          onClick={() => command({ name: 'set_game_speed', speed: n })}>×{n}</button>)}
        <button onClick={() => inspect(-1)}><Icon name="box" />Остатки</button>
        <button onClick={visits} aria-label="История визитов"><Icon name="ticket" />Визиты</button>
        <button ref={finishButton} className={k.primary} disabled={locked} onClick={finish}>
          <span aria-hidden="true">▶▶</span>Завершить день
        </button>
      </footer>
    </> : network?.overview ? <>
    <header className={s.bar}>
      <div className={s.identity}>
        <h1>Сеть</h1>
        <span>День {game.day} · {isPaused ? 'Пауза' : 'Торговля'}</span>
      </div>
      {save}
    </header>
    {network?.navigation}
    {controls}{network.overview}
    </> : <>
      <KioskBar game={game} navigation={network?.navigation} tools={<>{save}<CheckHistory storeId={game.storeId} /></>} stock={() => inspect(-1)} />
      <Store trading focus={detail === 'stock' ? department : undefined} inspect={inspect}
        panel={detail === 'stock' ?
          <Departments key={department} game={game} history={history} focus={department} trading={{ command, disabled: locked }} close={close} /> :
          <section className={shop.panel}>
            <header><Icon name="cash" /><h2>Выручка {money(game.revenue)}</h2></header>
            <div className={shop.items}>
              {lanes.map((lane, i) => {
                const head = lane[0]
                return <button className={shop.lane} key={i} disabled={!head} onClick={() => head && setDetail(head)}>
                  Касса {i + 1} · Ждут {Math.max(0, lane.length - 1)}
                  <b>{head ? '№ ' + head.number + ' · ' + wishes(head) : 'Свободна'}</b>
                </button>
              })}
              <Notices storeId={game.storeId} />
              {network?.neighbor}
              <h3>У полок · {browsing.length}</h3>
              {browsing.map(guest => <button className={shop.category} key={guest.number}
                onClick={() => setDetail(guest)}>№ {guest.number} · {wishes(guest)}</button>)}
              {first && <button className={shop.all} onClick={() => setDetail(first)}>Посмотреть первый чек →</button>}
            </div>
            {last && <button className={shop.all} onClick={() => setDetail(last)}>{result(last)}</button>}
          </section>}>
        <Scene hall time={gameTimeMs} speed={speed} paused={isPaused} {...run}
          stock={departments.flatMap(d => d.ids.map(id => stock.find(item => item.id === id)!.quantity + units(id)))}
          queue={queue} secondLane={secondLane} browsing={browsing} departures={departures}
          last={last} onShelf={inspect} onVisitor={visitor} />
      </Store>
      <div className={shop.status}>
        {goal}
        {run && <button onClick={() => skipDelivery(game.storeId)}>Пропустить показ</button>}
      </div>
      <div className={k.timeline + ' ' + shop.clock}>
        <button onClick={visits}>Визиты {processed} / {planned} · {clock(gameTimeMs)}</button>
        <div><Icon name="sun" /><progress aria-label="Торговый день" value={gameTimeMs} max={120000} /><i aria-hidden="true" /></div>
      </div>
      <footer className={k.trading}>
        <button disabled={locked} onClick={toggle} aria-label={isPaused ? 'Продолжить' : 'Пауза'}>{isPaused ? '▶' : '❚❚'}</button>
        {speeds.map(n => <button key={n} disabled={locked} aria-pressed={speed === n}
          onClick={() => command({ name: 'set_game_speed', speed: n })}>×{n}</button>)}
        <button onClick={() => inspect(-1)}><Icon name="box" />Отделы</button>
        <button onClick={visits} aria-label="История визитов"><Icon name="ticket" />Визиты</button>
        <button ref={finishButton} className={k.primary} disabled={locked} onClick={finish}>Завершить день</button>
      </footer>
    </>}
    {detail === 'finish' && <Popup title="Завершить день?" close={close} busy={!!busy}
      cancel={resume ? 'Вернуться к торговле' : 'Остаться на паузе'}>
      <p>На паузе · {processed} из {planned}. Осталось визитов — {planned - processed}.</p>
      <p>Обслужим остальных покупателей, учтём содержание {game.second ? 'всех магазинов' : game.isStore ? 'магазина' : 'ларька'} и откроем итоги дня.</p>
      <button disabled={!!busy} onClick={() => {
        setBusy('Подводим итоги…')
        command({ name: 'finish_trading' }, () => setBusy(''))
      }}>{busy || 'Подтвердить завершение'}</button>
    </Popup>}
    {detail === 'stock' && !game.isStore && <Popup icon={<Icon name="box" />} title="Остатки" close={close}>
      {shelves}{!!game.automationRules?.length && <><CheckHistory storeId={game.storeId} /><Notices /></>}
    </Popup>}
    {detail && typeof detail === 'object' && <Popup title={'Визит № ' + detail.number} close={close}>
      {'items' in detail ? visit(detail) : <><p>Запрос · {wishes(detail)}</p>
        {completed ? visit(completed) :
          <>{detail.route && <p>{path(detail)} → Касса {detail.route.lane + 1}. До оплаты товар не резервируется.</p>}
            {detail.route?.choice && <ChoiceInfo choice={detail.route.choice} />}
            <p>Окончательный результат будет известен после расчёта.</p></>}</>}
    </Popup>}
    {detail === 'history' && <Popup icon={<Icon name="ticket" />} title="История визитов" close={close}>
      {!game.isStore && <div className={s.line}>
        <strong>У прилавка · {queue.length}</strong>
        {queue.map(guest => <button key={guest.number} onClick={() => setDetail(guest)}>Заказ № {guest.number}</button>)}
        {first && <button onClick={() => setDetail(first)}>Посмотреть первый чек →</button>}
      </div>}
      {!last && <p>Здесь появятся покупки и отказы после первого расчёта.</p>}
      <div className={s.history}>
        <div>{history.map(row => <button key={row.number} aria-pressed={row.number === selected?.number}
          onClick={() => setSelected(row)}>{clock(row.time)} · {result(row)}</button>)}</div>
        {selected && visit(selected)}
      </div>
    </Popup>}
    {receipt && <History day={game.day} history={read} number={receipt} {...(network ? { storeId: game.storeId } : {})} close={() => setReceipt(undefined)} />}
  </main>
}

export function Hall({ Scene, back }: Pick<Play, 'Scene'> & { back: () => void }) {
  const [time, setTime] = useState(0)
  const [speed, setSpeed] = useState<Speed>(1)
  const [paused, setPaused] = useState(false)
  const [detail, setDetail] = useState<Customer | number | null>(null)
  useEffect(() => {
    if (paused) return
    let start = performance.now()
    const timer = setInterval(() => {
      const now = performance.now()
      const delta = (now - start) * speed
      setTime(t => (t + delta) % 60000)
      start = now
    }, 90)
    const hide = () => { if (document.hidden) setPaused(true) }
    document.addEventListener('visibilitychange', hide)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', hide) }
  }, [paused, speed])
  const { lanes, browsing } = demoLanes(time)
  return <main className={s.root}>
    <header className={s.bar}><h1>Магазин</h1><span>Демо · Без сохранения</span></header>
    <div className={s.grid}>
      <section className={s.scene}>
        <div className={s.top}><b>Торговый зал</b><span>{paused ? 'Пауза' : 'Две кассы'} · ×{speed}</span></div>
        <div className={s.art}>
          <Scene hall time={time} paused={paused} speed={speed} queue={lanes[0]} secondLane={lanes[1]}
            browsing={browsing} stock={demoStock} onShelf={setDetail}
            onVisitor={n => setDetail([...lanes.flat(), ...browsing].find(g => g.number === n) ?? null)} />
        </div>
      </section>
      <aside className={s.panel}>
        <h2>У касс</h2>
        {lanes.map((lane, i) => <button key={i} className={s.request} onClick={() => setDetail(lane[0]!)}>
          <span>Касса {i + 1} · № {lane[0]!.number} · Ждут {lane.length - 1}</span>
          <strong>{wishes(lane[0]!)}</strong>
        </button>)}
        <button className={s.light} onClick={() => setDetail(-1)}>Отделы</button>
      </aside>
      <div className={s.last}><strong>Демонстрационные данные</strong>
        <span>Касса и запасы вашего ларька не изменятся.</span></div>
    </div>
    <SpeedBar paused={paused} speed={speed} pause={() => setPaused(!paused)} select={setSpeed}>
      <button onClick={back}>К ларьку</button>
    </SpeedBar>
    {detail !== null && <Popup title={typeof detail === 'number' ? 'Отделы' : 'Запрос № ' + detail.number}
      close={() => setDetail(null)}>
      {typeof detail === 'number' ? departments.map((dept, i) => <section key={dept.title}>
        <h3>{i === detail && '→ '}{dept.title}</h3>
        {dept.ids.map((id, j) => {
          const n = demoStock[i * 2 + j]!
          return <div key={id} className={s.line}><b>{names[id]}</b>{labels[level(n)]}<b>{n} шт.</b></div>
        })}
      </section>) : <><p>{wishes(detail)}</p><p>Товары не резервируются до расчёта.</p></>}
    </Popup>}
  </main>
}
