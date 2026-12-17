import { useEffect, useRef, useState } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import { fallbacks, validSettings, type AutomationRule, type RuleSettings } from '@shared/automation'
import { readAmount } from '@shared/finance'
import { SECOND } from '@shared/network'
import type { ProductId } from '@shared/product'
import { remaining } from '../overview/Recovery'
import { money, type Play } from '../overview/play'
import s from './Rules.module.css'

interface Props extends Pick<Play, 'command'> {
  game: GameSnapshot
  disabled: boolean
  initial: ProductId | 'list'
  close: () => void
}

export function Rules({ game, disabled, command, initial, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [selected, select] = useState(initial)
  const [saved, notify] = useState('')
  const [busy, lock] = useState(false)
  const rules = game.automationRules?.filter(r => r.storeId === game.storeId) ?? []
  const product = game.stock.find(row => row.id === selected)
  const previous = rules.find(r => r.productId === selected)
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => { dialog.current?.scrollTo(0, 0) }, [selected])
  function back() {
    if (busy) return
    if (product) select('list')
    else close()
  }
  return <dialog ref={dialog} className={s.dialog} aria-label="Автозакупки"
    onCancel={e => { e.preventDefault(); back() }}>
    <header>
      <strong>Магазин № {game.storeId === SECOND ? 2 : 1}</strong>
      <span>День {game.day} · Утро</span>
    </header>
    <section className={s.body}>
      <div className={s.title}>
        <h2>Автозакупки</h2>
        <button type="button" disabled={busy} onClick={back}>{product ? 'Отмена' : 'Закрыть'}</button>
      </div>
      {product ? <Editor key={product.id} game={game} product={product} rule={previous}
        disabled={disabled || busy} command={command} lock={lock} done={() => {
          notify(product.name + ' · Правило сохранено и выключено')
          select('list')
        }} /> : <>
        {saved && <p className={s.saved} role="status">{saved}</p>}
        <h3>Выберите товар</h3>
        <p>На каждый товар можно настроить одно правило. Сохранение не создаёт заказ.</p>
        <div className={s.list}>
          {game.stock.map(item => {
            const rule = rules.find(r => r.productId === item.id)
            return <button key={item.id} onClick={() => { notify(''); select(item.id) }}>
              <span>{item.name} · {item.quantity + remaining(game, item.id)} шт.</span>
              <small>{rule ? 'Меньше ' + rule.threshold + ' → до ' + rule.initialTarget + ' шт. · Выключено' :
                'Настроить правило'}</small>
            </button>
          })}
        </div>
      </>}
    </section>
  </dialog>
}

function quantity(text: string) {
  return /^\d+$/.test(text.trim()) ? Number(text) : NaN
}

function reserveText(cents: number) {
  const digits = String(cents).padStart(3, '0')
  return digits.slice(0, -2) + (cents % 100 ? ',' + digits.slice(-2) : '')
}

