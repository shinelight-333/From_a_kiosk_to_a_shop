import { useEffect, useState, type ReactNode } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import { money, type Play } from './play'
import type { ProductId } from '@shared/product'
import type { CartItem } from '@shared/economy'
import { Catalog } from './Catalog'
import { remaining } from './Recovery'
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
  const [catalog, show] = useState<{ index: number, pricing: boolean }>()
  const [suppliers, deliver] = useState<CartItem['supplierId'][]>([])
  const { cashBalance, dailyMaintenance, day, stock } = snapshot
  const stocked = stock.filter(item => item.quantity + remaining(snapshot, item.id) > 0).length

  const [delivery, setDelivery] = useState(0)
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (!delivery) return
    const id = setTimeout(() => setDelivery(0), suppliers.length * 4200)
    return () => clearTimeout(id)
  }, [delivery, suppliers])
  function delivered(items: CartItem[]) {
    const groups = [...new Set(items.map(i => i.supplierId))]
    deliver(groups)
    setDelivery(performance.now())
    setNotice('Поставка принята · ' + groups.map(key => {
      const rows = items.filter(i => i.supplierId === key)
      return (key === 'city_warehouse' ? 'Склад ' : 'Рынок ') +
        rows.reduce((n, i) => n + i.quantity, 0) + ' шт. за ' +
        money(rows.reduce((n, i) => n + i.expectedUnitPrice * i.quantity, 0))
    }).join(' · '))
    show(undefined)
  }
  function open(index = -1, pricing = false) {
    setNotice('')
    setDelivery(0)
    show({ index, pricing })
  }
  if (catalog) return <Catalog game={snapshot} focus={catalog.index} pricing={catalog.pricing}
    close={() => show(undefined)} delivered={delivered} command={command} disabled={disabled} />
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
              onVisitor={() => {}} onShelf={i => !disabled && open(i)} delivery={delivery} suppliers={suppliers} />
          </div>
          <Goal stocked={stocked} />
          {!!delivery && <button className={styles.skip} onClick={() => setDelivery(0)}>Пропустить показ</button>}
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
          {notice && <small role="status">{notice}</small>}
          <div className={styles.buttons}>
            <button className={stocked ? styles.secondary : styles.action} disabled={disabled} onClick={() => open()}>
              Закупить товары
            </button>
            <button className={styles.secondary} disabled={disabled} onClick={() => open(-1, true)}>Цены</button>
          </div>
          {stocked > 0 && <button className={styles.action} disabled={disabled} onClick={() =>
            command({ name: 'start_trading' })}>Начать торговлю <span aria-hidden="true">→</span></button>}
        </section>
      </main>
    </>
  )
}
