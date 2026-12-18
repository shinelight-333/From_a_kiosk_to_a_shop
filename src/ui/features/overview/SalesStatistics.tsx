import { useContext, useEffect, useState } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import type { JournalReplies } from '@shared/journal'
import { names } from '@shared/hall'
import { FIRST, numberOf, working, labelOf } from '@shared/network'
import type { ProductId } from '@shared/product'
import { JournalContext, JournalLink } from '../journal/Journal'
import { Sheet } from '../journal/Documents'
import { Icon } from './Kiosk'
import s from './SalesStatistics.module.css'

interface Props {
  game: GameSnapshot
  productId?: ProductId
}

export function StatisticsButton(props: Props) {
  const [open, show] = useState(false)
  return <>
    <button className={s.open} type="button" aria-haspopup="dialog" onClick={() => show(true)}>
      <Icon name={props.productId ?? 'cash'} /> {props.productId ? 'Статистика товара' : 'Продажи и дефицит'}
    </button>
    {open && <Sheet title="Продажи и дефицит" close={() => show(false)}>
      <div className={s.body}><Statistics {...props} /></div>
    </Sheet>}
  </>
}

export function useSales(storeId: string, start: number, day: number, revision = 0) {
  const read = useContext(JournalContext)
  const [result, receive] = useState<{ key: string, rows: JournalReplies['sales_statistics']['rows'] }>()
  const key = [storeId, start, day].join('/')
  useEffect(() => {
    if (start > 0 && start <= day) return read({ name: 'sales_statistics', storeId, start, day },
      ({ rows }) => receive({ key, rows }))
  }, [read, key, storeId, start, day, revision])
  return result?.key === key ? result.rows : undefined
}

export function Statistics({ game, productId }: Props) {
  const [storeId, select] = useState(game.storeId)
  const [period, choose] = useState(game.phase === 'morning' && game.day > 1 &&
    !(working(game).some(p => p.storeId === game.storeId && p.activationDay === game.day)) ? 'Вчера' : 'Сегодня')
  const [from, setFrom] = useState('1')
  const [to, setTo] = useState(String(game.day))
  const custom = period === 'Период'
  const day = custom ? Number(to) : game.day - Number(period === 'Вчера')
  const start = custom ? Number(from) : Math.max(1, day - (parseInt(period) || 1) + 1)
  const valid = Number.isSafeInteger(day) && Number.isSafeInteger(start) && start >= 1 && start <= day && day <= game.day
  const network = game.second && game.second.activationDay <= game.day
  const opening = working(game).find(p => p.storeId === storeId)?.activationDay ?? 1
  const first = Math.max(start, opening)
  const data = useSales(storeId, first, valid ? day : 0, day === game.day ? game.lastEventSequence : 0)
  const rows = data?.filter(row => !productId || row.productId === productId)
  return <>
    <div className={s.range}>
      {['Сегодня', ...(game.day > 1 ? ['Вчера'] : []), '7 дней', '30 дней', 'Период'].map(label =>
        <button key={label} aria-pressed={period === label} onClick={() => choose(label)}>{label}</button>)}
    </div>
    <div className={s.filters}>
      {custom && <>
        <label>С дня<input type="number" min={1} max={game.day} value={from} onChange={e => setFrom(e.target.value)} /></label>
        <label>По день<input type="number" min={1} max={game.day} value={to} onChange={e => setTo(e.target.value)} /></label>
      </>}
      {network && !productId && <label>Точка
        <select aria-label="Точка" value={storeId} onChange={event => select(event.target.value)}>
          <option value={FIRST}>{day < (game.storeOpeningDay ?? Infinity) ? 'Ларёк' : 'Магазин № 1'}</option>
          {working(game).map(p => <option key={p.storeId} value={p.storeId}>{labelOf(p.storeId)}</option>)}
        </select>
      </label>}
    </div>
    {!valid ? <p role="alert">Укажите дни от 1 до {game.day} в прямом порядке.</p> :
      day < opening ? <p>Магазин № {numberOf(storeId)} начал работу в день {opening}.</p> :
      !rows ? <p role="status">Загружаем визиты…</p> :
      !rows.length ? <p>В этот период товара ещё не было в ассортименте.</p> : <>
        <table className={s.table}>
          <caption>{first === day ? 'День ' + day : 'Дни ' + first + '–' + day} · {'Точка № ' + numberOf(storeId)}</caption>
          <thead><tr><th>Товар</th><th>Продано</th><th>Не хватило</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.productId}>
            <th scope="row"><JournalLink className={s.product} storeId={storeId} start={first} end={day}
              types={['sale', 'visit_refused']} products={[row.productId]}>{names[row.productId]} ›</JournalLink></th>
            <td>{row.soldQuantity}</td><td data-short={row.shortageQuantity > 0}>{row.shortageQuantity}</td>
          </tr>)}</tbody>
        </table>
        <p className={s.help}>В штуках. Отказы из-за цены в дефицит не входят.</p>
      </>}
  </>
}
