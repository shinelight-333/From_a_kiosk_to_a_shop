import { WaitingButton } from './Waiting'
import { useLayoutEffect, useState, type ReactNode } from 'react'
import { skipDelivery, useGame } from '../../store/morning'
import { Notices } from '../automation/Notices'
import type { GameSnapshot } from '@contracts/economy'
import { money, type Play } from './play'
import type { ProductId } from '@shared/product'
import type { CartItem } from '@shared/economy'
import { departments } from '@shared/hall'
import { working } from '@shared/network'
import { Store } from './Store'
import s from './Store.module.css'
import { Welcome } from '../development/Welcome'
import { Rules } from '../automation/Rules'
import { Catalog } from './Catalog'
import { Departments } from './Departments'
import { Popup } from './Trading'
import { remaining } from './Recovery'
import { Icon, KioskBar, StreetScene } from './Kiosk'
import k from './Kiosk.module.css'
import styles from './Morning.module.css'

interface Props extends Pick<Play, 'Scene' | 'command'> {
  snapshot: GameSnapshot
  controls: ReactNode
  simulation: ReactNode
  disabled: boolean
  demo: () => void
  kiosk?: { finance: ReactNode, alerts: ReactNode, goal: ReactNode }
  network?: {
    business: GameSnapshot
    section: 'hall' | 'buy' | 'prices'
    change: (section: 'hall' | 'buy' | 'prices') => void
    initialItem: number
    navigation: ReactNode
    tools: ReactNode
    finance: ReactNode
    neighbor: ReactNode
    greeted: boolean
    dismiss: () => void
  }
}

