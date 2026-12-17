import { useRef, useState, type ReactNode } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import { money, type Play } from './play'
import type { ProductId } from '@shared/product'
import { Price, remaining } from './Recovery'
import styles from './Morning.module.css'

const icons: Partial<Record<ProductId, string>> = {
  water: 'M12 2S5 12 5 15a7 7 0 0 0 14 0C19 12 12 2 12 2Z',
  bread: 'M3 9C-1 4 7 1 11 3l8 3q5 2 2 6v6l-9 4-9-4ZM3 9l9 4 9-3M12 13v9',
  cookies: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM8 7h1m6 2h1m-6 4h1m4 3h1m-9 0h1',
  juice: 'M5 6l9 3 5-2-9-3ZM5 6v12l9 3V9m0 12 5-2V7M12 5V2h4M8 11l3 4',
  milk: 'M3 3h18l-3 18H6ZM4 6h16M17 7l-2 12',
  eggs: 'M20 14c0 11-16 11-16 0C4 8 8 2 12 2s8 6 8 12Z',
}

function Goal({ stocked }: { stocked: number }) {
  return (
    <div className={styles.goal}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 22V2h10v10H3m10-7h8v10H11v-3" />
      </svg>
      <strong>Цель — первая продажа</strong>
      <span>{stocked ? 'Начните торговлю' : 'Пополните полки'}</span>
    </div>
  )
}

interface Props extends Pick<Play, 'Scene' | 'command'> {
  snapshot: GameSnapshot
  controls: ReactNode
  disabled: boolean
  demo: () => void
}

