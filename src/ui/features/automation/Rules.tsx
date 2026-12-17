import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import { fallbacks, validSettings, type AutomationRule, type RuleSettings } from '@shared/automation'
import { forecast, riskFacts, type Forecast } from '@shared/replenishment'
import { DEFAULT_MAXIMUM, demandFor, ruleTarget, WINDOW_DAYS } from '@shared/target'
import { readAmount } from '@shared/finance'
import { FIRST, SECOND } from '@shared/network'
import { batchFor } from '@shared/recovery'
import type { ProductId } from '@shared/product'
import { remaining } from '../overview/Recovery'
import { JournalLink } from '../journal/Journal'
import { CheckHistory, Notices } from './Notices'
import { AdaptationButton } from './Adaptation'
import { money, type Play } from '../overview/play'
import s from './Rules.module.css'

interface Props extends Pick<Play, 'command'> {
  game: GameSnapshot
  disabled: boolean
  initial: ProductId | 'list'
  initialStoreId?: string
  close: () => void
  arrival?: ReactNode
}

function pointForRules(business: GameSnapshot, storeId: string): GameSnapshot {
  const point = storeId === SECOND && business.second ? business.second : business
  return { ...business, ...point, recovery: batchFor(business.recovery, point.storeId) }
}

function ruleState(rule: AutomationRule) {
  return rule.enabled ? 'Включено' : rule.pausedByRecovery ? 'Приостановлено при получении помощи' : 'Выключено'
}

export function PausedRules({ game, command, disabled }: Pick<Props, 'game' | 'command' | 'disabled'>) {
  const [selected, select] = useState<AutomationRule>()
  const paused = game.automationRules?.filter(rule => rule.pausedByRecovery) ?? []
  if ((!paused.length && !selected) || game.bankrupt || game.phase === 'trading') return null
  const morning = game.phase === 'morning'
  return <>
    {!!paused.length && <section className={s.resume} aria-label="Приостановленные автозакупки">
      <strong>{game.recovery ? 'При получении помощи автозакупки приостановлены' : 'Вернуть автозакупки после восстановления?'}</strong>
      <p>На паузе · {paused.length}. {game.recovery ?
        'Приёмка партии не вызвала закупок. Можно возобновить отдельные правила ещё до окончания восстановления.' :
        'В расчёте снова учитываются полные обычные дни.'}</p>
      <p>Настройки сохранены. {morning ? 'Выберите товар и проверьте сумму перед включением.' :
        'Утром можно выбрать, какие правила включить.'} Без вашего подтверждения заказов по этим правилам не будет.</p>
      {(game.second ? [FIRST, SECOND] : [FIRST]).map((id, i) => {
        const rules = paused.filter(r => r.storeId === id)
        const title = 'Магазин № ' + (i + 1) + ' · Приостановлено ' + rules.length
        if (!rules.length) return <p key={id}>{title}</p>
        return <details key={id} open={morning && !game.recovery}>
          <summary>{title}</summary>
          {rules.map(rule => {
            const name = game.stock.find(row => row.id === rule.productId)!.name
            const demand = demandFor(game.demandTargets, id, rule.productId)
            const target = ruleTarget(rule, demand)
            return <div key={rule.id} className={s.line}>
              <span>{name} · Порог {rule.threshold} шт. · {rule.mode === 'adaptive' ? 'Адаптивная цель' : 'Цель'} {target.currentTarget} шт. · Резерв {money(rule.cashReserve)}
                {rule.mode === 'adaptive' && <small>Сохранено {demand?.days ?? 0} из {WINDOW_DAYS} дней
                  {demand?.lastCalculatedDay && ' · Последний расчёт за день ' + demand.lastCalculatedDay}</small>}
              </span>
              {morning && <button disabled={disabled} onClick={() => select(rule)}>Проверить · {name} · № {i + 1}</button>}
            </div>
          })}
        </details>
      })}
    </section>}
    {selected && <Rules game={game} disabled={disabled} command={command} initial={selected.productId}
      initialStoreId={selected.storeId} close={() => select(undefined)} />}
  </>
}