export function Morning({ snapshot, controls, simulation, Scene, command, disabled, demo, network, kiosk }: Props) {
  const [inventory, showInventory] = useState(false)
  const selected = working(snapshot).find(p => p.storeId === snapshot.storeId)
  const dismiss = () => network?.dismiss()
  const [catalog, show] = useState<{ index: number, pricing: boolean }>()
  const run = useGame(state => state.feed.deliveries[snapshot.storeId])
  const { cashBalance, dailyMaintenance, day, stock, isStore } = snapshot
  const [welcome, greet] = useState(!network?.greeted && (selected ? selected.activationDay : snapshot.storeOpeningDay) === day &&
    !snapshot.purchasedToday && !snapshot.cart.length)
  const quantity = (item: GameSnapshot['stock'][number]) => item.quantity + remaining(snapshot, item.id)
  const stocked = stock.filter(item => item.quantity + remaining(snapshot, item.id) > 0).length

  const [department, inspect] = useState<number>()
  const [rules, configure] = useState<ProductId | 'list'>()
  const [notice, setNotice] = useState('')
  const inCatalog = !!catalog || (!!network && network.section !== 'hall')
  useLayoutEffect(() => {
    if (!inCatalog) window.scrollTo(0, 0)
  }, [inCatalog])
  function delivered(items: CartItem[]) {
    const groups = [...new Set(items.map(i => i.supplierId))]
    setNotice('Поставка принята · ' + groups.map(key => {
      const rows = items.filter(i => i.supplierId === key)
      return (key === 'city_warehouse' ? 'Склад ' : 'Рынок ') +
        rows.reduce((n, i) => n + i.quantity, 0) + ' шт. за ' +
        money(rows.reduce((n, i) => n + i.expectedUnitPrice * i.quantity, 0))
    }).join(' · '))
    show(undefined)
    network?.change('hall')
  }
  function open(index = -1, pricing = false) {
    setNotice('')
    skipDelivery(snapshot.storeId)
    if (network) network.change(pricing ? 'prices' : 'buy')
    show({ index, pricing })
  }
  if (inCatalog) return <>
    {network?.navigation}
    <Catalog game={snapshot} focus={catalog?.index ?? network?.initialItem ?? -1} pricing={catalog?.pricing ?? network?.section === 'prices'}
      close={() => { show(undefined); network?.change('hall') }} delivered={delivered} command={command}
      onPricing={value => network?.change(value ? 'prices' : 'buy')} disabled={disabled} />
  </>
  const hall = <Scene hall={isStore} time={0} paused speed={1} stock={isStore ?
    departments.flatMap(d => d.ids.map(id => quantity(stock.find(i => i.id === id)!))) : stock.map(quantity)} queue={[]}
    onVisitor={() => {}} onShelf={i => {
      if (rules) return
      if (isStore) inspect(i)
      else showInventory(true)
    }}
    {...run} />
  const shelves = <>
    <div className={styles.heading}>
      <h2>На полках</h2>
      <span>{stocked} из {stock.length} видов</span>
    </div>
    <ul className={styles.stock}>
      {stock.map(item => (
        <li key={item.id}>
          <Icon name={item.id} />
          <strong>{item.name}</strong>
          <span>{item.quantity}{remaining(snapshot, item.id) > 0 && ' + ' + remaining(snapshot, item.id)}<span className={styles.units}> шт.</span></span>
        </li>
      ))}
    </ul>
    {snapshot.recovery && <small>Свой запас + под реализацию</small>}
  </>
  if (kiosk && !isStore) {
    const low = stock.find(item => quantity(item) > 0 && quantity(item) < 5)
    const supply = () => open()
    return <main className={k.day}>
      <KioskBar game={snapshot} simulation={simulation} stock={() => showInventory(true)} tools={<>
        {controls}
        <button onClick={demo}><Icon name="kiosk" />Демо магазина</button>
      </>} />
      <StreetScene level={snapshot.earnedOn.length}>
        {hall}
        <button className={k.hint} onClick={() => showInventory(true)}>
          <Icon name={low?.id ?? 'box'} />
          <span><span role="heading" aria-level={2}>На полках</span>
            {!stocked ? 'Пока пусто' : low ? low.name + ' · ' + quantity(low) + ' шт.' : stocked + ' из ' + stock.length + ' видов'}
          </span>
        </button>
      </StreetScene>
      <div className={k.summary}>{kiosk.goal}</div>
      <div className={k.alerts}>
        {kiosk.alerts}
          {!stocked && cashBalance >= 2000 && cashBalance < 3000 && <button className={styles.secondary}
            disabled={disabled} onClick={() => {
              if (snapshot.cart.some(i => i.productId === 'water')) return open()
              command({ name: 'update_purchase_cart', items: [...snapshot.cart,
                { productId: 'water', supplierId: 'city_warehouse', quantity: 1, expectedUnitPrice: 2000 }] },
              result => { if (result.status === 'accepted') open() })
            }}>{snapshot.cart.some(i => i.productId === 'water') ? 'Вода в корзине · открыть' : 'В корзину · вода за 20 ₽'}</button>}
        {notice && <button role="status" onClick={() => setNotice('')}>{notice} ×</button>}
        {run && <button onClick={() => skipDelivery(snapshot.storeId)}>Пропустить показ</button>}
      </div>
      <footer className={k.morning}>
        <button aria-label={stocked ? 'Закупить товары' : 'Закупки'} disabled={disabled} onClick={supply}>
          <Icon name="buy" />Закупки
        </button>
        <button disabled={disabled} onClick={() => open(-1, true)}><Icon name="price" />Цены</button>
        <button disabled={disabled} onClick={() => configure('list')}><Icon name="auto" />Автозакупки</button>
        {kiosk.finance}
        <button className={k.primary} disabled={disabled} onClick={() => stocked ? command({ name: 'start_trading' }) : supply()}>
          <span aria-hidden="true">▶</span>{stocked ? 'Начать торговлю' : 'Закупить товары'}
        </button>
      </footer>
      {rules && <Rules game={snapshot} command={command} disabled={disabled} initial={rules} close={() => configure(undefined)} />}
      {inventory && <Popup icon={<Icon name="box" />} title="Остатки" close={() => showInventory(false)}>
        {shelves}
        <p>Содержание ларька · {money(dailyMaintenance)} в день</p>
        <button disabled={disabled} onClick={() => { showInventory(false); supply() }}>Закупить товары</button>
      </Popup>}
    </main>
  }
  const browse = () => inspect(-1)
  return <main className={k.day + ' ' + s.shop}>
    <KioskBar game={snapshot} simulation={simulation} navigation={network?.navigation} stock={browse} tools={<>
      {network ? network.tools : controls}
      <WaitingButton game={network?.business ?? snapshot} initial={snapshot.storeId} command={command} disabled={disabled} />
      <button onClick={() => open()}>Закупить товары</button>
      <button onClick={() => open(-1, true)}>Цены</button>
    </>} />
    <Store focus={department} inspect={inspect} panel={department !== undefined ?
      <Departments key={department} game={snapshot} history={[]} focus={department} close={() => inspect(undefined)}
        morning={{ command, disabled, buy: id => open(stock.findIndex(item => item.id === id)) }}
        configure={configure} /> :
      <section className={s.panel}>
        <header><Icon name="box" /><h2>На полках · {stocked} из 10</h2></header>
        <div className={s.items}>
          {departments.map(({ title, ids }, i) => <button key={title} className={s.category} onClick={() => inspect(i)}>
            <Icon name={ids[0]} />{title}
            <span>{ids.map(id => quantity(stock.find(item => item.id === id)!)).join(' / ')} шт. ›</span>
          </button>)}
          <small>Содержание · {money(dailyMaintenance)} в день</small>
          {network?.neighbor}
          {notice && <button className={s.all} role="status" onClick={() => setNotice('')}>{notice} ×</button>}
          {!rules && <Notices storeId={snapshot.storeId} />}
        </div>
        <button className={s.buy} onClick={() => open()} disabled={disabled}><Icon name="buy" />{stocked || network ? 'Закупить товары' : 'Выбрать товары'}</button>
      </section>}>
      {hall}
    </Store>
    <div className={s.status}>
      {kiosk?.goal}
      {network ? controls : kiosk?.alerts}
      {run && <button onClick={() => skipDelivery(snapshot.storeId)}>Пропустить показ</button>}
    </div>
    <footer className={k.morning + ' ' + s.dock}>
      <button onClick={browse}><Icon name="box" />Отделы</button>
      <button disabled={disabled} onClick={() => configure('list')}><Icon name="auto" />Автозакупки</button>
      {network?.finance ?? kiosk?.finance}
      <button className={k.primary} disabled={disabled} onClick={() => stocked || network ? command({ name: 'start_trading' }) : open()}>
        <span aria-hidden="true">▶</span>{network ? 'Начать торговлю в сети' : stocked ? 'Начать торговлю' : 'Закупить товары'}
      </button>
    </footer>
    {welcome && <Welcome game={snapshot} command={command} disabled={disabled}
      rules={() => { dismiss(); greet(false); configure('list') }}
      close={() => { dismiss(); greet(false) }} catalog={() => { dismiss(); greet(false); open() }} />}
    {rules && <Rules game={network?.business ?? snapshot} initialStoreId={snapshot.storeId} command={command} disabled={disabled}
      initial={rules} close={() => configure(undefined)} />}
  </main>
}