export function Morning({ snapshot, controls, Scene, command, disabled, demo }: Props) {
  const prices = useRef<HTMLDialogElement>(null)
  const { cashBalance, dailyMaintenance, day, stock } = snapshot
  const stocked = stock.filter(item => item.quantity + remaining(snapshot, item.id) > 0).length

  const [delivery, setDelivery] = useState(0)
  const [notice, setNotice] = useState('')
  const [problem, setProblem] = useState('')
  const [loss, warn] = useState(0)
  const [busy, setBusy] = useState(false)
  const [cart, setCart] = useState(snapshot.cart)
  const total = cart.reduce((sum, item) => sum + item.expectedUnitPrice * item.quantity, 0)
  const short = cart.some(row => row.quantity < snapshot.offers.find(offer =>
    offer.productId === row.productId && offer.supplierId === row.supplierId)!.minimumQuantity)
  function change(items: typeof cart) {
    setCart(items)
    warn(0)
    setNotice('')
    setProblem('')
    command({ name: 'update_purchase_cart', items })
  }
  function buy() {
    setBusy(true)
    command({ name: 'purchase_products', items: cart, confirmLoss: !!loss }, result => {
      setBusy(false)
      if (result.status !== 'accepted') {
        if (result.reason === 'loss_confirmation_required') {
          warn(Number(result.details?.loss))
          setProblem('Возможный убыток при продаже остатка · ' + money(Number(result.details?.loss)))
          return
        }
        setProblem('Заказ отклонён. Проверьте стоимость и количество.')
        return
      }
      warn(0)
      setDelivery(performance.now())
      setNotice('Поставка принята · ' + cart.reduce((sum, row) => sum + row.quantity, 0) + ' шт. за ' + money(total))
      setCart([])
      prices.current?.close()
    })
  }
  function open(index?: number) {
    setNotice('')
    setProblem('')
    prices.current?.showModal()
    if (index !== undefined) prices.current?.querySelectorAll('input')[index]?.select()
  }
  return (
    <>
      <header className={styles.top}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 7h18v15H3ZM7 7V5a5 5 0 0 1 10 0v2m-2 0v15" />
        </svg>
        <h1>Ларёк</h1>
        <span className={styles.section}>Обзор</span>
        <button className={styles.demo} onClick={demo}>Демо магазина</button>
        <span className={styles.day}>День {day} · Утро</span>
      </header>
      {controls}
      <main className={styles.screen}>
        <section className={styles.scene} aria-label="Ларёк до открытия">
          <div className={styles.caption}><span>Моя точка / 01</span>До открытия</div>
          <div className={styles.art}>
            <Scene time={0} paused speed={1} stock={stock.map(item => item.quantity + remaining(snapshot, item.id))} queue={[]}
              onVisitor={() => {}} onShelf={i => !disabled && open(i)} delivery={delivery} />
          </div>
          <Goal stocked={stocked} />
        </section>
        <section className={styles.panel} aria-label="Состояние ларька">
          <div className={styles.cash}>
            <div>Касса ларька<strong>{money(cashBalance)}</strong></div>
            <div>Содержание<strong>{money(dailyMaintenance)} / день</strong></div>
          </div>
          <div className={styles.heading}>
            <h2>На полках</h2>
            <span>{stocked} из {stock.length} видов</span>
          </div>
          <ul className={styles.stock}>
            {stock.map(item => (
              <li key={item.id}>
                <svg viewBox="0 0 24 24" aria-hidden="true" data-product={item.id}>
                  <path d={icons[item.id]} />
                </svg>
                <strong>{item.name}</strong>
                <span>{item.quantity}{remaining(snapshot, item.id) > 0 && ' + ' + remaining(snapshot, item.id)}<span className={styles.units}> шт.</span></span>
              </li>
            ))}
          </ul>
          {snapshot.recovery && <small>Свой запас + под реализацию</small>}
          <Goal stocked={stocked} />
          {delivery > 0 && notice && <small role="status">{notice}</small>}
          <button className={stocked ? styles.secondary : styles.action} disabled={disabled} onClick={() => open()}>
            Закупить товары
          </button>
          {stocked > 0 && <button className={styles.action} disabled={disabled || busy} onClick={() =>
            command({ name: 'start_trading' })}>Начать торговлю <span aria-hidden="true">→</span></button>}
        </section>
      </main>
      <dialog ref={prices} className={styles.prices} aria-labelledby="prices-title">
        <h2 id="prices-title">Закупка товаров</h2>
        <p>Склад от 1 шт. · Оптовый рынок от 30 шт. каждого вида</p>
        <table>
          <thead><tr><th>Товар</th><th>Закупка</th><th>Розница</th><th>Шт.</th></tr></thead>
          <tbody>{stock.map(item => {
            const row = cart.find(r => r.productId === item.id)
            const offers = snapshot.offers.filter(o => o.productId === item.id)
            const offer = offers.find(o => o.supplierId === row?.supplierId) ?? offers[0]!
            function edit(quantity: number, selected = offer) {
              if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > 999999) return
              const others = cart.filter(r => r.productId !== item.id)
              change(quantity ? [...others, { productId: item.id, quantity, supplierId: selected.supplierId,
                expectedUnitPrice: selected.unitPrice }] : others)
            }
            return <tr key={item.id}>
              <th scope="row">{item.name}<small>{item.unit}</small></th>
              <td><select aria-label={'Поставщик · ' + item.name} disabled={busy} value={offer.supplierId}
                onChange={e => {
                  const selected = offers[e.target.selectedIndex]!
                  edit(row?.quantity ?? selected.minimumQuantity, selected)
                }}>
                {offers.map(o => <option key={o.supplierId} value={o.supplierId}>
                  {o.supplierId === 'city_warehouse' ? 'Склад' : 'Рынок'} {money(o.unitPrice)}
                </option>)}
              </select></td>
              <td>{money(item.retailPrice)}</td>
              <td><input aria-label={item.name} placeholder="0" inputMode="numeric" disabled={busy}
                value={row?.quantity ?? ''} onChange={e => edit(Number(e.target.value))} /></td>
            </tr>
          })}</tbody>
        </table>
        <button className={styles.secondary} disabled={busy} onClick={() => change(snapshot.offers
          .filter(o => o.supplierId === 'city_warehouse').map(o => ({ productId: o.productId,
            supplierId: o.supplierId, expectedUnitPrice: o.unitPrice, quantity: 20 })))}>По 20 шт. со склада</button>
        <p>Заказ на <strong>{money(total)}</strong> · {total > cashBalance ? 'Не хватает ' +
          money(total - cashBalance) : 'Останется ' + money(cashBalance - total)}</p>
        {(short || problem) && <div role="alert">{problem || 'На рынке минимум 30 шт. каждого вида.'}</div>}
        <button disabled={busy || disabled || short || !total || total > cashBalance} onClick={buy}>
          {loss ? 'Подтвердить закупку с риском убытка' : 'Купить'}</button>
        <details><summary>Розничные цены своих товаров</summary>
          {stock.map(i => <Price key={i.id} game={snapshot} id={i.id} command={command} disabled={disabled || busy} />)}
        </details>
        <button className={styles.secondary} disabled={busy} onClick={() => prices.current?.close()}>К обзору</button>
      </dialog>
    </>
  )
}