export function Rules({ game: business, disabled, command, initial, close, arrival, initialStoreId = business.storeId }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [scope, changeScope] = useState(initialStoreId)
  const game = pointForRules(business, scope)
  const network = !!business.second && business.second.activationDay <= business.day
  const points = network ? [FIRST, SECOND] : [FIRST]
  const all = scope === 'network'
  const [selected, select] = useState(initial)
  const [saved, notify] = useState('')
  const [busy, lock] = useState(false)
  const [review, confirm] = useState<number>()
  const [removing, remove] = useState(false)
  const [failed, fail] = useState(false)
  const rules = game.automationRules?.filter(r => r.storeId === game.storeId) ?? []
  const product = game.stock.find(row => row.id === selected)
  const previous = rules.find(r => r.productId === selected)
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => { dialog.current?.scrollTo(0, 0) }, [selected, review, removing])
  function back() {
    if (busy) return
    if (removing) { remove(false); fail(false) }
    else if (review !== undefined) confirm(undefined)
    else if (product) select('list')
    else close()
  }
  return <dialog ref={dialog} className={s.dialog} aria-label="Автозакупки" data-review={review !== undefined}
    onCancel={e => { e.preventDefault(); back() }}>
    <header>
      <strong>{all ? 'Сеть' : 'Магазин № ' + (game.storeId === SECOND ? 2 : 1)}</strong>
      <span>День {game.day} · Утро</span>
    </header>
    <section className={s.body}>
      {review === undefined && <div className={s.title}>
        <h2>Автозакупки</h2>
        <button type="button" disabled={busy} onClick={back}>
          {removing ? 'Назад к настройкам' : product ? 'Отмена' : 'Закрыть'}
        </button>
      </div>}
      {network && !product && <nav className={s.scope} aria-label="Правила магазинов">
        {['network', FIRST, SECOND].map((id, i) => <button key={id} type="button" aria-pressed={scope === id}
          onClick={() => { changeScope(id); notify('') }}>{i ? 'Магазин № ' + i : 'Сеть'}
          <small>Правил · {business.automationRules?.filter(r => !i || r.storeId === id).length ?? 0}</small>
        </button>)}
      </nav>}
      {review === undefined && !removing && <div className={s.history}>
        {product ? <JournalLink view="automation" storeId={game.storeId} products={[product.id]}>
          История · {product.name}</JournalLink> : all ? <CheckHistory /> : <CheckHistory storeId={game.storeId} />}
        {product && previous?.lastEvaluationId &&
          <JournalLink recordId={previous.lastEvaluationId}>Последняя проверка · {product.name}</JournalLink>}
      </div>}
      {review === undefined && scope === initialStoreId && arrival && <div className={s.arrival}>{arrival}</div>}
      {removing && previous && product && <section>
        <h3>Удалить правило для товара «{product.name}» в магазине № {game.storeId === SECOND ? 2 : 1}?</h3>
        <p>Настройки будут удалены. Расчёты, оплаченные поставки, деньги и запасы сохранятся.</p>
        {failed && <p role="alert">Не удалось изменить правило. Проверьте его состояние.</p>}
        <div className={s.actions}>
          {previous.enabled && <button className={s.secondary} disabled={disabled || busy} onClick={() => changeRule(previous, false)}>
            Отключить и сохранить настройки</button>}
          <button disabled={disabled || busy} onClick={() => changeRule(previous, true)}>Удалить правило · {product.name}</button>
        </div>
      </section>}
      {product ? <div hidden={removing} className={s.editor}>
        <Editor key={product.id} game={game} product={product} rule={previous}
          disabled={disabled || busy} command={command} lock={lock} revision={review} back={back} busy={busy}
          review={() => confirm(game.revision)} done={message => {
            notify(product.name + ' · ' + message)
            confirm(undefined)
            select('list')
          }}>
          {previous?.copiedFrom && <p>Правило скопировано из магазина № 1. Изменения действуют только в магазине № 2.
            Спрос собирается со дня открытия этой точки.</p>}
          {business.recovery && <p className={s.saved}>Дни восстановления не меняют расчёт спроса.
            При включении адаптивного правила магазин использует сохранённую цель или начальную, если подходящих дней меньше пяти.
            {network && ' Партия под реализацию учитывается только в магазине № ' +
              (business.recovery.storeId === SECOND ? 2 : 1) + '.'}</p>}
          {previous?.pausedByRecovery && <p className={s.saved}>После получения помощи это правило ждёт вашего решения.
            Можно включить его сейчас или оставить выключенным с сохранением настроек.</p>}
        </Editor>
        {previous && review === undefined && <button className={s.remove} disabled={disabled || busy}
          onClick={() => remove(true)}>Удалить правило</button>}
      </div> : <>
        {saved && <p className={s.saved} role="status">{saved}</p>}
        {all ? <Notices /> : <Notices storeId={game.storeId} />}
        <h3>Выберите товар</h3>
        <p>На каждый товар можно настроить одно правило. При включении заказ может пройти сразу.</p>
        <p>Если одновременно сработают несколько правил, магазин проверит их по порядку каталога.
          После каждого заказа для следующего товара останется меньше денег.</p>
        {points.filter(id => all || id === scope).map(id => {
          const point = pointForRules(business, id)
          const local = business.automationRules?.filter(r => r.storeId === id) ?? []
          return <section key={id} aria-label={'Товары магазина № ' + (id === SECOND ? 2 : 1)}>
            {network && <h3>Магазин № {id === SECOND ? 2 : 1} · Касса {money(point.cashBalance)} · Включено {local.filter(r => r.enabled).length}</h3>}
            <div className={s.list}>
              {point.stock.map(item => {
                const rule = local.find(r => r.productId === item.id)
                const demand = demandFor(point.demandTargets, id, item.id)
                return <button key={item.id} onClick={() => { notify(''); changeScope(id); select(item.id) }}>
                  <span>{item.name} · {item.quantity + remaining(point, item.id)} шт.</span>
                  <small>{rule ? 'Меньше ' + rule.threshold + ' → до ' + ruleTarget(rule, demand).currentTarget + ' шт. · ' +
                    ruleState(rule) : 'Настроить правило'}</small>
                  {rule?.mode === 'adaptive' && <small>Адаптивная цель · {demand?.days ?? 0} из {WINDOW_DAYS} дней</small>}
                </button>
              })}
            </div>
          </section>
        })}
      </>}
    </section>
  </dialog>

  function changeRule(rule: AutomationRule, deleting: boolean) {
    if (busy || disabled) return
    lock(true)
    command({ name: deleting ? 'delete_automation_rule' : 'disable_automation_rule',
      storeId: game.storeId, ruleId: rule.id }, result => {
      lock(false)
      fail(result.status !== 'accepted')
      if (result.status !== 'accepted') return
      notify(product!.name + (deleting ? ' · Правило удалено' : ' · Правило отключено, настройки сохранены'))
      remove(false)
      select('list')
    })
  }
}

