import { useRef, type ReactNode } from 'react'
import type { MorningSnapshot } from '@contracts/worker-messages'
import type { ProductId } from '@shared/product'
import styles from './Morning.module.css'

const currency = new Intl.NumberFormat('ru-RU', {
  style: 'currency', currency: 'RUB', minimumFractionDigits: 0, maximumFractionDigits: 2,
})

const icons: Partial<Record<ProductId, string>> = {
  water: 'M12 2S5 12 5 15a7 7 0 0 0 14 0C19 12 12 2 12 2Z',
  bread: 'M3 9C-1 4 7 1 11 3l8 3q5 2 2 6v6l-9 4-9-4ZM3 9l9 4 9-3M12 13v9',
  cookies: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM8 7h1m6 2h1m-6 4h1m4 3h1m-9 0h1',
  juice: 'M5 6l9 3 5-2-9-3ZM5 6v12l9 3V9m0 12 5-2V7M12 5V2h4M8 11l3 4',
  milk: 'M3 3h18l-3 18H6ZM4 6h16M17 7l-2 12',
  eggs: 'M20 14c0 11-16 11-16 0C4 8 8 2 12 2s8 6 8 12Z',
}

function Goal() {
  return (
    <div className={styles.goal}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 22V2h10v10H3m10-7h8v10H11v-3" />
      </svg>
      <strong>Цель — первая продажа</strong>
      <span>Изучите цены на товары</span>
    </div>
  )
}

export function Morning({ snapshot, controls }: { snapshot: MorningSnapshot, controls: ReactNode }) {
  const prices = useRef<HTMLDialogElement>(null)
  const { cashBalance, dailyMaintenance, day, stock } = snapshot
  const stocked = stock.filter(item => item.quantity > 0).length

  return (
    <>
      <header className={styles.top}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 7h18v15H3ZM7 7V5a5 5 0 0 1 10 0v2m-2 0v15" />
        </svg>
        <h1>Ларёк</h1>
        <span className={styles.section}>Обзор</span>
        <span className={styles.day}>День {day} · Утро</span>
      </header>
      {controls}
      <main className={styles.screen}>
        <section className={styles.scene} aria-label="Ларёк до открытия">
          <div className={styles.caption}><span>Моя точка / 01</span>До открытия</div>
          <div className={styles.art} />
          <Goal />
        </section>
        <section className={styles.panel} aria-label="Состояние ларька">
          <div className={styles.cash}>
            <div>Касса ларька<strong>{currency.format(cashBalance / 100)}</strong></div>
            <div>Содержание<strong>{currency.format(dailyMaintenance / 100)} / день</strong></div>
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
                <span>{item.quantity}<span className={styles.units}> шт.</span></span>
              </li>
            ))}
          </ul>
          <Goal />
          <button className={styles.action} onClick={() => prices.current?.showModal()}>
            Закупить товары <span aria-hidden="true">→</span>
          </button>
        </section>
      </main>
      <dialog ref={prices} className={styles.prices} aria-labelledby="prices-title">
        <h2 id="prices-title">Городской склад</h2>
        <p>В этой версии можно сравнить закупочные и розничные цены. Оформление заказа пока недоступно.</p>
        <table>
          <thead>
            <tr><th>Товар</th><th>Закупка</th><th>Розница</th></tr>
          </thead>
          <tbody>
            {stock.map(item => (
              <tr key={item.id}>
                <th scope="row">{item.name}<small>{item.unit}</small></th>
                <td>{currency.format(item.basePurchasePrice / 100)}</td>
                <td>{currency.format(item.retailPrice / 100)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <form method="dialog"><button>Вернуться к обзору</button></form>
      </dialog>
    </>
  )
}
