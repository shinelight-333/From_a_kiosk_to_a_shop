import { useContext, useEffect, useState } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import type { JournalReplies } from '@shared/journal'
import { names } from '@shared/hall'
import { FIRST, SECOND } from '@shared/network'
import type { ProductId } from '@shared/product'
import { JournalContext } from '../journal/Journal'
import { Sheet } from '../journal/Documents'
import s from './SalesStatistics.module.css'

interface Props {
  game: GameSnapshot
  productId?: ProductId
}

export function StatisticsButton(props: Props) {
  const [open, show] = useState(false)
  return <>
    <button className={s.open} type="button" aria-haspopup="dialog" onClick={() => show(true)}>
      {props.productId ? 'Статистика товара' : 'Продажи и дефицит'}
    </button>
    {open && <Sheet title="Продажи и дефицит" close={() => show(false)}>
      <div className={s.body}><Statistics {...props} /></div>
    </Sheet>}
  </>
}

function Statistics({ game, productId }: Props) {
  const [storeId, select] = useState(game.storeId)
  const [value, setDay] = useState(String(game.phase === 'morning' && game.day > 1 &&
    !(game.storeId === SECOND && game.second?.activationDay === game.day) ? game.day - 1 : game.day))
  const day = Number(value)
  const valid = Number.isSafeInteger(day) && day >= 1 && day <= game.day
  const network = game.second && game.second.activationDay <= game.day
  const kiosk = day < (game.storeOpeningDay ?? Infinity)
  return <>
    <div className={s.filters}>
      <label>День
        <input type="number" min={1} max={game.day} value={value}
          onChange={event => setDay(event.target.value)} />
      </label>
      {network && !productId && <label>Точка
        <select value={storeId} onChange={event => select(event.target.value)}>
          <option value={FIRST}>{kiosk ? 'Ларёк' : 'Магазин № 1'}</option>
          <option value={SECOND}>Магазин № 2</option>
        </select>
      </label>}
    </div>
    {!valid ? <p role="alert">Выберите день от 1 до {game.day}.</p> :
      storeId === SECOND && game.second && day < game.second.activationDay ?
        <p>Магазин № 2 начал работу в день {game.second.activationDay}.</p> :
        <DayTable key={storeId + '/' + day} day={day} storeId={storeId} productId={productId}
          revision={day === game.day ? game.revision : 0} />}
    <p className={s.help}>Количество в штуках за обработанные визиты. Отказы из-за цены в дефицит не входят.</p>
  </>
}

function DayTable({ storeId, day, productId, revision }: {
  storeId: string, day: number, productId: ProductId | undefined, revision: number
}) {
  const read = useContext(JournalContext)
  const [result, receive] = useState<JournalReplies['sales_statistics']>()
  useEffect(() => read({ name: 'sales_statistics', storeId, day }, receive), [read, storeId, day, revision])
  if (!result) return <p role="status">Загружаем визиты…</p>
  const rows = result.rows.filter(row => !productId || row.productId === productId)
  if (!rows.length) return <p>В этот день товара ещё не было в ассортименте.</p>
  return <table className={s.table}>
    <caption>День {day} · {storeId === SECOND ? 'Точка № 2' : 'Точка № 1'}</caption>
    <thead><tr><th>Товар</th><th>Продано</th><th>Не хватило</th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.productId}>
      <th scope="row">{names[row.productId]}</th>
      <td>{row.soldQuantity}</td><td data-short={row.shortageQuantity > 0}>{row.shortageQuantity}</td>
    </tr>)}</tbody>
  </table>
}
