import { useEffect, useRef, useState } from 'react'
import { numberOf, working, SECOND, transferWindow } from '@shared/network'
import { batchFor, batchQuantity, recoveryGoals, purchaseFunding, recoveryStage } from '@shared/recovery'
import { Transfer } from './Transfer'
import type { GameSnapshot } from '@contracts/economy'
import type { ProductId } from '@shared/product'
import { readAmount, type PeriodReport } from '@shared/finance'
import { money, type Play } from './play'
import { Popup } from './Popup'
import { Icon } from './Kiosk'
import s from './Trading.module.css'

interface Props extends Pick<Play, 'command'> {
  game: GameSnapshot
  disabled: boolean
}

export function remaining(game: GameSnapshot, id: ProductId) {
  return game.recovery?.items.find(i => i.productId === id)?.quantity ?? 0
}

export function Price({ game, id, command, disabled, batch = false }: Props & { id: ProductId, batch?: boolean }) {
  const product = game.stock.find(i => i.id === id)!
  const lot = game.recovery?.items.find(i => i.productId === id)
  const current = batch ? lot!.price : product.retailPrice
  const base = product.initialRetailPrice
  const min = batch ? Math.max(lot!.payout, base * 9 / 10) : product.basePurchasePrice * 8 / 10
  const max = batch ? base * 11 / 10 : product.basePurchasePrice * 2
  const [value, edit] = useState(String(current / 100))
  const [loss, warn] = useState(0)
  const [busy, lock] = useState(false)
  const parsed = readAmount(value)
  const valid = parsed !== null
  const price = parsed ?? 0
  const quantity = batch ? lot!.quantity : product.quantity
  const total = batch ? lot!.payout * quantity : product.ownedTotalCost
  const profit = quantity * price - total
  const bound = price < min ? min : price > max ? max : null
  return <section>
    {!batch && <strong><Icon name={product.id} />{product.name} · {quantity} шт. · {product.unit}</strong>}
    <div className={s.line}>
      <label>{batch ? product.name : 'Цена'} · ₽ <input aria-label={'Цена · ' + product.name} className={s.price} inputMode="decimal" value={value}
        disabled={disabled || busy} onChange={e => { edit(e.target.value); warn(0) }} /></label>
      <button aria-label={(loss ? 'Подтвердить убыток · ' : 'Сохранить · ') + product.name}
        disabled={disabled || busy || !valid || !!bound || price === current}
        onClick={() => {
          lock(true)
          command(batch ? { name: 'set_consignment_price', storeId: game.recovery?.storeId ?? game.storeId,
            productId: id, price } :
            { name: 'set_retail_price', productId: id, price, confirmLoss: !!loss }, result => {
              lock(false)
              warn(Number(result.details?.loss ?? 0))
            })
        }}>{loss ? 'Подтвердить убыток' : 'Сохранить'}</button>
    </div>
    <small>Сейчас {money(current)} · от {money(min)} до {money(max)}</small>
    {!batch && <>
      <p>Себестоимость единицы · {quantity ? money(total / quantity) : '— (нет запаса)'}</p>
      {!!quantity && valid && !bound && <p>{profit < 0 ? 'Убыток' : 'Прибыль'} на единицу · {money(Math.abs(profit) / quantity)}
        {' · Наценка ' + (profit * 100 / total).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + '%'}
        {' · На весь остаток ' + money(profit)}</p>}
      <button disabled={busy || disabled} onClick={() => { edit(String(base / 100)); warn(0) }}>Вернуть начальную</button>
    </>}
    {value !== String(current / 100) &&
      <button disabled={busy} onClick={() => { edit(String(current / 100)); warn(0) }}>Отмена</button>}
    {!valid ? <p role="alert">Введите цену с точностью до копейки.</p> : bound && <p role="alert">
      За пределами на {money(Math.abs(price - bound))}. <button onClick={() => { edit(String(bound / 100)); warn(0) }}>
        Подставить {money(bound)}</button></p>}
    {!!loss && <p role="alert">Убыток при продаже остатка составит {money(loss)}.</p>}
  </section>
}

type RecoveryProps = Props & Pick<Play, 'report'>

function points(game: GameSnapshot) {
  return [game, ...working(game)].map((point, index) => ({
    ...point, title: game.second ? 'Магазин № ' + (index + 1) : game.isStore ? 'Магазин' : 'Ларёк',
    own: point.stock.reduce((sum, i) => sum + i.quantity, 0),
    cost: point.stock.reduce((sum, i) => sum + i.ownedTotalCost, 0),
    batch: batchFor(game.recovery, point.storeId)?.items.reduce((sum, i) => sum + i.quantity, 0) ?? 0,
  }))
}

