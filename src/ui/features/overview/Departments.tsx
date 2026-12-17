import { useRef, useState } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import type { Outcome } from '@contracts/world'
import type { ProductId } from '@shared/product'
import { departments, level, names } from '@shared/hall'
import { money } from './play'
import s from './Trading.module.css'

const states = ['Пустая полка', 'Критический остаток', 'Низкий запас', 'Достаточный запас', 'Полная полка']

export function Departments({ game, history, focus }: {
  game: GameSnapshot, history: Outcome[], focus: number
}) {
  const list = useRef<HTMLElement>(null)
  const [selected, select] = useState<ProductId | undefined>(departments[focus]?.ids[0])
  const product = (id: ProductId) => game.stock.find(row => row.id === id)!
  const batch = (id: ProductId) => game.recovery?.items.find(i => i.productId === id && i.quantity)
  const quantity = (id: ProductId) => product(id).quantity + (batch(id)?.quantity ?? 0)
  const item = selected && product(selected)
  const lot = selected && batch(selected)
  const cost = lot?.payout ?? (item?.quantity ? item.ownedTotalCost / item.quantity : null)
  const price = lot?.price ?? item?.retailPrice ?? 0
  const lines = history.flatMap(row => row.items.filter(i => i.productId === selected))
  return <section ref={list} className={s.departments}>
    {item && <div className={s.product} aria-live="polite">
      <h3>{item.name} · {item.unit}</h3>
      <p>{states[level(quantity(item.id))]} · {quantity(item.id)} шт.</p>
      {lot && <p>Под реализацию {lot.quantity} шт. · Свой запас {item.quantity} шт.</p>}
      <div className={s.line}>{lot ? 'Поставщику за штуку' : 'Себестоимость за штуку'}
        <b>{cost === null ? '—' : money(cost)}</b></div>
      <div className={s.line}>Розничная цена<b>{money(price)}</b></div>
      <div className={s.line}>{cost !== null && price < cost ? 'Убыток' : 'Прибыль'} за штуку
        <b>{cost === null ? '—' : money(Math.abs(price - cost))}</b></div>
      <div className={s.line}>Продано сегодня<b>{lines.reduce((sum, i) => sum + i.purchasedQuantity, 0)} шт.</b></div>
      <div className={s.line}>Дефицит сегодня<b>{lines.reduce((sum, i) => sum + i.shortageQuantity, 0)} шт.</b></div>
      <small>Автозакупка выключена · Порог не задан</small>
    </div>}
    {departments.map(dept => <section key={dept.title}>
      <h3>{dept.title}</h3>
      {dept.ids.map(id => {
        const n = quantity(id)
        return <button key={id} aria-pressed={id === selected} onClick={() => {
          select(id)
          list.current?.scrollTo(0, 0)
        }}>
          <b>{names[id]}</b><span>{states[level(n)]}</span><b>{n} шт.</b>
        </button>
      })}
    </section>)}
  </section>
}
