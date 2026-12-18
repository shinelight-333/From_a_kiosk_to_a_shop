import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import { fallbacks, inherited, protectedFields, ruleFields, type RuleEdit, type RuleField, type RuleValues } from '@shared/automation'
import { activePoints, planRules, type PlannedRule } from '@shared/rule-plan'
import { readAmount } from '@shared/finance'
import { departments, names } from '@shared/hall'
import type { ProductId } from '@shared/product'
import { Icon } from '../overview/Kiosk'
import { money, type Play } from '../overview/play'
import { JournalLink } from '../journal/Journal'
import { Notices } from './Notices'
import b from './BulkRules.module.css'

const labels = {
  threshold: 'Если меньше', initialTarget: 'Пополнить до', cashReserve: 'Резерв кассы',
  supplierId: 'Поставщик', wholesaleFallback: 'Если меньше минимума',
}
const suppliers = { city_warehouse: 'Городской склад', wholesale_market: 'Оптовый рынок' }
const actions = { enable: 'Включить с закупкой', save: 'Сохранить настройки', disable: 'Отключить' }
const quantity = (text: string) => /^\d+$/.test(text) ? Number(text) : NaN
function toggle<T>(set: T[], value: T) {
  return set.includes(value) ? set.filter(item => item !== value) : [...set, value]
}

function description(row: PlannedRule) {
  const f = row.check
  if (!row.changed) return row.skipped.length ? 'Исключение' : !row.previous ? 'Нет правила' : 'Без изменений'
  if (!f) return row.enabled ? 'Останется включено' : 'Выключено'
  switch (f.result) {
    case 'threshold': return 'На полке ' + f.currentQuantity + ' шт. · порог не пройден'
    case 'minimum': return 'Пропуск · нужно ' + f.requiredQuantity + ' из ' + f.minimumQuantity + ' шт.'
    case 'cash': return 'Пропуск · не хватает ' + money(f.missingCash)
    case 'loss': return 'Пропуск · риск убытка ' + money(f.loss)
    case 'range': return 'Слишком большая сумма'
    case 'order': return suppliers[f.actualSupplierId] + ' · ' + f.orderQuantity + ' шт. за ' + money(f.orderCost)
  }
}

function RuleLine({ row }: { row: PlannedRule }) {
  const { values, check } = row
  return <details className={b.item}>
    <summary><strong>{names[row.productId]}</strong> · {description(row)}{row.changed && !!row.skipped.length && ' · Есть исключения'}</summary>
    <p>Порог {values.threshold} шт. · Цель {values.initialTarget} шт. · Резерв {money(values.cashReserve)}</p>
    <p>{suppliers[values.supplierId]}{values.supplierId === 'wholesale_market' && ' · ' + fallbacks[values.wholesaleFallback]}</p>
    {!!row.skipped.length && <p>Сохранены исключения · {row.skipped.map(key => labels[key]).join(', ')}</p>}
    {check && <p>На полке {check.currentQuantity} шт. · В кассе {money(check.cashBefore)} · Доступно {money(check.availableCash)}</p>}
    {check?.unitPrice && <p>Расчёт · {check.orderQuantity} × {money(check.unitPrice)} = {money(check.orderCost)}</p>}
  </details>
}

interface Props extends Pick<Play, 'command'> {
  game: GameSnapshot
  initialStoreId: string
  close: () => void
  disabled: boolean
  individual: () => void
}

