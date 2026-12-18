import { branches, labelOf } from '@shared/network'
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { views, type JournalRow, type Period, type ReadJournal, type Selection, type Totals } from '@shared/journal'
import type { GameSnapshot } from '@contracts/economy'
import type { SimulationState } from '@shared/economy'
import { useGame } from '../../store/morning'
import { money } from '../overview/play'
import { Balance, Card, days, RecordLine, Sheet, signed } from './Documents'
import { Chips, Filters } from './Filters'
import s from './Journal.module.css'

export const JournalContext = createContext<ReadJournal>(() => undefined)

function selection(game: GameSnapshot): Selection {
  return { view: 'all', text: '', products: [], sources: [], types: [], kind: 'any',
    start: 1, end: game.day, through: game.lastEventSequence }
}

interface LinkProps extends Partial<Selection> {
  children: ReactNode
  audit?: boolean
  recordId?: string
  className?: string | undefined
}

export function RunJournal({ run, ...props }: LinkProps & { run: SimulationState }) {
  if (run.firstSequence > run.lastConfirmedSequence) return <span>В журнале запуска пока нет записей</span>
  return <JournalLink {...props} start={run.startDay} end={run.day}
    firstSequence={run.firstSequence} through={run.lastConfirmedSequence} />
}

export function JournalLink({ children, audit, recordId, className, ...options }: LinkProps) {
  const [opened, set] = useState<{ filter: Selection, check: boolean }>()
  const read = useContext(JournalContext)
  const game = useGame(state => state.view?.snapshot)
  if (!game) return null
  const close = () => set(undefined)
  return <>
    <button className={className ?? s.link}
      onClick={() => set({ filter: { ...selection(game), ...options }, check: !!audit })}>{children}</button>
    {opened && (recordId ? <Card read={read} id={recordId} through={opened.filter.through} close={close} /> :
      opened.check ? <Balance period={opened.filter} read={read} close={close}
        records={() => set({ filter: opened.filter, check: false })} /> :
        <Journal game={game} read={read} initial={opened.filter} close={close} />)}
  </>
}

function Summary({ filter, read }: { filter: Selection, read: ReadJournal }) {
  const [result, receive] = useState<Totals>()
  useEffect(() => {
    let combined: Totals | undefined
    let cancel: ReturnType<ReadJournal>
    function count(before: number) {
      cancel = read({ name: 'journal_totals', filter, before }, ({ totals, next }) => {
        if (!combined) combined = totals
        else for (const key of Object.keys(totals) as (keyof Totals)[]) combined[key] += totals[key]
        if (next) count(next)
        else receive(combined)
      })
    }
    count(filter.through + 1)
    return () => cancel?.()
  }, [filter, read])
  if (!result) return <p role="status">Итоги всех страниц · Рассчитывается…</p>
  const r = result
  if (filter.view === 'adaptation') return <p>Записей об адаптации · {r.count}. Откройте запись, чтобы увидеть расчёт на тот день.</p>
  if (filter.view === 'automation' && (filter.checksOnly || filter.results?.length)) return <section className={s.totals} aria-label="Итоги всех страниц">
    <div><small>Проверки</small><b>{r.checks}</b></div>
    <div><small>Заказы</small><b>{r.orders} · {money(r.orderedCost)}</b></div>
    <div><small>Пропуски</small><b>{r.skipped}</b></div>
    <div><small>Условие не выполнено</small><b>{r.checks - r.orders - r.skipped}</b></div>
  </section>
  return <section className={s.totals} aria-label="Итоги всех страниц">
    <div><small>Записей / операций</small><b>{r.count} / {r.documents}</b></div>
    <div><small>Поступления</small><b>{money(r.incoming)}</b></div>
    <div><small>Выплаты</small><b>{money(r.outgoing)}</b></div>
    <div><small>Изменение кассы</small><b>{signed(r.incoming - r.outgoing)}</b></div>
    {!!r.bought && <div><small>Закуплено · {r.bought} шт.</small><b>{money(r.purchaseCost)}</b></div>}
    {!!r.units && <div><small>Продано · {r.units} шт.</small><b>{money(r.amount)}</b></div>}
    {(!!r.receipts || filter.view === 'sales') && <>
      <div><small>Сумма чеков · {r.receipts}</small><b>{money(r.revenue)}</b></div>
      <div><small>Выручка периода</small><b>{money(r.periodRevenue)}</b></div>
    </>}
  </section>
}

