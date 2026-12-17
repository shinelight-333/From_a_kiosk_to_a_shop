import { useState } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import type { RuleSettings } from '@shared/automation'
import { FIRST, SECOND } from '@shared/network'
import type { ProductId } from '@shared/product'
import { batchFor } from '@shared/recovery'
import { forecast, type Forecast } from '@shared/replenishment'
import { adaptiveTarget, DEFAULT_MAXIMUM, demandFor, WEIGHT_SUM, WINDOW_DAYS,
  type DemandTarget } from '@shared/target'
import { DemandChart } from './DemandChart'
import { Sheet, signed } from '../journal/Documents'
import { JournalLink } from '../journal/Journal'
import { money } from '../overview/play'
import { AdaptationHistory } from './AdaptationHistory'
import { useGame } from '../../store/morning'
import s from './Adaptation.module.css'

const units = (n: number) => (n > 0 ? '+' : '') + n + ' шт.'
const decimal = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 })
type Target = ReturnType<typeof adaptiveTarget>

function limitReason(target: Target, rule: RuleSettings) {
  switch (target.reason) {
    case 'initial': return 'До пяти подходящих дней действует начальная цель.'
    case 'minimum': return 'Расчёт дал ' + target.calculatedTarget + ' шт. Минимум на 1 шт. выше порога ' + rule.threshold + ' шт.'
    case 'maximum': return 'Расчёт дал ' + target.calculatedTarget + ' шт. Цель ограничена заданным максимумом.'
    case 'demand': return 'Спрос на два дня укладывается в границы цели.'
  }
}

function Calculation({ demand, target, rule }: {
  demand: DemandTarget, target: Target | undefined, rule: RuleSettings | undefined
}) {
  const rows = demand.observations
  const complete = demand.calculatedTarget !== undefined
  const mean = demand.weightedSum / WEIGHT_SUM
  const sign = Number(mean.toFixed(2)) === mean ? '=' : '≈'
  return <details className={s.details}>
    <summary>{complete && target ? 'Как получилась цель ' + target.currentTarget + ' шт.' : 'Спрос по дням в таблице'}</summary>
    <table aria-label="Расчёт спроса по дням">
      <thead><tr><th>День</th><th>Продано</th><th>Не хватило</th><th>Спрос</th>
        {complete && <><th>Вес</th><th>С весом</th></>}</tr></thead>
      <tbody>{rows.map((row, i) => <tr key={row.day}>
        <th scope="row">{row.day}</th><td>{row.soldQuantity}</td><td>{row.shortageQuantity}</td><td>{row.demandQuantity}</td>
        {complete && <><td>{i + 1}</td><td>{row.demandQuantity * (i + 1)}</td></>}
      </tr>)}</tbody>
    </table>
    {complete && <>
      <p>Умножаем спрос каждого дня на его вес и складываем результаты.</p>
      <strong>{rows.map((row, i) => row.demandQuantity * (i + 1)).join(' + ')} = {demand.weightedSum}</strong>
      <p>Сумма весов · {rows.map((_, i) => i + 1).join(' + ')} = {WEIGHT_SUM}</p>
      <p>Среднее за день · {demand.weightedSum} ÷ {WEIGHT_SUM} {sign} {decimal(mean)} шт.</p>
      <p>На два дня · {demand.weightedSum} × 2 ÷ {WEIGHT_SUM} {sign} {decimal(mean * 2)} шт.
        Округляем вверх один раз в конце · <b>{demand.calculatedTarget} шт.</b></p>
      {target && rule && <p>Границы от {rule.threshold + 1} до {rule.maximumTarget ?? DEFAULT_MAXIMUM} шт.
        {' '}{limitReason(target, rule)} Итог · <b>{target.currentTarget} шт.</b></p>}
    </>}
  </details>
}

