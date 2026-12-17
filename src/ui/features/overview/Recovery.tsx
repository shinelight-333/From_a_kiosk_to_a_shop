import { useState } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import type { ProductId } from '@shared/product'
import { readAmount } from '@shared/finance'
import { money, type Play } from './play'
import { Popup } from './Trading'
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
    {!batch && <strong>{product.name} · {quantity} шт. · {product.unit}</strong>}
    <div className={s.line}>
      <label>{batch ? product.name : 'Цена'} · ₽ <input aria-label={'Цена · ' + product.name} className={s.price} inputMode="decimal" value={value}
        disabled={disabled || busy} onChange={e => { edit(e.target.value); warn(0) }} /></label>
      <button aria-label={(loss ? 'Подтвердить убыток · ' : 'Сохранить · ') + product.name}
        disabled={disabled || busy || !valid || !!bound || price === current}
        onClick={() => {
          lock(true)
          command(batch ? { name: 'set_consignment_price', productId: id, price } :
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

export function RecoveryPanel({ game, command, disabled }: Props) {
  const [open, show] = useState(false)
  const [busy, lock] = useState(false)
  const target = game.isStore ? 150000 : 50000
  const charge = game.isStore ? 70000 : 25000
  const r = game.recovery
  if (!r && !game.bankrupt) return game.regularDays < 3 ?
    <p>{game.isStore ? 'Магазин' : 'Ларёк'} восстановлен. Дней по обычному тарифу до новой льготы — {3 - game.regularDays}.</p> : null
  const count = r?.items.reduce((sum, i) => sum + i.quantity, 0) ?? 0
  const own = game.stock.reduce((sum, i) => sum + i.quantity, 0)
  const wait = !!r && r.eligibleDay > game.day
  const grace = r?.grace ?? (game.regularDays === 3 ? 2 : 0)
  const action = !game.bankrupt ? 'return_consignment' : wait ? 'wait_for_morning' : 'accept_consignment'
  const title = game.bankrupt ? wait ? 'Дождаться следующего утра' : 'Товар под реализацию' : 'Вернуть остаток'
  const allowed = game.bankrupt || (count > 0 && (game.phase === 'evening' || !game.purchasedToday))
  return <section className={s.recovery}>
    <h2>{game.bankrupt ? (game.isStore ? 'Магазин остановлен' : 'Ларёк остановлен') :
      (game.isStore ? 'Восстановление магазина' : 'Восстановление ларька')}</h2>
    {game.bankrupt && <p>Полки пусты, поставок в пути нет. На воду за 20 ₽ не хватает {money(2000 - game.cashBalance)}.</p>}
    <p>Своих товаров · {own} шт. Под реализацию · {count} шт. Долг · {money(game.maintenanceDebt)}.</p>
    <p>Льготных дней · {grace}. {grace ? 'Содержание 0 ₽ вместо ' + money(charge) + '. Старый долг сохраняется.' :
      'Содержание ' + money(charge) + ' в день.'}</p>
    {r && <>
      <strong>Чистые оборотные средства · {money(game.netAssets)} из {money(target)}</strong>
      <progress value={Math.max(0, game.netAssets)} max={target} />
      <p>До цели · {money(Math.max(0, target - game.netAssets))}. {count ? 'Закройте партию. ' : 'Партия закрыта. '}
        {game.maintenanceDebt ? 'Погасите долг. ' : 'Долга нет. '}
        {!own && game.cashBalance < charge && 'Нужны свои товары или ' + money(charge) + ' на содержание.'}</p>
      {count > 0 && r.idleDays >= 2 && <p>Два дня без продаж партии. Можно снизить цены утром или вернуть остаток.</p>}
      {count > 0 && <details><summary>Остатки партии и цены</summary>
        {r.items.filter(item => item.quantity).map(item => <div key={item.productId}>
          <p>{game.stock.find(i => i.id === item.productId)?.name} · {item.quantity} шт. по {money(item.price)} ·
            поставщику {money(item.payout)} за шт.</p>
          {game.phase === 'morning' && <Price game={game} id={item.productId} batch command={command} disabled={disabled} />}
        </div>)}
      </details>}
    </>}
    {allowed && <button disabled={disabled} onClick={() => show(true)}>{title}</button>}
    {open && <Popup title={title} close={() => show(false)} busy={busy} cancel="Отмена">
      {action === 'accept_consignment' ? <>
        <p>{game.stock.length * 10} шт. · Предоплата 0 ₽. Платите только за проданное. Льготных дней · {grace}.
          Долг {money(game.maintenanceDebt)} сохранится. Цель восстановления — {money(target)}.</p>
        <p>Товар × 10 · Поставщику / розничная цена</p>
        {game.stock.map(i => <div key={i.id} className={s.line}><b>{i.name}</b>
          {money(i.basePurchasePrice)} / {money(i.initialRetailPrice)}</div>)}
      </> : wait ? <p>Наступит утро дня {game.day + 1}. Можно снова запросить помощь.
        Дополнительных продаж и расходов не будет. Льгота не изменится.</p> :
        <p>Вернуть {count} шт. без оплаты? Касса {money(game.cashBalance)}, долг {money(game.maintenanceDebt)},
          свои товары ({own} шт.) и прибыль сохранятся. Новая помощь возможна с утра дня {game.day + 1}.
          {!own && game.cashBalance < 2000 && ' До этого торговля остановится.'}</p>}
      <button disabled={disabled || busy} onClick={() => {
        lock(true)
        command({ name: action }, () => { lock(false); show(false) })
      }}>{action === 'accept_consignment' ? (game.isStore ? 'Принять 100 шт. в магазин' : 'Принять 60 шт. в ларёк') : wait ? 'Подтвердить ожидание' :
          'Подтвердить возврат'}</button>
    </Popup>}
  </section>
}