function Pages({ filter, read, open, limit }: {
  filter: Selection, read: ReadJournal, open: (id: string) => void, limit: number
}) {
  const [cursors, move] = useState([filter.through + 1])
  const [page, display] = useState<{ rows: JournalRow[], next: number | null }>()
  const [waiting, wait] = useState(false)
  const [mobile, resize] = useState(() => matchMedia('(max-width: 47rem)').matches)
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const media = matchMedia('(max-width: 47rem)')
    function change() {
      resize(media.matches)
      move([filter.through + 1])
      display(undefined)
    }
    media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }, [filter])
  useEffect(() => read({ name: 'journal_page', filter, before: cursors.at(-1)!, limit }, result => {
    display(old => mobile && old && cursors.length > 1 ?
      { ...result, rows: [...old.rows, ...result.rows] } : result)
    wait(false)
  }), [filter, cursors, limit, read, mobile])
  if (!page) return <p role="status">Загружаем записи…</p>
  if (!page.rows.length) return <p className={s.block}>Записей нет. Измените период или снимите фильтры.</p>
  function navigate(items: number[]) {
    wait(true)
    move(items)
    if (!mobile) top.current?.scrollIntoView({ block: 'start' })
  }
  const records = page.rows.map(row => <RecordLine key={row.id} row={row} open={open} />)
  return <div ref={top}>
    {records}
    <div className={s.pager}>
      {!mobile && <>
        <button disabled={waiting || cursors.length === 1} onClick={() => navigate(cursors.slice(0, -1))}>Назад</button>
        <span>Страница {cursors.length}</span>
      </>}
      {(!mobile || page.next) && <button disabled={waiting || !page.next}
        onClick={() => navigate([...cursors, page.next!])}>{mobile ? 'Загрузить ещё' : 'Далее'}</button>}
    </div>
  </div>
}