function Outcome({ value: f }: { value: Forecast }) {
  switch (f.result) {
    case 'threshold': return <>Запас не ниже порога. Заказ не нужен.</>
    case 'minimum': return <>Нужно {f.requiredQuantity} шт. При минимуме {f.minimumQuantity} шт. заказ пропускается.</>
    case 'range': return <>Сумма или количество слишком велики для расчёта.</>
    case 'cash': return <>С резервом нужно {money(f.requiredCash)}. Не хватает {money(f.missingCash)}. Без списания.</>
    case 'loss': return <>Заказ пропускается из-за риска убытка {money(f.loss)}.</>
    case 'order': return <>С резервом нужно {money(f.requiredCash)}. После оплаты останется {money(f.cashBefore - f.orderCost)}.
      {f.loss > 0 && ' Риск убытка в пределах согласованной суммы.'}</>
  }
}

function Order({ title, value: f, rule }: { title: string, value: Forecast, rule: RuleSettings }) {
  return <div>
    <b>{title} · {f.targetQuantity} шт.</b>
    {f.unitPrice !== undefined && <>
      <strong>{f.orderQuantity} × {money(f.unitPrice)} = {money(f.orderCost)}</strong>
      <small>{f.actualSupplierId === 'city_warehouse' ? 'Городской склад' : 'Оптовая база'}
        {f.orderQuantity > f.requiredQuantity && ' · Сверх цели ' + (f.orderQuantity - f.requiredQuantity) + ' шт.'}</small>
      {f.actualSupplierId !== rule.supplierId && <small>До оптового минимума не хватает {f.minimumQuantity - f.requiredQuantity} шт.</small>}
    </>}
    <p><Outcome value={f} /></p>
  </div>
}

function Comparison({ initial, current, rule }: { initial: Forecast, current: Forecast, rule: RuleSettings }) {
  return <details className={s.details}>
    <summary>Прогноз следующего заказа</summary>
    <p>Одинаковые условия для обеих целей. На полке {current.currentQuantity} шт., порог {rule.threshold} шт.
      В кассе {money(current.cashBefore)}, резерв {money(rule.cashReserve)}. Цены на сегодня.</p>
    <div className={s.orders}>
      <Order title="Начальная цель" value={initial} rule={rule} />
      <Order title="Адаптивная цель" value={current} rule={rule} />
    </div>
    {initial.orderQuantity > 0 && current.orderQuantity > 0 && <p><b>Разница в заявках · {units(current.orderQuantity - initial.orderQuantity)}
      {' · '}{signed(current.orderCost - initial.orderCost)}</b></p>}
    <small>Прогноз не оформляет заказ. При следующей проверке магазин учтёт остаток, цены и кассу на тот момент.</small>
  </details>
}

interface Props {
  game: GameSnapshot
  productId?: ProductId
  draft?: RuleSettings | null
}

// В отделе и форме правила передаётся только касса выбранной точки.
// Для сравнения берём обе кассы и партию получателя из общего снимка.
function storeForecast(game: GameSnapshot, storeId: string, rule: RuleSettings) {
  const point = storeId === SECOND && game.second ? game.second : game
  const product = point.stock.find(row => row.id === rule.productId)!
  const batch = batchFor(game.recovery, storeId)?.items.find(item => item.productId === product.id)
  return forecast(rule, product, batch?.quantity ?? 0, point.cashBalance, game.offers,
    demandFor(game.demandTargets, storeId, product.id))
}

