import { labelOf } from '@shared/network'
import { useRef, useState } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import type { CartItem, SupplierId } from '@shared/economy'
import { departments, names, labels, level } from '@shared/hall'
import type { ProductId } from '@shared/product'
import { lossCovered, roundedUnitCost } from '@shared/replenishment'
import { money, type Play } from './play'
import { JournalLink } from '../journal/Journal'
import { Price, remaining } from './Recovery'
import { Icon } from './Kiosk'
import s from './Catalog.module.css'

type Item = GameSnapshot['stock'][number]
type Draft = { value: string, supplier?: SupplierId }
type Drafts = Partial<Record<ProductId, Draft>>
const suppliers = { city_warehouse: 'Городской склад', wholesale_market: 'Оптовый рынок' }
const ids = Object.keys(suppliers) as SupplierId[]
const clean = (s: string) => s.trim().toLowerCase().replaceAll('ё', 'е')
const initial = { search: '', category: '', availability: '', orderOnly: false, sort: '', descending: false }

export function Catalog({ game, disabled, command, close, delivered, focus, pricing, onPricing }: Pick<Play, 'command'> & {
  game: GameSnapshot, disabled: boolean, close: () => void, focus: number, pricing: boolean,
  onPricing?: (value: boolean) => void
  delivered: (items: CartItem[]) => void
}) {
  const [prices, setPrices] = useState(pricing)
  const [checking, review] = useState(false)
  const [filters, setFilters] = useState({ ...initial, search: game.stock[focus]?.name ?? '' })
  const [restore, remember] = useState<typeof initial>()
  const [drafts, setDrafts] = useState<Drafts>(() => Object.fromEntries(game.cart.map(i =>
    [i.productId, { value: String(i.quantity), supplier: i.supplierId }])))
  const [busy, lock] = useState(false)
  const [problem, setProblem] = useState('')
  const [risk, confirmRisk] = useState('')
  const sending = useRef(false)
  const { stock, offers, cashBalance } = game
  const writable = game.phase === 'morning' && !disabled && !busy
  const units = (item: Item) => item.quantity + remaining(game, item.id)
  const offer = (item: Item, id: SupplierId) => offers.find(o => o.productId === item.id && o.supplierId === id)!
  function order(state: Drafts) {
    const cart: CartItem[] = []
    const errors: Partial<Record<ProductId, string>> = {}
    for (const item of stock) {
      const row = state[item.id]
      if (!row) continue
      const quantity = Number(row.value)
      if (!/^\d+$/.test(row.value) || !Number.isSafeInteger(quantity * item.basePurchasePrice)) {
        errors[item.id] = 'Введите целое количество от 0'
      } else if (quantity > 0) {
        if (!row.supplier) { errors[item.id] = 'Выберите поставщика'; continue }
        const selected = offer(item, row.supplier)
        if (quantity < selected.minimumQuantity) errors[item.id] = 'Минимум ' + selected.minimumQuantity + ' шт.'
        cart.push({ productId: item.id, supplierId: row.supplier, quantity, expectedUnitPrice: selected.unitPrice })
      }
    }
    return { cart, errors }
  }
  const { cart, errors } = order(drafts)
  const invalid = stock.find(i => errors[i.id])
  const amount = (i: CartItem) => i.quantity * i.expectedUnitPrice
  const total = cart.reduce((sum, i) => sum + amount(i), 0)
  const count = cart.reduce((sum, i) => sum + i.quantity, 0)
  const savings = cart.reduce((sum, i) => sum + stock.find(p => p.id === i.productId)!.basePurchasePrice *
    i.quantity - amount(i), 0)
  const risks = cart.flatMap(i => {
    const item = stock.find(p => p.id === i.productId)!
    const quantity = item.quantity + i.quantity
    const cost = item.ownedTotalCost + amount(i)
    const loss = cost - quantity * item.retailPrice
    if (lossCovered(loss, quantity, item.confirmedLossBounds)) return []
    return [{ name: item.name, old: item.quantity, added: i.quantity, quantity, cost, price: item.retailPrice, loss }]
  })
  const signature = JSON.stringify([game.day, cashBalance, cart, risks])
  function change(state: Drafts) {
    setDrafts(state)
    setProblem('')
    confirmRisk('')
    command({ name: 'update_purchase_cart', items: order(state).cart })
  }
  function pay() {
    if (!writable || sending.current || invalid || !total || total > cashBalance) return
    if (risks.length && signature !== risk) {
      confirmRisk(signature)
      return
    }
    sending.current = true
    lock(true)
    command({ name: 'purchase_products', items: cart, confirmLoss: risk === signature }, result => {
      sending.current = false
      lock(false)
      confirmRisk('')
      if (result.status === 'accepted') delivered(cart)
      else setProblem('Заказ не проведён. Проверьте цены, остатки и сумму в кассе.')
    })
  }
  const patch = (change: Partial<typeof filters>) => setFilters({ ...filters, ...change })
  const sortValue = (i: Item) => filters.sort === 'units' ? units(i) : filters.sort === 'retail' ?
    i.retailPrice : filters.sort ? offer(i, filters.sort as SupplierId).unitPrice : 0
  const groups = departments.filter(d => d.ids.some(id => stock.some(i => i.id === id)))
  const visible = stock.filter(i => {
    const n = units(i)
    return clean(i.name).includes(clean(filters.search)) &&
      (!filters.category || groups.some(d => d.title === filters.category && d.ids.some(id => id === i.id))) &&
      (!filters.orderOnly || Number(drafts[i.id]?.value) > 0 || errors[i.id]) &&
      (!filters.availability || (filters.availability === 'empty' ? !n :
        filters.availability === 'low' ? level(n) === 1 : n > 0))
  }).sort((a, b) => (sortValue(a) - sortValue(b)) * (filters.descending ? -1 : 1))

  function locate(item: Item) {
    remember(filters)
    setFilters({ ...initial, search: item.name })
    review(false)
    requestAnimationFrame(() => document.getElementById('qty-' + item.id)?.focus())
  }
  const blocked = !writable || !!invalid || !cart.length || total > cashBalance
  return <main className={s.root}>
    <header><button onClick={close} disabled={busy}>← Обзор</button>
      <strong><Icon name="kiosk" />{game.second ? labelOf(game.storeId) : game.isStore ? 'Магазин' : 'Ларёк'} · День {game.day}{game.second && ' · ' + money(cashBalance)}</strong>
      <button disabled={busy} onClick={() => { setPrices(!prices); onPricing?.(!prices); review(false); confirmRisk('') }}>
        {prices ? 'Закупка' : 'Цены'}</button>
    </header>
    <div className={s.layout} data-check={checking} data-prices={prices}>
      <section className={s.list}>
        {!prices && game.discountFrom && game.discountFrom <= game.day &&
          <small>Ур. 6 · Скидка 3% уже в ценах обоих поставщиков. На рынке — после оптовой скидки.</small>}
        <div className={s.tools}>
          <h1><Icon name={prices ? "price" : "buy"} />{prices ? 'Розничные цены' : 'Закупка товаров'}</h1>
          <input type="search" aria-label="Найти товар" placeholder="Найти товар" value={filters.search}
            onChange={e => patch({ search: e.target.value })} />
          <button onClick={() => setFilters(initial)}>Сбросить</button>
        </div>
        <div className={s.tools}>
          <button aria-pressed={!filters.orderOnly} onClick={() => setFilters(initial)}>Все товары</button>
          {!prices && <>
            <button aria-pressed={filters.orderOnly} onClick={() => setFilters({ ...initial, orderOnly: true })}>Корзина · {cart.length}</button>
            <JournalLink view="purchases" storeId={game.storeId}>История</JournalLink>
          </>}
          <select aria-label="Категория" value={filters.category} onChange={e => patch({ category: e.target.value })}>
            <option value="">Все категории</option>{groups.map(d => <option key={d.title}>{d.title}</option>)}
          </select>
          <select aria-label="Наличие" value={filters.availability} onChange={e => patch({ availability: e.target.value })}>
            <option value="">Все остатки</option><option value="available">В наличии</option>
            <option value="empty">Нет товара</option><option value="low">Мало</option>
          </select>
          <select aria-label="Сортировка" value={filters.sort} onChange={e => patch({ sort: e.target.value })}>
            <option value="">Сортировка</option><option value="units">Количество</option>
            <option value="retail">Розница</option><option value="city_warehouse">Цена склада</option>
            <option value="wholesale_market">Цена рынка</option>
          </select>
          {filters.sort && <button aria-label="Направление сортировки" onClick={() => patch({ descending: !filters.descending })}>
            {filters.descending ? '↓' : '↑'}</button>}
        </div>
        {restore && <button onClick={() => { setFilters(restore); remember(undefined) }}>Вернуть фильтры</button>}
        {!visible.length && <p>Нет подходящих товаров. Измените условия или сбросьте фильтры.</p>}
        {prices ? visible.map(i => <article key={i.id} className={s.editor}>
          <Price game={game} id={i.id} disabled={!writable} command={command} />
          {remaining(game, i.id) > 0 && <details>
            <summary>Под реализацию · {remaining(game, i.id)} шт.</summary>
            <Price game={game} batch id={i.id} disabled={!writable} command={command} />
          </details>}
        </article>) : <>
          <div className={s.columns}><b>Товар</b><b>Городской склад</b><b>Оптовый рынок</b><b>Количество</b><b>Сумма</b></div>
          {visible.map(item => {
            const id = item.id
            const row = drafts[id]
            const n = Number(row?.value || 0)
            const selected = cart.find(i => i.productId === id)
            function edit(value: string, supplier = row?.supplier) {
              change({ ...drafts, [id]: { value, ...(supplier ? { supplier } : {}) } })
            }
            return <article className={s.product} key={id}>
              <div><strong><Icon name={id} />{item.name}</strong><small>{labels[level(units(item))]} · {units(item)} шт.</small>
                <small>Розница {money(item.retailPrice)}</small></div>
              {ids.map(key => {
                const o = offer(item, key)
                return <button key={key} aria-pressed={key === row?.supplier} disabled={!writable}
                  aria-label={suppliers[key] + ' · ' + item.name}
                  onClick={() => edit(n > 0 ? row!.value : String(o.minimumQuantity), key)}>
                  <small>{key === 'city_warehouse' ? 'Склад' : 'Рынок'}
                    {o.discountBps > 0 && ' −' + (o.discountBps / 100).toLocaleString('ru-RU') + '%'}</small>
                  {key === row?.supplier && '✓ '}{money(o.unitPrice)}
                  {key === 'wholesale_market' && row?.supplier === key && <small>от {o.minimumQuantity} шт.</small>}
                </button>
              })}
              <div className={s.qty}>
                <button aria-label={'Уменьшить · ' + item.name} disabled={!writable || !n}
                  onClick={() => edit(String(Math.max(0, n - 1)))}>−</button>
                <input aria-label={item.name} id={'qty-' + id} autoFocus={focus === stock.indexOf(item)}
                  onFocus={e => e.target.select()} placeholder="0" inputMode="numeric" disabled={busy} maxLength={9}
                  value={row?.value ?? ''} onChange={e => edit(e.target.value)} />
                <button aria-label={'Добавить · ' + item.name} disabled={!writable}
                  onClick={() => edit(String((n || 0) + 1))}>+</button>
              </div>
              <b>{selected ? money(amount(selected)) : '—'}</b>
              {errors[id] && <small role="alert">{errors[id]}</small>}
            </article>
          })}
          <p>Укажите 0, чтобы убрать товар.</p>
          <button disabled={!writable} onClick={() => change(Object.fromEntries(stock.map(i =>
            [i.id, { value: '20', supplier: 'city_warehouse' }]))) }>По 20 шт. со склада</button>
        </>}
      </section>
      {!prices && <aside>
        <h2><Icon name="box" />Ваш заказ</h2>
        <p>В кассе <b>{money(cashBalance)}</b></p>
        {ids.map(key => {
          const lines = cart.filter(i => i.supplierId === key)
          return !!lines.length && <section key={key}>
            <p><b>{suppliers[key]}</b><b>{money(lines.reduce((sum, i) => sum + amount(i), 0))}</b></p>
            {key === 'wholesale_market' && <small>Минимум по каждой позиции · {offer(stock.find(item => item.id === lines[0]!.productId)!, key).minimumQuantity} шт.</small>}
            {lines.map(i => <p key={i.productId}>{names[i.productId]} <span>{i.quantity} × {money(i.expectedUnitPrice)}</span></p>)}
          </section>
        })}
        <p>Доставка <b>Бесплатно</b></p><p>Экономия <b>{money(savings)}</b></p>
        <p className={s.total}>За {count} шт. <b>{money(total)}</b></p>
        {total > cashBalance ? <p role="alert">Не хватает {money(total - cashBalance)}</p> :
          <p>Останется в кассе <b>{money(cashBalance - total)}</b></p>}
        {invalid && <button className={s.fix} onClick={() => locate(invalid)}>{invalid.name} · {errors[invalid.id]} →</button>}
        {problem && <p role="alert">{problem}</p>}
        {risks.map(i => <section key={i.name} role="alert">
          <b>{i.name} · риск убытка {money(i.loss)}</b>
          <p>{i.old} + {i.added} = {i.quantity} шт. за {money(i.cost)}</p>
          <p>Себестоимость {money(roundedUnitCost(i.cost, i.quantity))}, розница {money(i.price)}. Убыток {money(roundedUnitCost(i.loss, i.quantity))} на шт.</p>
        </section>)}
        <button className={s.primary} disabled={blocked} onClick={pay}>
          {risk === signature ? 'Подтвердить риск и купить' : 'Купить за ' + money(total)}</button>
        <button disabled={busy} onClick={() => { review(false); confirmRisk(''); window.scrollTo(0, 0) }}>Изменить заказ</button>
      </aside>}
      {!prices && <footer><button className={s.primary} disabled={busy}
        onClick={() => { review(true); window.scrollTo(0, 0) }}>Проверить заказ · {money(total)}</button></footer>}
    </div>
  </main>
}
