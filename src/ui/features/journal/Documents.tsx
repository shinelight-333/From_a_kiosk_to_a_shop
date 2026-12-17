import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { names } from '@shared/hall'
import { levels, modes, sources, titles, type Audit, type Check, type JournalCard, type JournalRow,
  type Period, type ReadJournal } from '@shared/journal'
import { clock, money } from '../overview/play'
import { DemandChart } from '../automation/DemandChart'
import s from './Journal.module.css'

export function Sheet({ title, children, close, wide = false }: {
  title: string, children: ReactNode, close: () => void, wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return createPortal(<dialog ref={ref} className={s.sheet} data-wide={wide} aria-label={title}
    onCancel={e => { e.preventDefault(); e.stopPropagation(); close() }}>
    <header><h2>{title}</h2><button onClick={close}>← Назад</button></header>
    {children}
  </dialog>, document.body)
}

const phases = { morning: 'Утро', trading: 'Торговля', evening: 'Вечер' }
export const signed = (n: number) => (n > 0 ? '+' : '') + money(n)
export const days = (p: Period) => p.start === p.end ? 'День ' + p.start : 'Дни ' + p.start + '–' + p.end

export function RecordLine({ row, open }: { row: JournalRow, open: (id: string) => void }) {
  return <button className={s.record} onClick={() => open(row.id)}>
    <span>День {row.day}<small>{phases[row.phase]} · {clock(row.time)}</small></span>
    <span><b>{titles[row.type]}</b><small>{row.label || sources[row.source]}</small></span>
    <span>{row.id}</span>
    <strong data-positive={(row.delta ?? 0) > 0}>{row.delta !== undefined && signed(row.delta)} ›</strong>
  </button>
}

function Facts({ items }: { items: [string, string][] }) {
  return items.map(([name, value]) => <div key={name} className={s.line}><span>{name}</span><b>{value}</b></div>)
}

export function Card({ id, through, read, close }: {
  id: string, through: number, read: ReadJournal, close: () => void
}) {
  const [detail, set] = useState<JournalCard | null>()
  useEffect(() => read({ name: 'journal_card', id, through }, result => set(result.card)), [id, through, read])
  const [related, open] = useState<string>('')
  const row = detail?.row
  return <Sheet title={row ? titles[row.type] + ' · ' + row.id : 'Карточка записи'} close={close}>
    <div className={s.body}>
      {!detail || !row ? <p>{detail === null ? 'Запись не найдена в этом прохождении.' : 'Загружаем запись…'}</p> : <>
        <p>Точка № {row.storeId === 'store_002' ? 2 : 1} · День {row.day} · {phases[row.phase]} · {clock(row.time)} · {sources[row.source]}</p>
        <small>{modes[row.mode]} · {levels[row.level]} · Событие № {row.number}{row.operation && ' · Операция № ' + row.operation}</small>
        {row.label && <h3>{row.label}</h3>}
        {!!row.observations?.length && <DemandChart rows={row.observations} />}
        {detail.cash && detail.debt && <section className={s.highlight}>
          <div className={s.line}>Изменение кассы <strong>{signed(row.delta!)}</strong></div>
          <Facts items={[[ 'Касса', detail.cash.map(money).join(' → ')], ['Долг', detail.debt.map(money).join(' → ')]]} />
        </section>}
        {detail.trigger && <section>
          <h3>Повод проверки</h3>
          <RecordLine row={detail.trigger} open={open} />
        </section>}
        {detail.checks && <section>
          <h3>{detail.checks.length > 1 ? 'Порядок проверок по каталогу' : 'Проверка после продажи'}</h3>
          {detail.checks.map((check, index) => <div key={check.id} className={check.id === id ? s.highlight : s.block}>
            <b>{index + 1}. {names[check.product]} · {check.result}</b>
            <div className={s.line}>Касса <b>{money(check.before)} → {money(check.before - check.paid)}</b></div>
            <div className={s.line}>Резерв <b>{money(check.reserve)}</b></div>
            {check.paid > 0 && <div className={s.line}>Списано <b>{money(check.paid)}</b></div>}
            {check.missing > 0 && <div className={s.line}>Не хватает <b>{money(check.missing)}</b></div>}
            {check.id !== id && <button onClick={() => open(check.id)}>Проверка · {names[check.product]}</button>}
          </div>)}
          <h3>{row.type === 'sale' ? 'Чек' : 'Расчёт · ' + row.label}</h3>
        </section>}
        <Facts items={detail.facts} />
        {detail.group.length > 1 && <section>
          <h3>Связанные операции · {signed(detail.group.reduce((sum, i) => sum + (i.delta ?? 0), 0))}</h3>
          {detail.group.filter(i => i.id !== row.id).map(i => <RecordLine key={i.id} row={i} open={open} />)}
        </section>}
        {detail.lines.map(i => <section key={i.product + String(i.batch)} className={s.block}>
          <b>{names[i.product]} · {i.batch ? 'Под реализацию' : 'Свой товар'}</b>
          <div className={s.line}>{i.quantity} шт. × {money(i.price)}
            {(row.type === 'purchase' || row.type === 'sale') && <strong>{money(i.quantity * i.price)}</strong>}</div>
          <Facts items={[[ 'Остаток', i.before + ' → ' + i.after + ' шт.'], ...i.facts]} />
        </section>)}
        {!!detail.requests.length && <h3>Запрос покупателя</h3>}
        {detail.requests.map(i => <section key={i.product} className={s.block}>
          <b>{names[i.product]} · {i.reason}</b>
          <p>Куплено {i.sold} из {i.requested} шт. · Предел цены {money(i.limit)}</p>
          {i.offers.map(o => <p key={String(o.batch)}>{o.batch ? 'Партия' : 'Свой товар'} · {o.available} шт. по {money(o.price)}</p>)}
        </section>)}
        {related && <Card id={related} through={through} read={read} close={() => open('')} />}
      </>}
    </div>
  </Sheet>
}

function CheckLine({ item }: { item: Check }) {
  const { actual, expected, units } = item
  const format = (n: number) => units ? n + ' шт.' : money(n)
  const diff = actual === null ? null : actual - expected
  return <div className={s.check} data-error={!!diff}>
    <b>{item.name}</b>
    <span><small>Расчёт</small>{format(expected)}</span>
    <span><small>Факт</small>{actual === null ? '—' : format(actual)}</span>
    <strong><small>Разница</small>{diff === null ? '—' : (diff > 0 ? '+' : '') + format(diff)}</strong>
  </div>
}

export function Balance({ period, read, close, records }: {
  period: Period, read: ReadJournal, close: () => void, records: () => void
}) {
  const [data, set] = useState<Audit>()
  const [id, open] = useState('')
  useEffect(() => read({ name: 'audit_period', start: period.start, end: period.end,
    through: period.through }, set), [period, read])
  return <Sheet title="Проверка баланса" close={close}>
    <div className={s.body}>
      <p>{days(period)} · Все операции без фильтров</p>
      {!data ? <><progress /><p role="status">Восстанавливаем остатки по журналу…</p></> : <>
        {data.status === 'mismatch' ? <section role="alert" className={s.warning}>
          <b>Обнаружено расхождение. Экономические действия остановлены.</b>
          <p>{data.first ? 'Первая несогласованная запись · день ' + data.first.day + ' · ' + data.first.id :
            'Первая доступная граница расхождения — снимок на конец выбранного периода, день ' + data.end + '.'}
            {' '}Точная причина неизвестна. История сохранена.</p>
          {data.first && <button onClick={() => open(data.first!.id)}>Открыть запись</button>}
        </section> : <section className={s.highlight}>
          <b>{data.status === 'verified' ? (data.checks.length > 5 ? 'Обе точки и сеть сверены' : 'Все пять проверок пройдены') : 'Восстановлено по истории'}</b>
          {data.status === 'restored' && <p>На эту границу нет независимого снимка. Факт и разница недоступны.</p>}
        </section>}
        {!!data.differentDays?.length && <p className={s.warning} role="alert">
          Дневной итог расходится с документами. {data.differentDays.length === 1 ?
            'День ' + data.differentDays[0] : 'Дни ' + data.differentDays.join(', ')}.
          Отчёт рассчитан по журналу. Касса и исходные записи не изменены.</p>}
        <p>Касса на начало {money(data.openingCash)} · Изменение {signed(data.change)}</p>
        {data.checks.map(i => <section key={i.name}>
          <CheckLine item={i} />
          {i.name === 'Количество товаров' && <details open={data.inventory.some(r => r.actual !== null && r.expected !== r.actual)}>
            <summary>По товарам и источникам</summary>
            {data.inventory.map(r => <CheckLine key={r.name} item={r} />)}
          </details>}
        </section>)}
        <p>Общий баланс сравнивает средства на начало и прибыль с остатком на конец, выводами и вложениями за период.
          Средства включают кассу и стоимость своего запаса за вычетом долга.</p>
        <button className={s.main} onClick={records}>Все записи периода →</button>
        {id && <Card id={id} through={period.through} read={read} close={() => open('')} />}
      </>}
    </div>
  </Sheet>
}