export function BulkRules({ game, initialStoreId, close, command, disabled, individual }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const pending = useRef(false)
  const points = activePoints(game)
  const ids = points.map(p => p.storeId)
  const all = game.stock.map(i => i.id)
  const rules = game.automationRules ?? []
  const [stores, setStores] = useState(initialStoreId === 'network' ? ids : [initialStoreId])
  // После расширения предлагаем новые позиции, не меняя отключённые вручную правила.
  const unconfigured = game.isStore && stores.length === 1
    ? all.filter(id => !rules.some(rule => rule.storeId === stores[0] && rule.productId === id)) : []
  const [products, setProducts] = useState<ProductId[]>(unconfigured.length ? unconfigured : all)
  const [scope, setScope] = useState<RuleEdit['scope']>('common')
  const [action, setAction] = useState<RuleEdit['action']>(rules.length && !unconfigured.length ? 'save' : 'enable')
  const [checked, mark] = useState<RuleField[]>(rules.length || game.isStore ? [] : [...ruleFields])
  const [review, show] = useState<number>()
  const [busy, lock] = useState(false)
  const [failed, fail] = useState(false)
  const [history, browse] = useState(false)
  const base = inherited(game.ruleDefaults, initialStoreId)
  const [threshold, limit] = useState(String(base.threshold))
  const [target, fill] = useState(String(base.initialTarget))
  const [reserve, keep] = useState(String(base.cashReserve / 100).replace('.', ','))
  const [supplier, supply] = useState(base.supplierId)
  const [fallback, choose] = useState(base.wholesaleFallback)
  const enabled = rules.filter(r => stores.includes(r.storeId) && products.includes(r.productId) && r.enabled).length
  const remaining = all.filter(id => stores.some(storeId =>
    !rules.some(rule => rule.storeId === storeId && rule.productId === id && rule.enabled)))
  const editing = review === undefined
  const stale = !editing && review !== game.revision
  const patch: Partial<RuleValues> = {}
  if (action !== 'disable') {
    if (checked.includes('threshold')) patch.threshold = quantity(threshold)
    if (checked.includes('initialTarget')) patch.initialTarget = quantity(target)
    if (checked.includes('cashReserve')) patch.cashReserve = readAmount(reserve) ?? -1
    if (checked.includes('supplierId')) patch.supplierId = supplier
    if (checked.includes('wholesaleFallback')) patch.wholesaleFallback = fallback
  }
  if (scope === 'reset') {
    for (const key of checked) Object.assign(patch, { [key]: base[key] })
  }
  const edit = { stores, products, patch, action, scope }
  const plan = planRules(game, edit)
  const changed = plan?.rows.filter(r => r.changed).length ?? 0
  const cost = plan?.totals.reduce((sum, p) => sum + p.before - p.after, 0) ?? 0
  const protectedCount = rules.filter(r => stores.includes(r.storeId) && products.includes(r.productId) &&
    protectedFields(r).length).length
  const first = checked.length === ruleFields.length && !rules.length && !game.isStore && action === 'enable' && scope === 'common'
  const blocked = !plan || (!changed && !plan.defaultsChanged) || plan.rows.some(r => r.check?.result === 'range')
  const selection = stores.length * products.length
  const place = (id: string) => game.isStore ? 'Магазин № ' + Number(id.slice(-3)) : 'Ларёк'
  const reset = scope === 'reset'
  useLayoutEffect(() => { dialog.current?.showModal() }, [])
  useLayoutEffect(() => { scroll.current?.scrollTo(0, 0) }, [review, history, scope])

  function back() {
    if (pending.current) return
    if (!editing) { show(undefined); fail(false) }
    else close()
  }
  function apply() {
    if (pending.current || disabled || blocked) return
    if (editing || stale) { show(game.revision); fail(false); return }
    pending.current = true
    lock(true)
    command({ name: 'edit_automation_rules', edit, expectedRevision: review }, result => {
      pending.current = false
      lock(false)
      if (result.status === 'accepted') close()
      else fail(true)
    })
  }
  function field(key: RuleField, input: ReactNode) {
    const active = checked.includes(key)
    return <div className={b.field} data-active={active}>
      <label>{!first && <input type="checkbox" checked={active} onChange={() => mark(toggle(checked, key))} />}
        {labels[key]}</label>
      {reset || !active ? <small>{active ? 'Общее значение' : 'Без изменений'}</small> :
        <fieldset>{input}</fieldset>}
    </div>
  }
  function step(key: 'threshold' | 'initialTarget', text: string, change: (v: string) => void) {
    const value = Number(text) || 0
    return field(key, <>
      <button aria-label={'Уменьшить · ' + labels[key]} disabled={value <= 1} onClick={() => change(String(value - 1))}>−</button>
      <input aria-label={labels[key] + ', шт.'} inputMode="numeric" value={text} onChange={e => change(e.target.value)} />
      <small>шт.</small>
      <button aria-label={'Увеличить · ' + labels[key]} onClick={() => change(String(value + 1))}>+</button>
    </>)
  }

  return <dialog ref={dialog} className={b.dialog} aria-label="Автозакупки" data-kiosk={!game.isStore} data-bulk={editing && !first && !history}
    onCancel={e => { e.preventDefault(); back() }}>
    <div className={b.head}>
      <Icon name="auto" /><h2>{editing ? 'Автозакупки' : 'Проверка правил'}</h2>
      <button aria-label={editing ? 'Закрыть' : 'Назад к настройкам'} onClick={back} disabled={busy}>{editing ? '×' : '←'}</button>
    </div>
    {editing && <nav className={b.tabs}>
      <button aria-pressed={!history && scope === 'common'} onClick={() => { browse(false); setScope('common') }}>Настройки</button>
      <button aria-pressed={!history && scope !== 'common'} onClick={() => {
        browse(false); setScope('exception'); setAction('save'); mark([])
      }}>Исключения · {protectedCount}</button>
      <button aria-pressed={history} onClick={() => browse(true)}>История</button>
    </nav>}
    <div ref={scroll} className={b.body}>
      {history ? <div className={b.history}>
        <JournalLink view="automation" checksOnly>История проверок</JournalLink>
        <JournalLink view="automation">Все изменения правил</JournalLink>
        <Notices />
      </div> : editing ? <>
        {points.length > 1 && <details className={b.picker}>
          <summary>{stores.length === ids.length ? 'Все магазины' : 'Выбрано магазинов'} · {stores.length}</summary>
          <button onClick={() => setStores(ids)}>Все магазины</button>
          {ids.map(id => <label key={id}><input type="checkbox" checked={stores.includes(id)}
            onChange={() => setStores(toggle(stores, id))} />{place(id)}</label>)}
        </details>}
        <details className={b.picker}>
          <summary>
            {products.length === all.length ? 'Все товары' : 'Товары'} · {products.length} из {all.length}
            {!game.isStore && <span>{all.map(id => <span key={id} data-selected={products.includes(id)}><Icon name={id} /></span>)}</span>}
          </summary>
          <div className={b.groups}>
            <button onClick={() => setProducts(all)}>Все товары</button>
            <button onClick={() => setProducts([])}>Снять выбор</button>
            {departments.map(d => {
              const available = d.ids.filter(id => all.includes(id))
              return !!available.length && <button key={d.title} onClick={() => setProducts(available)}>{d.title}</button>
            })}
          </div>
          <div className={b.products}>{all.map(id => <label key={id}>
            <input type="checkbox" checked={products.includes(id)} onChange={() => setProducts(toggle(products, id))} />
            {names[id]}
          </label>)}</div>
        </details>
        {!first && <div className={b.line}>
          <b>Выбрано · {selection}</b>Включено · {enabled}
        </div>}
        {game.isStore && scope === 'common' && stores.length > 0 && <>
          {unconfigured.length > 0 && <p>Без правил · {unconfigured.map(id => names[id]).join(', ')}</p>}
          {remaining.length > 0 && !checked.length && <button className={b.remaining} disabled={disabled} onClick={() => {
            setProducts(remaining)
            setAction('enable')
            show(game.revision)
          }}>Включить остальные товары</button>}
        </>}
        {scope !== 'common' && <>
          <select aria-label="Исключения" value={scope} onChange={e => setScope(e.target.value as RuleEdit['scope'])}>
            <option value="exception">Защитить отмеченные поля</option>
            <option value="reset">Вернуть общие значения</option>
          </select>
          {rules.filter(r => stores.includes(r.storeId) && products.includes(r.productId)).map(r => {
            const keys = protectedFields(r)
            return !!keys.length && <p key={r.id}>{place(r.storeId)} · {names[r.productId]} · {keys.map(key => labels[key]).join(', ')}</p>
          })}
        </>}
        {!first && scope === 'common' && <select aria-label="Действие" value={action}
          onChange={e => setAction(e.target.value as RuleEdit['action'])}>
          {Object.entries(actions).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>}
        {action !== 'disable' && <>
          {!first && <small>{scope === 'common' ? 'Меняются только отмеченные поля без исключений.' : 'Отметьте поля для выбранных товаров.'}</small>}
          {step('threshold', threshold, limit)}
          {step('initialTarget', target, fill)}
          {field('cashReserve', <><input aria-label="Резерв кассы, ₽" value={reserve} inputMode="decimal"
            onChange={e => keep(e.target.value)} /><b>₽</b></>)}
          {field('supplierId', <select aria-label="Выбор поставщика" value={supplier}
            onChange={e => supply(e.target.value as RuleValues['supplierId'])}>
            {Object.entries(suppliers).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
          </select>)}
          {(!first || supplier === 'wholesale_market') && field('wholesaleFallback',
            <select aria-label="При недоборе опта" value={fallback}
              onChange={e => choose(e.target.value as RuleValues['wholesaleFallback'])}>
              {Object.entries(fallbacks).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
            </select>)}
        </>}
        <div className={b.line}>
          <button onClick={individual}>По одному товару ›</button>
          {first && <button onClick={() => setAction('save')}>Только настройки</button>}
        </div>
      </> : plan && <>
        <h3>{actions[action]}</h3>
        {!!checked.length && action !== 'disable' && !reset && <p>{checked.map(key => labels[key] + ' · ' + (key === 'supplierId' ? suppliers[supplier] : key === 'wholesaleFallback' ? fallbacks[fallback] : key === 'cashReserve' ? money(patch.cashReserve!) : patch[key] + ' шт.')).join(' / ')}</p>}
        <p>Изменится · {changed} из {selection}. Без изменений · {selection - changed}.</p>
        {plan.defaultsChanged && <p>Общие поля наследуют новые товары{stores.length > 1 && stores.length === points.length && ' и магазины'}. Исключения сохранятся.</p>}
        {action === 'enable' && <p>Заказы идут по порядку каталога. Утром и при продаже запасы пополняются автоматически.</p>}
        {reset && <p>Выбранные поля вернутся к общим значениям точки.</p>}
        {action === 'save' && <p>Сейчас списаний нет. Новые правила выключены. Действующие сохранят свой статус.</p>}
        {action === 'disable' && <p>Параметры сохранятся. Новых заказов по отключённым правилам не будет.</p>}
        {plan.totals.map(point => <section key={point.storeId}>
          <h3>{place(point.storeId)} · {money(point.before)} → {money(point.after)}</h3>
          {plan.rows.filter(row => row.storeId === point.storeId).map(row => <RuleLine key={row.productId} row={row} />)}
        </section>)}
      </>}
      {!history && plan && plan.rows.map(row => row.check && row.check.loss > 0 &&
        <p role="alert" key={row.storeId + row.productId}>{place(row.storeId)} · {names[row.productId]} · Риск убытка {money(row.check.loss)}.
          {row.check.result === 'order' ? ' В пределах вашего согласия.' : ' Заказ пропущен.'}</p>)}
    </div>
    {!history && <div className={b.bottom}>
      {failed && <p role="alert">Изменения не сохранены. Проверьте расчёт ещё раз.</p>}
      {stale && <p role="alert">Данные изменились. Проверьте обновлённый расчёт.</p>}
      {blocked ? <p role="status">{!selection ? 'Выберите точку и товары.' : !plan && scope !== 'common' && !checked.length ?
        'Отметьте поля исключения.' : !plan ? 'Проверьте резерв и количества. Цель должна быть выше порога для каждого товара.' :
        !changed ? 'Нет изменений для выбранных товаров.' : 'Уменьшите цель или резерв.'}</p> :
        <div className={b.total}>
          <div>{editing && action !== 'enable' ? 'Изменится' : first ? 'Первая закупка' : 'К оплате'}
            <strong>{editing && action !== 'enable' ? changed + ' из ' + selection : money(cost)}</strong></div>
          {plan.totals.length === 1 ? <div>Останется<strong>{money(plan.totals[0]!.after)}</strong></div> :
            <div>{editing && action !== 'enable' ? 'К оплате' : 'Изменится'}
              <strong>{editing && action !== 'enable' ? money(cost) : changed + ' из ' + selection}</strong></div>}
        </div>}
      <button className={b.primary} disabled={disabled || busy || blocked} onClick={apply}>
        {busy ? 'Сохраняем…' : stale ? 'Проверить заново' : editing ? first ? 'Проверить закупку' : 'Проверить изменения' :
          action === 'enable' ? cost ? 'Включить и купить' : 'Включить без закупки' : actions[action]}
      </button>
    </div>}
  </dialog>
}