function Journal({ game, initial, read, close }: {
  game: GameSnapshot, initial: Selection, read: ReadJournal, close: () => void
}) {
  const [filter, apply] = useState(initial)
  const [text, edit] = useState(initial.text)
  const [expanded, toggle] = useState(false)
  const [limit, size] = useState(50)
  const [id, open] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const position = useRef<number | undefined>(undefined)
  function inspect(record: string) {
    position.current = list.current?.closest('dialog')?.scrollTop
    open(record)
  }
  useLayoutEffect(() => {
    const sheet = list.current?.closest('dialog')
    if (!id && sheet && position.current !== undefined) {
      sheet.scrollTop = position.current
      position.current = undefined
    }
  }, [id])
  const [audit, verify] = useState<Period>()
  const [notice, explain] = useState('')
  const [revision, resetPage] = useState(0)
  const key = JSON.stringify(filter) + ':' + revision
  function patch(changes: Partial<Selection>) {
    apply({ ...filter, text, ...changes })
    resetPage(n => n + 1)
    explain('')
  }
  useEffect(() => {
    if (text === filter.text) return
    const handle = window.setTimeout(() => apply(f => ({ ...f, text })), 250)
    return () => window.clearTimeout(handle)
  }, [filter, text])
  function reset() {
    edit('')
    apply(initial.firstSequence ? { ...selection(game), firstSequence: initial.firstSequence,
      through: initial.through, start: initial.start, end: initial.end } : selection(game))
    resetPage(n => n + 1)
    toggle(false)
    explain('')
  }
  function search() {
    const query = text.trim().toLowerCase()
    if (!initial.firstSequence && /^(op|event|transfer|receipt|supply|visit|day_\d+_(?:store_00[2-5]_)?visit)_\d+$/.test(query)) open(query)
    patch({ text })
  }
  return <Sheet title={initial.view === 'adaptation' && filter.view === 'adaptation' ? 'История пересчётов' : 'Журнал'} close={close} wide>
    <div className={s.body} ref={list}>
      <div className={s.line}>
        <b>{filter.storeId ? labelOf(filter.storeId) :
          game.second && game.second.activationDay - 1 <= filter.end ? 'Сеть' :
          game.storeOpeningDay && game.storeOpeningDay <= filter.end ? 'Магазин' : 'Ларёк'} · {days(filter)}</b>
        {filter.firstSequence ? <span>Запуск · записи {filter.firstSequence}–{filter.through}</span> :
          <button className={s.main} onClick={() => verify({ start: filter.start, end: filter.end, through: filter.through })}>
            {filter.start === filter.end ? 'Сверить весь день' : 'Сверить период'}</button>}
      </div>
      <form className={s.tools} onSubmit={e => { e.preventDefault(); search() }}>
        {game.second && <select aria-label="Точка журнала" value={filter.storeId ?? ''} onChange={event => {
          if (event.target.value) patch({ storeId: event.target.value })
          else {
            const all = { ...filter, text }
            delete all.storeId
            apply(all)
          }
        }}>
          <option value="">Вся сеть</option><option value="store_001">Магазин № 1</option>
          {branches(game).filter(p => p.activationDay <= filter.end + 1).map(p =>
            <option key={p.storeId} value={p.storeId}>{labelOf(p.storeId)}</option>)}
        </select>}
        <select aria-label="Представление журнала" value={filter.view} onChange={e => {
          const view = e.target.value as Selection['view']
          const clear = !['all', 'warnings', 'recovery', 'development', 'automation', 'adaptation'].includes(view) && filter.kind === 'event'
          patch({ view, results: [], checksOnly: false, ...(clear ? { kind: 'any' } : {}) })
          if (clear) explain('Снят фильтр «Только события». В этом разделе показаны операции.')
        }}>{Object.entries(views).map(([v, title]) => <option key={v} value={v}>{title}</option>)}</select>
        <input aria-label="Поиск по журналу" type="search" maxLength={160} placeholder="Товар или ID документа"
          value={text} onChange={e => edit(e.target.value)} />
        <button>Найти</button>
        <button type="button" aria-expanded={expanded} onClick={() => toggle(!expanded)}>Фильтры</button>
        <button type="button" onClick={reset}>Сбросить</button>
      </form>
      {notice && <p role="status">{notice}</p>}
      <Chips filter={filter} patch={patch} />
      {expanded && <Filters today={game.day} filter={filter} catalog={game.stock.map(i => i.id)} patch={patch} />}
      <Summary key={key} read={read} filter={filter} />
      <div className={s.line}>
        <b>Новые сверху</b>
        <label>По <select aria-label="Записей на странице" value={limit} onChange={e => size(Number(e.target.value))}>
          {[25, 50, 100].map(n => <option key={n}>{n}</option>)}</select></label>
        {!filter.firstSequence && <button onClick={() => patch({ through: game.lastEventSequence })}>Обновить</button>}
      </div>
      {!filter.firstSequence && filter.through < game.lastEventSequence && <p className={s.highlight} role="status">
        Есть новые записи. Нажмите «Обновить», чтобы включить их в итоги.</p>}
      <Pages key={key + limit} read={read} filter={filter} limit={limit} open={inspect} />
      {id && <Card id={id} through={filter.through} read={read} close={() => open('')} />}
      {audit && <Balance period={audit} read={read} close={() => verify(undefined)} records={() => {
        apply({ ...selection(game), ...audit })
        edit('')
        explain('')
        toggle(false)
        verify(undefined)
      }} />}
    </div>
  </Sheet>
}
