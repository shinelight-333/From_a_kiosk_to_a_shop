import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import type { ResetAdaptation } from '@shared/economy'
import type { JournalReplies } from '@shared/journal'
import { FIRST, SECOND } from '@shared/network'
import type { ProductId } from '@shared/product'
import { demandFor, ruleTarget } from '@shared/target'
import { Sheet } from '../journal/Documents'
import { JournalContext, JournalLink } from '../journal/Journal'
import type { Play } from '../overview/play'
import s from './Adaptation.module.css'

export const ResetContext = createContext<Play['command'] | undefined>(undefined)

interface Props {
  game: GameSnapshot
  storeId: string
  productId: ProductId
}

const pointName = (id: string) => 'Магазин № ' + (id === SECOND ? 2 : 1)

function Archive({ game, storeId, productId }: Props) {
  const read = useContext(JournalContext)
  const [pages, setPages] = useState([game.day + 1])
  const [page, show] = useState<JournalReplies['get_adaptation_history']>()
  const demand = demandFor(game.demandTargets, storeId, productId)
  function navigate(next: number[]) {
    show(undefined)
    setPages(next)
  }
  useEffect(() => read({ name: 'get_adaptation_history', storeId, productId, beforeDay: pages.at(-1)! }, show),
    [pages, productId, read, storeId])
  if (!page) return <p role="status">Загружаем дни…</p>
  if (!page.rows.length) return <p>Пока нет завершённых торговых дней.</p>
  return <>
    <p>Новые дни сверху. Дни до сброса хранятся для просмотра.</p>
    <table aria-label="Архив наблюдений">
      <thead><tr><th>День</th><th>Продано</th><th>Не хватило</th><th>Спрос</th><th>Участие в расчёте</th></tr></thead>
      <tbody>{page.rows.map(row => <tr key={row.day}>
        <th scope="row">{row.day}</th><td>{row.soldQuantity}</td><td>{row.shortageQuantity}</td><td>{row.demandQuantity}</td>
        <td>{row.isRecoveryDay ? 'Восстановление' : !row.eligible ? 'Неполный день' :
          row.day <= (demand?.resetThroughDay ?? 0) ? 'До сброса' :
            demand?.observations.some(o => o.day === row.day) ? 'В расчёте' : 'В архиве'}</td>
      </tr>)}</tbody>
    </table>
    <div className={s.tools}>
      {pages.length > 1 && <button type="button" onClick={() => navigate(pages.slice(0, -1))}>Новые дни</button>}
      {page.next && <button type="button" onClick={() => navigate([...pages, page.next!])}>Ранние дни</button>}
    </div>
  </>
}