function NetworkComparison({ game, productId }: { game: GameSnapshot, productId: ProductId }) {
  const name = game.stock.find(row => row.id === productId)!.name
  return <details className={s.details}>
    <summary>Сравнить магазины · {name}</summary>
    <small>Прогноз по сохранённым правилам. У каждого магазина свои наблюдения, остатки, касса и резерв.</small>
    <div className={s.orders}>
      {[FIRST, SECOND].map((id, i) => {
        const demand = demandFor(game.demandTargets, id, productId)
        const rule = game.automationRules?.find(r => r.storeId === id && r.productId === productId)
        const f = rule && storeForecast(game, id, rule)
        return <section className={s.store} key={id} aria-label={'Расчёт магазина № ' + (i + 1)}>
          <div className={s.line}><b>Магазин № {i + 1}</b><span>{demand?.days ?? 0} из {WINDOW_DAYS} дней</span></div>
          <p>{demand?.days ? 'Спрос · ' + demand.observations.map(row => row.demandQuantity).join(', ') + ' шт.' :
            'Подходящих дней пока нет.'}</p>
          {rule && f ? <>
            <strong>{rule.mode === 'adaptive' ? 'Адаптивная цель' : 'Ручная цель'} · {f.targetQuantity} шт.</strong>
            <small>{rule.enabled ? 'Включено' : rule.pausedByRecovery ? 'Приостановлено при получении помощи' : 'Выключено'}</small>
            <div className={s.line}>На полке / порог <b>{f.currentQuantity} / {rule.threshold} шт.</b></div>
            <div className={s.line}>Касса <b>{money(f.cashBefore)}</b></div>
            <div className={s.line}>Резерв <b>{money(rule.cashReserve)}</b></div>
            {!!f.orderQuantity && <b>Прогноз · {f.orderQuantity} шт. за {money(f.orderCost)}</b>}
            <p><Outcome value={f} /></p>
          </> : <p>Автозакупка не настроена.</p>}
        </section>
      })}
    </div>
  </details>
}

export function AdaptationButton(props: Props) {
  const [open, show] = useState(false)
  return <>
    <button className={s.open} type="button" aria-haspopup="dialog" onClick={() => show(true)}>
      {props.productId ? 'Карточка адаптации' : 'Адаптация'}
    </button>
    {open && <Sheet wide title="Адаптация" close={() => show(false)}><Adaptation {...props} /></Sheet>}
  </>
}

