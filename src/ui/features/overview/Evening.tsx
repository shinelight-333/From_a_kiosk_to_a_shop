import { useEffect, useState, type ReactNode } from 'react'
import { PROFIT_TARGET } from '@shared/network'
import type { PeriodReport } from '@shared/finance'
import { JournalLink } from '../journal/Journal'
import { Icon, KioskBar } from './Kiosk'
import { FinanceButton, type FinanceProps } from './Finance'
import { Personal } from './Personal'
import { Statistics } from './SalesStatistics'
import { Popup } from './Popup'
import { money } from './play'
import k from './Kiosk.module.css'
import s from './Evening.module.css'
import shop from './Store.module.css'

interface Props extends FinanceProps {
  development: ReactNode
  tools: ReactNode
  notices: ReactNode
  next: ReactNode
  network: ReactNode
}

export function Evening({ development, tools, notices, next, network, ...props }: Props) {
  const { game, report, history, disabled, command } = props
  const { day } = game
  const [data, receive] = useState<PeriodReport>()
  const [tab, select] = useState('Сводка')
  const [modal, show] = useState('')
  useEffect(() => report(day, day, receive), [day, game.lastEventSequence, report])
  const bounds = { start: day, end: day }
  const r = data?.end === day ? data : undefined
  const close = () => show('')
  const loss = r && r.operatingProfit < 0
  const profit = loss ? 'Убыток' : 'Прибыль'
  return <main className={k.day + ' ' + s.evening}>
    <KioskBar game={game} tools={<>{tools}<FinanceButton {...props} /></>}
      stock={() => show(network ? 'Сеть' : 'Расчёт прибыли')} />
    <article className={s.receipt}>
      <h1>Итоги дня</h1>
      <nav className={shop.tabs} aria-label="Вечерний отчёт">
        {['Сводка','Товары','Визиты'].map(name => <button key={name}
          aria-pressed={tab === name} onClick={() => select(name)}>{name}</button>)}
      </nav>
      <div className={s.scroll} key={tab}>
        {!r ? <p role="status">Подводим итоги…</p> : tab === 'Товары' ? <Statistics game={game} /> :
          tab === 'Визиты' ? <div className={s.visits}>
            <strong>Обработано визитов · {r.visitors}</strong>
            <JournalLink {...bounds} view="sales">Чеки · {r.receipts} ›</JournalLink>
            <JournalLink {...bounds} types={['visit_refused']}>Без покупки · {r.visitors - r.receipts} ›</JournalLink>
            <JournalLink {...bounds} types={['sale','visit_refused']}>Все визиты дня ›</JournalLink>
          </div> : <>
            <button className={s.result} data-loss={loss} onClick={() => show('Расчёт прибыли')}>
              <Icon name="cash" /><span>{profit}<b>{r.operatingProfit > 0 && '+'}{money(r.operatingProfit)}</b></span>
            </button>
            {([['Выручка', r.revenue], ['Себестоимость', -r.costOfGoodsSold], ['Содержание', -r.accrued]] as const)
              .map(([label, amount]) => <button key={label} className={s.line} onClick={() => show(label)}>
                {label}<i /><b>{money(amount)} ›</b>
              </button>)}
            {r.verified === false && <p role="alert">Расхождение с журналом. Откройте сверку в финансах.</p>}
            {r.accrued === 0 && <p>Льготный день · осталось {game.recovery?.grace ?? 0}</p>}
            {r.closing.debt > 0 && <p>Долг · {money(r.closing.debt)}</p>}
            <section className={s.goal}>{development}
              {game.isStore && !game.second && game.upgrade.profit < PROFIT_TARGET &&
                <progress aria-label="Прибыль до сети" value={Math.max(0, game.upgrade.profit)} max={PROFIT_TARGET} />}
              {!game.isStore && !game.storeOpeningDay && <progress aria-label="Оплаченные чеки"
                value={game.paidReceiptCount} max={game.upgrade.targets.receipts} />}
            </section>
            <div className={s.links}>
              <FinanceButton {...props} />
              {network && <button onClick={() => show('Сеть')}>Сеть</button>}
              <JournalLink {...bounds}>Журнал</JournalLink>
            </div>
            {notices}
          </>}
      </div>
      <footer>
        <button disabled={!r} onClick={() => show('Личные деньги')}><Icon name="cash" />Личные деньги</button>
        {next}
      </footer>
    </article>
    {modal === 'Сеть' ? <Popup title="Сеть" close={close}>{network}</Popup> :
      modal === 'Личные деньги' && r ? <Personal game={game} disabled={disabled || r.verified === false}
        history={history} command={command} withdrawals={r.withdrawals} close={close} /> :
      modal && r && <Popup title={modal} close={close}>
        {modal === 'Расчёт прибыли' && <>
          <p>Выручка − себестоимость продаж − содержание</p>
          <b>{money(r.revenue)} − {money(r.costOfGoodsSold)} − {money(r.accrued)} = {money(r.operatingProfit)}</b>
          <p>Закупки на {money(r.purchases)} учтены в движении денег. В расчёт прибыли входит только стоимость проданного товара.</p>
          <JournalLink {...bounds} view="finance">Операции дня →</JournalLink>
        </>}
        {modal === 'Содержание' && <>
          <p>Аренда · {money(r.expenses.rent)}</p>
          <p>Коммунальные платежи · {money(r.expenses.utilities)}</p>
          <p>Обслуживание · {money(r.expenses.service)}</p>
          <b>Начислено {money(r.accrued)} · оплачено {money(r.paid)}</b>
          <JournalLink {...bounds} view="expenses">Начисления и оплата →</JournalLink>
        </>}
        {(modal === 'Выручка' || modal === 'Себестоимость') && <>
          <p>{modal === 'Выручка' ? 'Сумма оплаченных чеков' : 'Стоимость проданных единиц'} ·
            {' '}{money(modal === 'Выручка' ? r.revenue : r.costOfGoodsSold)}</p>
          <JournalLink {...bounds} view="sales">Все чеки · {r.receipts} →</JournalLink>
          {r.goods.filter(item => item.sold).map(item =>
            <JournalLink key={item.id} {...bounds} view="sales" products={[item.id]}>
              {game.stock.find(row => row.id === item.id)?.name} · {item.sold} шт. ·
              {' '}{money(modal === 'Выручка' ? item.revenue : item.costOfGoodsSold)} →
            </JournalLink>)}
        </>}
      </Popup>}
  </main>
}
