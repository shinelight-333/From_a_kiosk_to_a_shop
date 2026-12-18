import { useContext, useState } from 'react'
import { names } from '@shared/hall'
import { decisions } from '@shared/journal'
import { SECOND } from '@shared/network'
import { useGame } from '../../store/morning'
import type { Feed } from '../../store/feedback'
import { Card } from '../journal/Documents'
import { JournalContext, JournalLink } from '../journal/Journal'
import { clock, money } from '../overview/play'
import s from './Rules.module.css'

function description({ evaluation: f, reserve }: Feed['notices'][number]) {
  const supplier = f.actualSupplierId === 'city_warehouse' ? 'Городской склад' : 'Оптовая база'
  if (f.result === 'order') return supplier + ' · +' + f.orderQuantity + ' шт. за ' + money(f.orderCost) +
    ' · На полке ' + f.currentQuantity + ' → ' + (f.currentQuantity + f.orderQuantity) + ' шт.'
  if (f.result === 'minimum') return 'Пропуск. Нужно ' + f.requiredQuantity + ' шт. при минимуме ' + f.minimumQuantity + ' шт.'
  if (f.result === 'range') return 'Пропуск. Уменьшите цель или резерв.'
  const reason = f.result === 'loss' ? 'Риск убытка ' + money(f.loss) : 'Не хватает ' + money(f.missingCash)
  return 'Пропуск. ' + reason + ' · Заказ ' + money(f.orderCost) + ' · Доступно ' + money(f.availableCash) +
    ' · Резерв ' + money(reserve)
}

export function Notices({ storeId }: { storeId?: string }) {
  const notices = useGame(state => state.feed.notices)
  const kiosk = useGame(state => !state.view?.snapshot?.isStore)
  const through = useGame(state => state.view?.snapshot?.lastEventSequence ?? 0)
  const read = useContext(JournalContext)
  const [detail, open] = useState<{ id: string, through: number }>()
  const rows = storeId ? notices.filter(n => n.storeId === storeId) : notices
  function message(row: Feed['notices'][number]) {
    const { supplyId, count, evaluation } = row
    return <article key={row.id} className={s.message} data-warning={!supplyId}>
      <strong>{kiosk ? 'Ларёк' : 'Магазин № ' + (row.storeId === SECOND ? 2 : 1)} · {names[row.product]} · {row.phase === 'morning' ? 'Утро' : clock(row.time)}</strong>
      <p>{description(row)}</p>
      {count > 1 && <small>{decisions[evaluation.result]} · Сообщений за день — {count}. Показан последний расчёт.</small>}
      <div>
        <button type="button" onClick={() => open({ id: row.id, through })}>Расчёт</button>
        {supplyId && <button type="button" onClick={() => open({ id: supplyId, through })}>Поставка</button>}
      </div>
    </article>
  }
  if (!rows.length) return null
  return <section className={s.notices} aria-label="Решения автозакупок">
    <div aria-live="polite">{message(rows[0]!)}</div>
    {rows.length > 1 && <details>
      <summary>Другие сообщения за день · {rows.length - 1}</summary>
      {rows.slice(1).map(message)}
    </details>}
    {detail && <Card {...detail} read={read} close={() => open(undefined)} />}
  </section>
}

export function CheckHistory({ storeId }: { storeId?: string }) {
  return <JournalLink view="automation" checksOnly
    {...(storeId ? { storeId } : {})}>История проверок</JournalLink>
}
