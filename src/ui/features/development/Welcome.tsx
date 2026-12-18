import { useRef, useState } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import { labelOf, working, starterOrder } from '@shared/network'
import { names } from '@shared/hall'
import { Popup } from '../overview/Trading'
import { money, type Play } from '../overview/play'
import s from './Development.module.css'

const recommendation = [['yogurt', 10], ['chocolate', 10], ['tea', 8], ['cheese', 6]] as const

export function Welcome({ game, command, disabled, close, catalog, rules }: Pick<Play, 'command'> & {
  game: GameSnapshot, disabled: boolean, close: () => void, catalog: () => void, rules: () => void
}) {
  const [pending, lock] = useState(false)
  const [failed, notify] = useState(false)
  const sending = useRef(false)
  const second = working(game).find(p => p.storeId === game.storeId)
  const copied = game.automationRules?.filter(rule => rule.storeId === game.storeId && rule.copiedFrom) ?? []
  const items = (second ? starterOrder : recommendation).map(([productId, quantity]) => {
    const offer = game.offers.find(o => o.productId === productId && o.supplierId === 'city_warehouse')!
    return { productId, quantity, supplierId: offer.supplierId, expectedUnitPrice: offer.unitPrice }
  })
  const total = items.reduce((sum, i) => sum + i.quantity * i.expectedUnitPrice, 0)
  function add() {
    if (sending.current || disabled || game.cart.length) return
    sending.current = true
    lock(true)
    command({ name: 'update_purchase_cart', items }, result => {
      sending.current = false
      lock(false)
      if (result.status === 'accepted') catalog()
      else notify(true)
    })
  }
  return <Popup title={second ? labelOf(game.storeId) + ' открыт' : 'Магазин открыт'} close={close} busy={pending} cancel="Осмотреть зал">
    {second ? <p>В кассе {money(game.cashBalance)}. Все десять полок пусты. Цены {second.copyPrices ?
      'скопированы' : 'начальные'}. Содержание сети — {money(game.dailyMaintenance * (working(game).length + 1))} в день.</p> : <>
    <p>Пять отделов и два кассовых места. Запасы и цены ларька сохранились. Содержание — 700&nbsp;₽ в день.</p>
    <h3>Четыре новые полки пока пусты</h3></>}
    {second && copied.length > 0 && <p>Скопировано правил · {copied.length}. Включено · {copied.filter(r => r.enabled).length}.
      Проверьте цели и резерв перед включением.</p>}
    <p>Рекомендуемая закупка на городском складе</p>
    {items.map(i => <div className={s.row} key={i.productId}>{names[i.productId]} × {i.quantity}
      <b>{money(i.quantity * i.expectedUnitPrice)}</b></div>)}
    <div className={s.row}>Всего {items.reduce((n, i) => n + i.quantity, 0)} шт.<b>{money(total)}</b></div>
    <div className={s.row}>После покупки<b>{money(game.cashBalance - total)}</b></div>
    <small>Корзину можно изменить. Деньги спишутся только при покупке.</small>
    {failed && <p role="alert">Не удалось добавить товары. Откройте каталог и проверьте корзину.</p>}
    <button disabled={pending || disabled || !!game.cart.length} onClick={add}>Добавить в корзину</button>
    <button disabled={pending} onClick={catalog}>Выбрать самостоятельно</button>
    <button disabled={pending || disabled} onClick={rules}>Настроить автозакупки</button>
  </Popup>
}