function Reset({ game, storeId, productId }: Props) {
  const send = useContext(ResetContext)
  const [open, toggle] = useState(false)
  const [scope, choose] = useState<ResetAdaptation['scope']>('product')
  const [review, confirm] = useState<number>()
  const [busy, lock] = useState(false)
  const pending = useRef(false)
  const [error, fail] = useState(false)
  const [success, notify] = useState('')
  const network = game.second && game.second.activationDay <= game.day
  const ids = scope === 'network' ? [FIRST, SECOND] : [storeId]
  const product = game.stock.find(row => row.id === productId)!
  const items = scope === 'product' ? [product] : game.stock
  const count = ids.length * items.length
  const other = storeId === FIRST ? SECOND : FIRST
  const otherRule = game.automationRules?.find(r => r.storeId === other && r.productId === productId)
  const labels = { product: product.name + ' · ' + pointName(storeId), store: pointName(storeId), network: 'Вся сеть' }
  const reviewing = review !== undefined
  const stale = reviewing && review !== game.revision
  function close() {
    if (pending.current) return
    toggle(false)
    confirm(undefined)
    choose('product')
    fail(false)
  }
  function reset() {
    if (!send || pending.current || review === undefined || stale) return
    const base = { name: 'reset_adaptation', expectedRevision: review, confirmed: true } as const
    const action: ResetAdaptation = scope === 'network' ? { ...base, scope } : scope === 'store' ?
      { ...base, scope, storeId } : { ...base, scope, storeId, productId }
    pending.current = true
    lock(true)
    send(action, result => {
      pending.current = false
      lock(false)
      if (result.status !== 'accepted') return fail(true)
      notify(labels[scope] + ' · Адаптация сброшена. История сохранена.')
      close()
    })
  }
  return <>
    <button type="button" disabled={!send} onClick={() => { notify(''); toggle(true) }}>Сброс адаптации</button>
    {success && <p role="status">{success}</p>}
    {open && <Sheet title="Сброс адаптации" close={close}>
      <div className={s.resetPanel}>
        <div className={s.resetDetails} key={review ?? 'choose'} tabIndex={0} role="region"
          aria-label={reviewing ? 'Последствия сброса' : 'Выбор товаров'}>
          {!reviewing ? <>
            <h3>Что сбросить?</h3>
            <div className={s.options}>
              <button type="button" aria-pressed={scope === 'product'} onClick={() => choose('product')}>
                Один товар · {labels.product}</button>
              <button type="button" aria-pressed={scope === 'store'} onClick={() => choose('store')}>
                {labels.store} · Все {game.stock.length} товаров</button>
              {network && <button type="button" aria-pressed={scope === 'network'} onClick={() => choose('network')}>
                Вся сеть · По {game.stock.length} товаров в двух магазинах</button>}
            </div>
          </> : <h3>Подтвердите сброс</h3>}
          <div className={s.warning}>
            <b>{labels[scope]} · Расчётов к сбросу {count}</b>
            <p>Спрос начнём считать заново{scope !== 'product' && ', в том числе для товаров без правил'}.
              Адаптивные цели вернутся к начальным значениям. Сброс не создаст заказ.</p>
          </div>
          {reviewing && ids.map(id => <section key={id}>
            <h3>{pointName(id)} · Сохранённые условия</h3>
            {items.map(item => {
              const rule = game.automationRules?.find(r => r.storeId === id && r.productId === item.id)
              const demand = demandFor(game.demandTargets, id, item.id)
              return <div key={item.id} className={s.line}>
                <span>{item.name} · Дней {demand?.days ?? 0} → 0</span>
                <b>{rule?.mode === 'adaptive' ? 'Цель ' + ruleTarget(rule, demand).currentTarget + ' → ' +
                  rule.initialTarget + ' шт.' : rule ? 'Ручная цель ' + rule.initialTarget + ' шт.' : 'Без правила'}</b>
              </div>
            })}
          </section>)}
          {network && scope !== 'network' && <p>{pointName(other)} · Без изменений.
            {otherRule && ' ' + product.name + ' · Цель ' +
              ruleTarget(otherRule, demandFor(game.demandTargets, other, productId)).currentTarget + ' шт.'}</p>}
          <p>Деньги, запасы, достижения, история и состояние правил сохранятся.</p>
          <p>{game.phase === 'morning' ? 'Сегодняшняя торговля ещё не началась. Полный обычный день войдёт в расчёт.' :
            'Начнём собирать спрос заново со следующего полного обычного дня.'}</p>
        </div>
        <div className={s.tools}>
          {(stale || error) && !busy && <p role="alert">Данные изменились. Проверьте выбор ещё раз.</p>}
          <button type="button" disabled={busy} onClick={close}>Отмена</button>
          {reviewing && !stale && !error ? <button key="reset" className={s.danger} type="button" disabled={!send || busy}
            onClick={reset}>Сбросить · {labels[scope]}</button> :
            <button className={s.continue} type="button" disabled={!send || busy}
              onClick={() => { fail(false); confirm(game.revision) }}>Проверить выбор</button>}
        </div>
      </div>
    </Sheet>}
  </>
}

export function AdaptationHistory(props: Props) {
  const { game, storeId, productId } = props
  const [archive, show] = useState(false)
  const start = storeId === SECOND ? game.second?.activationDay : game.storeOpeningDay
  return <>
    <div className={s.tools}>
      <JournalLink view="adaptation" products={[productId]} storeId={storeId} start={start ?? 1}>История пересчётов</JournalLink>
      <button type="button" onClick={() => show(true)}>Спрос за все дни</button>
      <Reset {...props} />
    </div>
    {archive && <Sheet title="Спрос за все дни" close={() => show(false)}>
      <div className={s.reset}>
        <h3>{pointName(storeId)} · {game.stock.find(row => row.id === productId)?.name}</h3>
        <div className={s.details}><Archive {...props} /></div>
      </div>
    </Sheet>}
  </>
}