function Recipients({ game, report, selected, select, disabled }: Pick<RecoveryProps, 'game' | 'report' | 'disabled'> &
  { selected: string, select: (id: string) => void }) {
  const [data, receive] = useState<PeriodReport>()
  useEffect(() => report(game.day, game.day, receive), [game.day, report])
  const best = points(game).sort((a, b) => a.maintenanceDebt - b.maintenanceDebt)[0]!
  return <>
    <h3>Куда доставить всю партию?</h3>
    <div className={s.recipients}>
      {points(game).map((p, index) => {
        const average = data?.stores?.[index]?.recentVisitors
        return <label key={p.storeId} data-selected={selected === p.storeId}>
          <b><input type="radio" name="recipient" checked={selected === p.storeId}
            onChange={() => select(p.storeId)} disabled={disabled} /> {p.title}</b>
          <span>Касса · {money(p.cashBalance)}</span>
          <span>Долг · {money(p.maintenanceDebt)}</span>
          <span>Свои запасы · {money(p.cost)}</span>
          <span>Тариф · 700 ₽ в день</span>
          <span>Визитов в день · {average === undefined ? 'Пока нет данных' :
            average.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}</span>
        </label>
      })}
    </div>
    {points(game).some(p => p.maintenanceDebt > best.maintenanceDebt) && <p>Рекомендуем магазин № {numberOf(best.storeId)}. У него меньше долг за содержание.</p>}
    <small>Среднее за последние три торговых дня или доступные дни работы магазина.
      Прошлый поток не гарантирует будущих визитов.</small>
    <p>Остальные магазины продолжают работать. Их можно пополнить переводом и закупкой.</p>
  </>
}

function FundingNotice({ game, command, disabled }: Props) {
  if (!game.second || transferWindow(game)) return null
  const stores = points(game)
  const minimum = Math.min(...game.offers.map(o => o.unitPrice * o.minimumQuantity))
  const { transfer } = purchaseFunding(game, minimum)
  const empty = stores.find(p => !p.batch && !p.own && p.cashBalance < minimum)
  if (!empty) return null
  if (stores.length > 2) {
    // Собираем недостающую сумму по одному разрешённому переводу за раз.
    const pool = stores.filter(p => !p.maintenanceDebt && p.cashBalance).sort((a, b) => b.cashBalance - a.cashBalance)
    const split = stores.every(p => !p.batch && !p.own && p.cashBalance < minimum)
    const receiver = split ? stores.filter(p => p.maintenanceDebt).sort((a, b) => b.cashBalance - a.cashBalance)[0] ??
      pool[0] : empty
    const donor = pool.find(p => p !== receiver)
    if (!receiver || !donor) return null
    const due = minimum - receiver.cashBalance
    const part = Math.min(due, donor.cashBalance)
    return <section className={s.recovery}>
      <strong>{receiver.title} · на воду не хватает {money(due)}</strong>
      <p>Из № {numberOf(donor.storeId)} в № {numberOf(receiver.storeId)} · {money(part)}.
        {part < due && ' После перевода останется собрать ' + money(due - part) + '.'}</p>
      <Transfer game={game} disabled={disabled} command={command} initial={stores.indexOf(donor)}
        destination={stores.indexOf(receiver)} suggestedAmount={part} />
    </section>
  }
  const sender = stores.find(p => p.storeId !== empty.storeId)!
  const split = transfer && stores.every(p => !p.batch && !p.own)
  const reverse = split ? transfer.reverse : sender.storeId === SECOND
  const amount = split ? transfer.amount : minimum - empty.cashBalance
  if (!split && (sender.maintenanceDebt || sender.cashBalance < amount)) return null
  return <section className={s.recovery}>
    <strong>{split ? 'Можно собрать ' + money(minimum) + ' на воду' : empty.title + ' · полки пусты'}</strong>
    <p>Переведите {money(amount)} из № {reverse ? 2 : 1} в № {reverse ? 1 : 2},
      чтобы купить воду на городском складе. Деньги переместятся после подтверждения.</p>
    <Transfer game={game} disabled={disabled} command={command} reverse={reverse} suggestedAmount={amount} />
  </section>
}

