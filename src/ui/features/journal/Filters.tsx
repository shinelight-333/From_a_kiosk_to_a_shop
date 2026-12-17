import { useState } from 'react'
import { names } from '@shared/hall'
import { decisions, levels, modes, sources, titles, type Selection } from '@shared/journal'
import type { ProductId } from '@shared/product'
import s from './Journal.module.css'

interface Props {
  filter: Selection
  today: number
  catalog: ProductId[]
  patch: (changes: Partial<Selection>) => void
}

function choices<K extends string>(labels: Record<K, string>, selected: K[], set: (items: K[]) => void,
  keys: K[] = Object.keys(labels) as K[]) {
  return keys.map(key => <button key={key} aria-pressed={selected.includes(key)}
    onClick={() => set(selected.includes(key) ? selected.filter(i => i !== key) : [...selected, key])}>
    {labels[key]}</button>)
}

const kinds = { any: 'Любые записи', event: 'Только события', operation: 'Только операции' }
export function Chips({ filter: f, patch }: Pick<Props, 'filter' | 'patch'>) {
  return <div className={s.chips}>
    {f.checksOnly && <button onClick={() => patch({ checksOnly: false })}>Только проверки ×</button>}
    {f.results?.map(key => <button key={key} onClick={() => patch({ results: f.results?.filter(k => k !== key) ?? [] })}>{decisions[key]} ×</button>)}
    {f.levels?.map(key => <button key={key} onClick={() => patch({ levels: f.levels?.filter(k => k !== key) ?? [] })}>{levels[key]} ×</button>)}
    {f.modes?.map(key => <button key={key} onClick={() => patch({ modes: f.modes?.filter(k => k !== key) ?? [] })}>{modes[key]} ×</button>)}
    {f.products.map(key => <button key={key} onClick={() => patch({ products: f.products.filter(k => k !== key) })}>{names[key]} ×</button>)}
    {f.types.map(key => <button key={key} onClick={() => patch({ types: f.types.filter(k => k !== key) })}>{titles[key]} ×</button>)}
    {f.sources.map(key => <button key={key} onClick={() => patch({ sources: f.sources.filter(k => k !== key) })}>{sources[key]} ×</button>)}
    {f.kind !== 'any' && <button onClick={() => patch({ kind: 'any' })}>{kinds[f.kind]} ×</button>}
  </div>
}

export function Filters({ filter: f, today, patch, catalog }: Props) {
  const [start, from] = useState(String(f.start))
  const [end, to] = useState(String(f.end))
  const [error, warn] = useState(false)
  function apply(a: number, b: number) {
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b > today || a > b) {
      warn(true)
      return
    }
    warn(false)
    from(String(a))
    to(String(b))
    patch({ start: a, end: b })
  }
  return <section className={s.filters}>
    {!f.firstSequence && <><h3>Игровые дни · с 1 по {today}</h3>
    <div>
      <button onClick={() => apply(today, today)}>Сегодня</button>
      <button disabled={today < 2} onClick={() => apply(today - 1, today - 1)}>Вчера</button>
      {[7, 30].map(n => <button key={n} onClick={() => apply(Math.max(1, today - n + 1), today)}>{n} дней</button>)}
      <button onClick={() => apply(1, today)}>Всё время</button>
    </div>
    <form onSubmit={e => {
      e.preventDefault()
      const day = (t: string) => /^\d+$/.test(t) ? Number(t) : NaN
      apply(day(start), day(end))
    }}>
      <label>С <input inputMode="numeric" value={start} onChange={e => from(e.target.value)} /></label>
      <label>По <input inputMode="numeric" value={end} onChange={e => to(e.target.value)} /></label>
      <button>Применить</button>
    </form>
    {error && <p role="alert">Укажите дни с 1 по {today} в прямом порядке.</p>}
    </>}
    <h3>Товары</h3><div>{choices(names, f.products, products => patch({ products }), catalog)}</div>
    <h3>Источник</h3><div>{choices(sources, f.sources, sources => patch({ sources }))}</div>
    {f.view === 'automation' && <>
      <button aria-pressed={!!f.checksOnly} onClick={() => patch({ checksOnly: !f.checksOnly, kind: 'any' })}>Только проверки</button>
      <h3>Результат проверки</h3><div>{choices(decisions, f.results ?? [], results => patch({ results }))}</div>
    </>}
    <h3>Уровень сообщения</h3><div>{choices(levels, f.levels ?? [], levels => patch({ levels }))}</div>
    <h3>Режим игры</h3><div>{choices(modes, f.modes ?? [], modes => patch({ modes }))}</div>
    <h3>Вид записи</h3><div>{(Object.keys(kinds) as Selection['kind'][]).map(kind =>
      <button key={kind} aria-pressed={kind === f.kind} onClick={() => patch({ kind })}>{kinds[kind]}</button>)}</div>
    <details><summary>Типы операций и событий</summary>
      <div>{choices(titles, f.types, types => patch({ types }))}</div>
    </details>
  </section>
}