function quantity(text: string) {
  return /^\d+$/.test(text.trim()) ? Number(text) : NaN
}

function reserveText(cents: number) {
  const digits = String(cents).padStart(3, '0')
  return digits.slice(0, -2) + (cents % 100 ? ',' + digits.slice(-2) : '')
}

function reason(f: Forecast) {
  switch (f.result) {
    case 'order': return 'Заказ пройдёт сразу после подтверждения.'
    case 'threshold': return 'Остаток не ниже порога. Заказ сейчас не нужен.'
    case 'minimum': return 'Нужно ' + f.requiredQuantity + ' шт. при минимуме ' + f.minimumQuantity + ' шт. Выбран пропуск.'
    case 'cash': return 'Доступно ' + money(f.availableCash) + ' с учётом резерва. Не хватает ' + money(f.missingCash) + '.'
    case 'loss': return 'Без заказа. Нет согласия на убыток ' + money(f.loss) + '. Утром можно изменить цену или условия закупки.'
    case 'range': return 'Слишком большая сумма. Уменьшите цель или резерв.'
  }
}

function Preview({ rule, calculation: f, review }: { rule: RuleSettings, calculation: Forecast, review: boolean }) {
  const order = f.result === 'order'
  const supplier = f.actualSupplierId === 'city_warehouse' ? 'Городской склад' : 'Оптовая база'
  return <aside className={s.summary} aria-live="polite">
    <h3>{review ? order ? 'Сейчас спишется' : 'Сейчас без списания' : 'Если применить сейчас'}
      {review && order && <strong>{money(f.orderCost)}</strong>}
    </h3>
    {review && !order && <p className={s.reason}>{reason(f)}</p>}
    {f.unitPrice !== undefined && <div className={s.total}>
      <span>{supplier} · {f.orderQuantity} × {money(f.unitPrice)}</span>
      {!review && <strong>{money(f.orderCost)}</strong>}
      {review && !order && <span> = {money(f.orderCost)}</span>}
    </div>}
    {f.orderQuantity > f.requiredQuantity &&
      <p>Оптовый минимум превысит цель на {f.orderQuantity - f.requiredQuantity} шт.</p>}
    {f.actualSupplierId && f.actualSupplierId !== rule.supplierId && <p>До оптового минимума не хватает {f.minimumQuantity - f.requiredQuantity} шт. Выбран городской склад.</p>}
    <div className={s.line}>Запас <b>{f.currentQuantity}{order && ' → ' + (f.currentQuantity + f.orderQuantity)} шт.</b></div>
    <div className={s.line}>Касса <b>{money(f.cashBefore)}{order && ' → ' + money(f.cashBefore - f.orderCost)}</b></div>
    <div className={s.line}>Резерв <b>{money(rule.cashReserve)}</b></div>
    {'requiredCash' in f && <div className={s.line}>Заказ с резервом <b>{money(f.requiredCash)}</b></div>}
    {order && <div className={s.line}>Сверх резерва <b>{money(f.cashBefore - f.orderCost - rule.cashReserve)}</b></div>}
    {riskFacts(f, money).map(([label, value]) => <div key={label} className={s.line}>{label} <b>{value}</b></div>)}
    {order && f.loss > 0 && <p>Риск в пределах ранее подтверждённого убытка.</p>}
    {!review && <p>{reason(f)}</p>}
    {!order && f.orderQuantity > 0 && <strong>Без списания. Запас и цена не изменятся.</strong>}
  </aside>
}