function Editor({ game, product, rule, command, disabled, lock, done }: Pick<Props, 'game' | 'command' | 'disabled'> & {
  product: GameSnapshot['stock'][number], rule: AutomationRule | undefined,
  lock: (busy: boolean) => void, done: () => void
}) {
  const [limit, setLimit] = useState(rule ? String(rule.threshold) : '')
  const [target, setTarget] = useState(rule ? String(rule.initialTarget) : '')
  const [supplier, setSupplier] = useState<RuleSettings['supplierId']>(rule?.supplierId ?? 'city_warehouse')
  const [fallback, setFallback] = useState<keyof typeof fallbacks>(rule?.wholesaleFallback ?? 'skip')
  const [reserve, setReserve] = useState(rule ? reserveText(rule.cashReserve) : '')
  const [submitted, submit] = useState(false)
  const [failure, fail] = useState(false)
  const pending = useRef(false)
  const threshold = quantity(limit)
  const initialTarget = quantity(target)
  const cashReserve = readAmount(reserve)
  const validLimit = Number.isSafeInteger(threshold) && threshold > 0
  const validTarget = Number.isSafeInteger(initialTarget) && initialTarget > 0 && (!validLimit || initialTarget > threshold)
  const settings = { productId: product.id, supplierId: supplier, wholesaleFallback: fallback,
    threshold, initialTarget, cashReserve }
  const min = game.offers.find(o => o.productId === product.id && o.supplierId === 'wholesale_market')!.minimumQuantity
  function save() {
    if (pending.current || disabled) return
    submit(true)
    if (!validSettings(settings)) return
    pending.current = true
    lock(true)
    command({ name: 'save_automation_rule', storeId: game.storeId, settings }, result => {
      pending.current = false
      lock(false)
      if (result.status === 'accepted') done()
      else fail(true)
    })
  }
  return <form onSubmit={event => {
    event.preventDefault()
    save()
    if (!validSettings(settings)) {
      const field = !validLimit ? 'threshold' : !validTarget ? 'target' : 'reserve'
      event.currentTarget.querySelector<HTMLInputElement>('input[name="' + field + '"]')?.focus()
    }
  }}>
    <div className={s.product}>
      <h3>{product.name} · {product.quantity + remaining(game, product.id)} шт.</h3>
      <strong>Выключено</strong>
    </div>
    <div className={s.columns}>
      <fieldset disabled={disabled}>
        <legend>Фиксированная цель</legend>
        <label>Если осталось меньше, шт.
          <input name="threshold" inputMode="numeric" placeholder="Например, 10" value={limit}
            aria-invalid={submitted && !validLimit} onChange={e => setLimit(e.target.value)} />
          {submitted && !validLimit && <small role="alert">Укажите целое число от 1.</small>}
        </label>
        <label>Пополнить до, шт.
          <input name="target" inputMode="numeric" placeholder="Например, 50" value={target}
            aria-invalid={submitted && !validTarget} onChange={e => setTarget(e.target.value)} />
          {submitted && !validTarget && <small role="alert">Цель должна быть целым числом выше порога.</small>}
        </label>
        <label>Поставщик
          <select value={supplier} onChange={e => setSupplier(e.target.value as RuleSettings['supplierId'])}>
            <option value="city_warehouse">Городской склад</option>
            <option value="wholesale_market">Оптовая база</option>
          </select>
        </label>
        {supplier === 'wholesale_market' && <label>Если нужно 1–{min - 1} шт.
          <select value={fallback} onChange={e => setFallback(e.target.value as keyof typeof fallbacks)}>
            {Object.entries(fallbacks).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>}
        <label>Оставить в кассе, ₽
          <input name="reserve" inputMode="decimal" placeholder="Например, 2000" value={reserve}
            aria-invalid={submitted && cashReserve === null} onChange={e => setReserve(e.target.value)} />
          {submitted && cashReserve === null && <small role="alert">Укажите сумму от 0 ₽ с точностью до копейки.</small>}
        </label>
      </fieldset>
      <aside className={s.summary} aria-live="polite">
        <h3>Условие закупки</h3>
        {validLimit && validTarget ?
          <p>При {threshold} шт. заказа нет. При {threshold - 1} шт. включённое правило запросит пополнение до {initialTarget} шт.</p> :
          <p>Порог определяет, когда проверять возможность заказа. Цель задаёт нужный запас после пополнения.</p>}
        <p>В кассе <b>{money(game.cashBalance)}</b></p>
        {cashReserve !== null && <p>Резерв <b>{money(cashReserve)}</b></p>}
        <small>Правило останется выключенным. Деньги и запасы не изменятся.</small>
      </aside>
    </div>
    {failure && <p role="alert">Не удалось сохранить правило. Проверьте доступ к игре и повторите попытку.</p>}
    <button className={s.save} disabled={disabled}>Сохранить выключенным</button>
  </form>
}