function Adaptation({ game, productId, draft }: Props) {
  const business = useGame(state => state.view?.snapshot) ?? game
  const network = game.second && game.second.activationDay <= game.day
  const first = game.automationRules?.find(r => r.mode === 'adaptive' && (r.storeId === game.storeId || network))
  const [scope, setScope] = useState(first?.storeId ?? game.storeId)
  const [selected, select] = useState(first?.productId ?? game.stock[0]!.id)
  const storeId = productId ? game.storeId : scope
  const point = storeId === SECOND && game.second ? game.second : game
  const product = point.stock.find(row => row.id === (productId ?? selected))!
  const saved = game.automationRules?.find(r => r.storeId === storeId && r.productId === product.id)
  const rule = draft === undefined ? saved : draft
  const demand = demandFor(game.demandTargets, storeId, product.id)
  const days = demand?.days ?? 0
  const adaptive = rule?.mode === 'adaptive' ? rule : undefined
  const target = adaptive && adaptiveTarget(demand, adaptive)
  const previous = saved && adaptive && saved.updatedDay <= (demand?.lastCalculatedDay ?? 0) &&
    saved.mode === 'adaptive' && saved.threshold === adaptive.threshold &&
    saved.initialTarget === adaptive.initialTarget &&
    (saved.maximumTarget ?? DEFAULT_MAXIMUM) === (adaptive.maximumTarget ?? DEFAULT_MAXIMUM)
    ? demand?.previousTarget : undefined
  const preview = (settings: RuleSettings) => storeForecast(business, storeId, settings)
  const current = adaptive && preview(adaptive)
  const start = storeId === SECOND ? game.second?.activationDay : game.storeOpeningDay
  const skipped = demand && demand.lastProcessedDay > Math.max(demand.observations.at(-1)?.day ?? 0, demand.resetThroughDay ?? 0)
  return <div className={s.body} onSubmit={event => event.stopPropagation()}>
    <div className={s.tools}>
      {!productId && network ? <select aria-label="Магазин" value={storeId} onChange={e => setScope(e.target.value)}>
        <option value={FIRST}>Магазин № 1</option><option value={SECOND}>Магазин № 2</option>
      </select> : <b>Магазин № {storeId === SECOND ? 2 : 1}</b>}
      {productId ? <b>{product.name}</b> :
        <select aria-label="Товар" value={selected} onChange={e => select(e.target.value as ProductId)}>
          {point.stock.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>}
      <span>День {game.day} · {game.phase === 'evening' ? 'Вечер' : game.phase === 'morning' ? 'Утро' : 'Торговля'}</span>
    </div>
    <div key={'calculation:' + storeId + ':' + product.id} className={s.grid}>
      <section className={s.goal}>
        <div className={s.line}><b>{adaptive ? 'Адаптивная цель' : rule ? 'Фиксированная цель' : 'Сбор спроса'}</b>
          <span>{days} из {WINDOW_DAYS} дней</span></div>
        {adaptive && target ? <>
          <div className={s.target}>
            {target.reason !== 'initial' && <>{previous ?? adaptive.initialTarget} → </>}{target.currentTarget} шт.
            {target.reason !== 'initial' && <span>{units(target.currentTarget - (previous ?? adaptive.initialTarget))}</span>}
          </div>
          {demand?.lastCalculatedDay && <small>Расчёт за день {demand.lastCalculatedDay} · {previous === undefined ?
            'сравнение с начальной целью' : 'изменение за день'}</small>}
        </> : <p>{rule ? 'Ручная цель ' + rule.initialTarget + ' шт. Спрос её не меняет.' :
          draft === null ? 'Заполните условия правила для прогноза.' : 'Правило не задано. Спрос накапливается и без автозакупок.'}</p>}
        {draft && <small>Предпросмотр условий из формы. Открытие карточки не сохраняет изменения.</small>}
        {saved && !saved.enabled && <small>{saved.pausedByRecovery ? 'Правило приостановлено.' : 'Автозакупка выключена.'}</small>}
        {business.recovery && <p className={s.warning}>
          <b>{network ? 'Восстановление сети' : 'Восстановление магазина'}</b>
          {' · '}Накопленные дни сохранены. Спрос во время восстановления останется в истории и не изменит цель
          {network ? ' ни в одном магазине' : ''}, даже после окончания льготы.
        </p>}
        {skipped && <p>День {demand.lastProcessedDay} исключён из расчёта из-за восстановления.</p>}
        {demand?.resetAtDay && <small>Последний сброс · День {demand.resetAtDay}. Учитываются полные обычные дни с дня {demand.resetThroughDay! + 1}.</small>}
      </section>
      <DemandChart rows={demand?.observations ?? []} />
      {adaptive && target && current &&
        <section className={s.facts}>
          {target.reason !== 'initial' && <>
            <div className={s.line}>Средний спрос <b>{decimal(target.averageDemand)} шт. в день</b></div>
            <div className={s.line}>На два дня <b>{decimal(target.twoDayDemand)} → {target.calculatedTarget} шт.</b></div>
          </>}
          <div className={s.line}>Порог / максимум <b>{adaptive.threshold} / {adaptive.maximumTarget ?? DEFAULT_MAXIMUM} шт.</b></div>
          <p>{limitReason(target, adaptive)}</p>
          <div className={s.next}>
            <b>На полке {current.currentQuantity} шт. · {current.result === 'order' ?
              'Прогноз ' + current.orderQuantity + ' шт. за ' + money(current.orderCost) : <Outcome value={current} />}</b>
            {game.phase === 'evening' && <small>Вечером заказов нет. Новая цель применяется при следующей разрешённой проверке.</small>}
          </div>
        </section>}
      {demand && days > 0 && <Calculation demand={demand} target={target} rule={adaptive} />}
      {adaptive && current && <Comparison initial={preview({ ...adaptive, mode: 'fixed' })} current={current} rule={adaptive} />}
      {network && <NetworkComparison game={business} productId={product.id} />}
    </div>
    <AdaptationHistory key={'history:' + storeId + ':' + product.id} game={game} storeId={storeId} productId={product.id} />
    <div className={s.tools}>
      <JournalLink view="all" types={['sale', 'visit_refused']} products={[product.id]} storeId={storeId}
        start={start ?? 1}>История спроса</JournalLink>
      {saved?.lastEvaluationId && <JournalLink recordId={saved.lastEvaluationId}>Последняя проверка</JournalLink>}
    </div>
  </div>
}