function Alternatives({ game, product, rule, calculation, choose, disabled }: Pick<Props, 'game' | 'disabled'> & {
  calculation: Forecast
  product: GameSnapshot['stock'][number], rule: RuleSettings, choose: (value: keyof typeof fallbacks) => void
}) {
  return <section>
    <h3>До цели {calculation.requiredQuantity} шт. · Оптовый минимум {calculation.minimumQuantity} шт.</h3>
    <div className={s.alternatives} role="group" aria-label="Варианты при недоборе минимума">
      {(['skip', 'city', 'minimum'] as const).map(key => {
        const selected = key === rule.wholesaleFallback
        const f = selected ? calculation :
          forecast({ ...rule, wholesaleFallback: key }, product, remaining(game, product.id), game.cashBalance, game.offers,
            demandFor(game.demandTargets, game.storeId, product.id))
        const extra = f.orderQuantity - f.requiredQuantity
        return <button key={key} type="button" aria-pressed={selected}
          disabled={disabled} onClick={() => choose(key)}>
          <strong>{fallbacks[key]}</strong>
          {f.result === 'range' ? <span>{reason(f)}</span> : <>
            <span>{f.unitPrice !== undefined && f.orderQuantity + ' × ' + money(f.unitPrice) + ' = '}{money(f.orderCost)}</span>
            <span>На полке {f.currentQuantity + (f.result === 'order' ? f.orderQuantity : 0)} шт.</span>
            {extra > 0 && <small>При закупке сверх цели {extra} шт.</small>}
            {f.result === 'cash' && <small>Без оплаты. Не хватает {money(f.missingCash)}</small>}
            {f.result === 'loss' && <small>Без оплаты. Риск убытка {money(f.loss)}</small>}
          </>}
        </button>
      })}
    </div>
  </section>
}