export function RecoveryPanel({ game, command, disabled, report }: RecoveryProps) {
  const [open, show] = useState(false)
  const [busy, lock] = useState(false)
  const sending = useRef(false)
  const [selected, select] = useState<string>(game.storeId)
  const stage = recoveryStage(game.isStore, !!game.second)
  const { target, charge } = recoveryGoals(stage, points(game).length)
  const r = game.recovery
  const notice = <FundingNotice game={game} command={command} disabled={disabled} />
  if (!r && !game.bankrupt) return <>
    {game.regularDays < 3 && <section className={s.recovery}>
      <strong>{game.second ? 'Сеть восстановлена' : game.isStore ? 'Магазин восстановлен' : 'Ларёк восстановлен'}</strong>
      <p>Действуют обычные цены. Содержание · {money(charge)} в день.
        Самостоятельных дней · {game.regularDays} из 3. До этого новая помощь доступна без льготы.</p>
      {game.isStore && !game.regularDays && <p>Спрос за дни восстановления остался в истории.
        Проверьте приостановленные правила перед включением.</p>}
    </section>}
    {notice}
  </>
  const stores = points(game)
  const count = stores.reduce((sum, p) => sum + p.batch, 0)
  const own = stores.reduce((sum, p) => sum + p.own, 0)
  const cash = stores.reduce((sum, p) => sum + p.cashBalance, 0)
  const debt = stores.reduce((sum, p) => sum + p.maintenanceDebt, 0)
  const minimum = Math.min(...game.offers.map(o => o.unitPrice * o.minimumQuantity))
  const available = purchaseFunding(game, minimum).available
  const wait = !!r && r.eligibleDay > game.day
  const grace = r?.grace ?? (game.regularDays === 3 ? 2 : 0)
  const title = game.bankrupt ? wait ? 'Дождаться следующего утра' : 'Товар под реализацию' : 'Вернуть остаток'
  const allowed = game.bankrupt || (count > 0 && (game.phase === 'evening' || stores.every(p => !p.purchasedToday)))
  const offer = game.stock.map(i => ({ ...i, amount: batchQuantity(i.id, stage, stores.length) }))
  const units = offer.reduce((n, i) => n + i.amount, 0)
  const gross = offer.reduce((n, i) => n + i.amount * i.initialRetailPrice, 0)
  const payout = offer.reduce((n, i) => n + i.amount * i.basePurchasePrice, 0)
  const destination = game.second ? 'магазин № ' + (numberOf(selected)) : game.isStore ? 'магазин' : 'ларёк'
  const action = allowed && <button className={s.aid} disabled={disabled || busy} onClick={() => {
    select(stores.slice().sort((a, b) => a.maintenanceDebt - b.maintenanceDebt)[0]!.storeId)
    show(true)
  }}>{title}</button>
  const waiting = wait && <p>Повторная помощь доступна с утра дня {r.eligibleDay} при банкротстве. Срок льготы не продлевается.</p>
  function confirm() {
    if (sending.current || disabled || !allowed) return
    sending.current = true
    lock(true)
    command(!game.bankrupt ? { name: 'return_consignment' } : wait ? { name: 'wait_for_morning' } :
      { name: 'accept_consignment', storeId: selected }, () => {
      sending.current = false
      lock(false)
      show(false)
    })
  }
  return <>
    <section className={s.recovery}>
      <h2>{game.bankrupt ? (game.second ? 'Сеть остановлена' : game.isStore ? 'Магазин остановлен' : 'Ларёк остановлен') :
        (game.second ? 'Восстановление сети' : game.isStore ? 'Восстановление магазина' : 'Восстановление ларька')}</h2>
      {game.bankrupt && <>
        <strong>На воду за {money(minimum)} не хватает {money(minimum - available)}.</strong>
        <p>Полки пусты, поставок в пути нет. Время остановлено, новых расходов нет.</p>
        <div className={s.help}>
          {wait ? waiting : <>
            <strong>{units} шт. · Предоплата 0 ₽</strong>
            <span>Платите только за проданное.</span>
          </>}
          {action}
        </div>
        {game.second && <p>В одной кассе можно собрать {money(available)}.
          Магазин с долгом не может отправлять переводы.</p>}
      </>}
      {stores.map(p => <div key={p.storeId} className={s.balances}>
        <b>{p.title} · касса {money(p.cashBalance)}</b>
        <span>Долг · {money(p.maintenanceDebt)}</span>
        <span>Своих товаров · {p.own} шт. на {money(p.cost)}</span>
        <span>Под реализацию · {p.batch} шт.</span>
      </div>)}
      <p>Льготных дней · {grace}. {grace ? 'Содержание 0 ₽ вместо ' + money(charge) + '. Старый долг сохраняется.' :
        'Содержание ' + money(charge) + ' в день.'}</p>
      {!game.bankrupt && waiting}
      {r && <>
        <strong>Чистые оборотные средства · {money(game.netAssets)} из {money(target)}</strong>
        <progress value={Math.max(0, game.netAssets)} max={target} aria-label="Цель восстановления" />
        <small>Кассы + стоимость своего товара − долг. Личные деньги и партия в расчёт не входят.</small>
        <p>До цели · {money(Math.max(0, target - game.netAssets))}. {count ? 'Закройте партию. ' : 'Партия закрыта. '}
          Выплаты за проданное проведены. {debt ? 'Остался долг ' + money(debt) + '. ' : 'Долга нет. '}
          {!own && cash < charge ? 'Нужны свои товары или ' + money(charge) + ' на содержание.' :
            'Есть свои товары или деньги на содержание.'}</p>
        {count > 0 && r.idleDays >= 2 && <p>Два дня без продаж партии. Можно снизить цены утром, вернуть остаток или оставить всё как есть.</p>}
        {count > 0 && <details><summary>Остатки партии и цены{game.second && ' · магазин № ' + (numberOf(r.storeId ?? game.storeId))}</summary>
          {r.items.filter(item => item.quantity).map(item => <div key={item.productId}>
            <p>{game.stock.find(i => i.id === item.productId)?.name} · {item.quantity} шт. по {money(item.price)} ·
              поставщику {money(item.payout)} за шт.</p>
            {game.phase === 'morning' && <Price game={game} id={item.productId} batch command={command} disabled={disabled} />}
          </div>)}
        </details>}
        {count > 0 && !allowed && <small>После закупки вернуть остаток можно вечером.</small>}
      </>}
      {!game.bankrupt && action}
      {open && <Popup title={title} close={() => show(false)} busy={busy} cancel="Отмена">
        {game.bankrupt && !wait ? <>
          <strong>{units} шт. · Предоплата 0 ₽</strong>
          {game.isStore && <p>Цели закупок сохранятся. Ожидание у касс учитывается и во время восстановления.</p>}
          {game.automationRules?.some(rule => rule.enabled) && <section>
            <p>До приёмки приостановим включённые автозакупки, чтобы поставка не вызвала расходов.
              Утром можно включить нужные правила по отдельности.</p>
            {stores.map(point => <p key={point.storeId}>{point.title} · Включено правил — {game.automationRules?.filter(rule =>
              rule.storeId === point.storeId && rule.enabled).length}</p>)}
          </section>}
          <p>Платите только за проданное. Льготных дней · {grace}. Долг {money(debt)} сохранится.
            Цель восстановления — {money(target)}.</p>
          {game.second && <Recipients game={game} report={report} selected={selected} select={select} disabled={busy} />}
          <details className={s.offer}><summary>Состав партии · {units} шт.</summary>
            <p>Товар × количество · Поставщику / розничная цена за единицу</p>
            {offer.map(i => <div key={i.id} className={s.line}><b>{i.name} × {i.amount}</b>
              <span>{money(i.basePurchasePrice)} / {money(i.initialRetailPrice)}</span></div>)}
          </details>
          <p>При полной продаже по начальным ценам выручка составит {money(gross)}, поставщику уйдёт {money(payout)}.
            Валовая прибыль до расходов · {money(gross - payout)}.</p>
          <small>Прогресс, история операций, личные деньги и достижения сохранятся.</small>
        </> : wait ? <p>Наступит утро дня {game.day + 1}. Можно снова запросить помощь.
          Дополнительных продаж и расходов не будет. Льгота не изменится.</p> :
          <p>Вернуть {count} шт. без оплаты{game.second && ' из магазина № ' + (numberOf(r?.storeId ?? game.storeId))}?
            Деньги в кассах {money(cash)}, долг {money(debt)}, свои товары ({own} шт.) и прибыль сохранятся.
            Новая помощь возможна с утра дня {game.day + 1}.
            {!own && available < minimum ? ' До этого торговля остановится.' : ' Можно продолжить обычную торговлю.'}</p>}
        <button className={s.aid} disabled={disabled || busy} onClick={confirm}>
          {game.bankrupt ? wait ? 'Подтвердить ожидание' : 'Принять ' + units + ' шт. в ' + destination : 'Подтвердить возврат'}
        </button>
      </Popup>}
    </section>
    {!game.bankrupt && notice}
  </>
}