function Editor({ game, product, rule, command, disabled, lock, revision, review, done, back, busy, children }: Pick<Props, 'game' | 'command' | 'disabled'> & {
  back: () => void, busy: boolean, children: ReactNode
  product: GameSnapshot['stock'][number], rule: AutomationRule | undefined,
  lock: (busy: boolean) => void, revision: number | undefined, review: () => void, done: (message: string) => void
}) {
  const [limit, setLimit] = useState(rule ? String(rule.threshold) : '')
  const [target, setTarget] = useState(rule ? String(rule.initialTarget) : '')
  const [mode, setMode] = useState<AutomationRule['mode']>(rule?.mode ?? 'fixed')
  const [maximum, setMaximum] = useState(String(rule?.maximumTarget ?? DEFAULT_MAXIMUM))
  const adaptive = mode === 'adaptive'
  const demand = demandFor(game.demandTargets, game.storeId, product.id)
  const days = demand?.days ?? 0
  const [supplier, setSupplier] = useState<RuleSettings['supplierId']>(rule?.supplierId ?? 'city_warehouse')
  const [fallback, setFallback] = useState<keyof typeof fallbacks>(rule?.wholesaleFallback ?? 'skip')
  const [reserve, setReserve] = useState(rule ? reserveText(rule.cashReserve) : '')
  const [submitted, submit] = useState(false)
  const [failure, fail] = useState(false)
  const pending = useRef(false)
  const threshold = quantity(limit)
  const initialTarget = quantity(target)
  const maximumTarget = quantity(maximum)
  const cashReserve = readAmount(reserve)
  const validLimit = Number.isSafeInteger(threshold) && threshold > 0
  const validTarget = Number.isSafeInteger(initialTarget) && initialTarget > 0 && (!validLimit || initialTarget > threshold)
  const validMaximum = Number.isSafeInteger(maximumTarget) && maximumTarget > 0 &&
    (!validTarget || maximumTarget >= initialTarget)
  const settings = { productId: product.id, supplierId: supplier, wholesaleFallback: fallback,
    threshold, initialTarget, cashReserve, mode,
    ...(adaptive ? { maximumTarget } : rule?.maximumTarget !== undefined ? { maximumTarget: rule.maximumTarget } : {}) }
  const min = game.offers.find(o => o.productId === product.id && o.supplierId === 'wholesale_market')!.minimumQuantity
  const calculation = validSettings(settings) ?
    forecast(settings, product, remaining(game, product.id), game.cashBalance, game.offers, demand) : null
  const effective = validLimit && validTarget && (!adaptive || validMaximum)
    ? ruleTarget({ threshold, initialTarget, maximumTarget, mode }, demand) : null
  const stale = revision !== undefined && revision !== game.revision
  function save(enable: boolean) {
    if (pending.current || disabled) return
    submit(true)
    if (!validSettings(settings) || !calculation || stale) return
    if (enable && calculation.result === 'range') return
    if (enable && revision === undefined) {
      fail(false)
      review()
      return
    }
    pending.current = true
    lock(true)
    command(enable && revision !== undefined ?
      { name: 'enable_automation_rule', storeId: game.storeId, settings, expectedRevision: revision } :
      { name: 'save_automation_rule', storeId: game.storeId, settings }, result => {
      pending.current = false
      lock(false)
      if (result.status !== 'accepted') return fail(true)
      if (!enable) return done('Правило сохранено и выключено')
      done('Правило включено. ' + (result.operationIds.length ?
        'Принято ' + calculation.orderQuantity + ' шт. за ' + money(calculation.orderCost) +
        '. В кассе ' + money(calculation.cashBefore - calculation.orderCost) + '.' : reason(calculation)))
    })
  }
  const error = failure && <p role="alert">Не удалось сохранить правило. Проверьте условия и повторите попытку.</p>
  if (revision !== undefined && calculation && validSettings(settings)) {
    return <>
      <div className={s.product}><h2>{product.name}</h2><strong>{adaptive ? 'Адаптивная цель' : 'Фиксированная цель'}</strong></div>
      <div className={s.reviewDetails} tabIndex={0} role="region" aria-label="Расчёт и условия автозакупки">
        <Preview rule={settings} calculation={calculation} review />
        <section className={s.conditions}>
          <h3>{rule?.enabled ? 'Применить изменения?' : 'Включить автозакупку?'}</h3>
          <div className={s.line}>Если осталось меньше <b>{threshold} шт.</b></div>
          <div className={s.line}>Пополнить до <b>{calculation.targetQuantity} шт.</b></div>
          {adaptive && <>
            <div className={s.line}>Подходящие дни <b>{days} из {WINDOW_DAYS}</b></div>
            <div className={s.line}>Начальная цель <b>{initialTarget} шт.</b></div>
            <div className={s.line}>Максимум <b>{maximumTarget} шт.</b></div>
            <p>После пяти подходящих дней цель меняется по спросу. Следующие заказы могут отличаться по сумме.</p>
          </>}
          <div className={s.line}>Поставщик <b>{supplier === 'city_warehouse' ? 'Городской склад' : 'Оптовая база'}</b></div>
          {supplier === 'wholesale_market' && <div className={s.line}>Если нужно 1–{min - 1} шт. <b>{fallbacks[fallback]}</b></div>}
          {children}
        </section>
        <small>Утром и в течение дня магазин проверит запас и сможет повторить заказ без подтверждения. Отключить правило можно в отделе товара.</small>
      </div>
      <div className={s.reviewActions}>
        {stale && <p role="alert">Данные изменились. Вернитесь к настройкам и проверьте новый расчёт.</p>}
        {error}
        <button type="button" className={s.secondary} disabled={busy} onClick={back} aria-label="Назад к настройкам">
          Назад<span> к настройкам</span>
        </button>
        <button type="button" disabled={disabled || stale || calculation.result === 'range'} onClick={() => save(true)}>
          {rule?.enabled ? 'Применить' : 'Включить'} · {calculation.result === 'order' ?
            'Сейчас ' + money(calculation.orderCost) : 'Без закупки'}
        </button>
      </div>
    </>
  }
  return <form onSubmit={event => {
    event.preventDefault()
    save(true)
    if (!validSettings(settings)) {
      const field = !validLimit ? 'threshold' : !validTarget ? 'target' : adaptive && !validMaximum ? 'maximum' : 'reserve'
      event.currentTarget.querySelector<HTMLInputElement>('input[name="' + field + '"]')?.focus()
    }
  }}>
    {children}
    <div className={s.product}>
      <h3>{product.name} · {product.quantity + remaining(game, product.id)} шт.</h3>
      <strong>{rule ? ruleState(rule) : 'Выключено'}</strong>
      <AdaptationButton game={game} productId={product.id} draft={validSettings(settings) ? settings : null} />
    </div>
    <div className={s.columns}>
      <fieldset disabled={disabled} aria-label="Условия автозакупки">
        <div className={s.mode} role="group" aria-label="Режим цели">
          <button type="button" aria-pressed={!adaptive} onClick={() => setMode('fixed')}>Фиксированная</button>
          <button type="button" aria-pressed={adaptive} onClick={() => setMode('adaptive')}>Адаптивная</button>
        </div>
        <label>Если осталось меньше, шт.
          <input name="threshold" inputMode="numeric" placeholder="Например, 10" value={limit}
            aria-invalid={submitted && !validLimit} onChange={e => setLimit(e.target.value)} />
          {submitted && !validLimit && <small role="alert">Укажите целое число от 1.</small>}
        </label>
        <label>{adaptive ? 'Начальная цель, шт.' : 'Пополнить до, шт.'}
          <input name="target" inputMode="numeric" placeholder="Например, 50" value={target}
            aria-invalid={submitted && !validTarget} onChange={e => setTarget(e.target.value)} />
          {submitted && !validTarget && <small role="alert">Цель должна быть целым числом выше порога.</small>}
        </label>
        {adaptive && <label>Максимум, шт.
          <input name="maximum" inputMode="numeric" value={maximum}
            aria-invalid={submitted && !validMaximum} onChange={e => setMaximum(e.target.value)} />
          {submitted && !validMaximum && <small role="alert">Укажите целое число от {validTarget ? initialTarget : 1} шт.</small>}
        </label>}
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
        {adaptive && <section className={s.demand} aria-live="polite">
          <div className={s.line}>Подходящие дни <b>{days} из {WINDOW_DAYS}</b></div>
          <progress aria-label="Подходящие дни" value={days} max={WINDOW_DAYS} />
          {effective && <div className={s.line}>Действующая цель <b>{effective.currentTarget} шт.</b></div>}
          <small>{days < WINDOW_DAYS ? 'До пятого подходящего дня действует начальная цель.' :
            effective?.reason === 'maximum' ? 'Запас по спросу ограничен вашим максимумом.' :
            effective?.reason === 'minimum' ? 'Минимальная цель на одну единицу выше порога.' :
              'Запас на два дня по спросу за пять подходящих дней.'}</small>
        </section>}
      </fieldset>
      {calculation && validSettings(settings) ? <Preview rule={settings} calculation={calculation} review={false} /> :
        <aside className={s.summary}>
          <h3>Условие закупки</h3>
          <p>Задайте порог, цель и резерв, чтобы увидеть расчёт.</p>
          <p>В кассе <b>{money(game.cashBalance)}</b></p>
          <small>Сохранение выключенным не меняет деньги и запасы.</small>
        </aside>}
    </div>
    {supplier === 'wholesale_market' && calculation && calculation.currentQuantity < threshold &&
      calculation.requiredQuantity < min && validSettings(settings) &&
      <Alternatives game={game} product={product} rule={settings} calculation={calculation} choose={setFallback} disabled={disabled} />}
    {effective && <p>При {threshold} шт. заказа нет. При {threshold - 1} шт. включённое правило запросит пополнение до {effective.currentTarget} шт.</p>}
    {error}
    <div className={s.actions}>
      <button type="button" className={s.secondary} disabled={disabled} onClick={() => save(false)}>
        {rule?.enabled ? 'Отключить и сохранить' : rule?.pausedByRecovery ? 'Оставить выключенным' : 'Сохранить выключенным'}
      </button>
      <button type="submit" disabled={disabled || calculation?.result === 'range'}>
        {rule?.enabled ? 'Проверить изменения' : 'Перейти к включению'}
      </button>
    </div>
  </form>
}
