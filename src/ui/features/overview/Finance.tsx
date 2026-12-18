import { Icon } from './Kiosk'
import { WaitingButton } from './Waiting'
import { numberOf, working } from '@shared/network'
import { useEffect, useState, type ReactNode } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import type { Selection } from '@shared/journal'
import type { PeriodReport } from '@shared/finance'
import { names } from '@shared/hall'
import { money, type Play } from './play'
import { JournalLink } from '../journal/Journal'
import { History, Popup } from './Trading'
import { Comparison } from './Comparison'
import { Transfer } from './Transfer'
import { StatisticsButton } from './SalesStatistics'
import { Personal } from './Personal'
import s from './Finance.module.css'

export interface FinanceProps extends Pick<Play, 'report' | 'history' | 'command'> {
  game: GameSnapshot
  disabled: boolean
}

function Line({ label, children, link }: {
  label: string, children: ReactNode, link?: Partial<Selection> & { audit?: boolean }
}) {
  return <div className={s.line}>{link ?
    <JournalLink {...link} className={s.metric}>{label} →</JournalLink> : <span>{label}</span>}<b>{children}</b></div>
}

const percent = (n: number, total: number) => total ?
  (n * 100 / total).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + '%' : '—'

function Calculations({ data: r, history }: Pick<Play, 'history'> & { data: PeriodReport }) {
  const [records, show] = useState(false)
  const { opening, closing, goods } = r
  const period = { start: r.start, end: r.end }
  const sold = goods.reduce((n, i) => n + i.sold, 0)
  const inventory = goods.reduce((n, i) => n + i.cost, 0)
  const forecast = goods.reduce((n, i) => n + (i.shelves?.reduce((sum, p) => sum + p.price * p.quantity, 0) ?? i.retail * i.closing) + i.batch * i.batchPrice, 0)
  const owed = goods.reduce((n, i) => n + i.batch * i.payout, 0)
  return <>
    <details><summary>Продажи · {r.receipts} чеков</summary>
      {goods.filter(i => i.sold).map(i => <section key={i.id}>
        <JournalLink {...period} view="sales" products={[i.id]}>{names[i.id]} · {i.sold} шт. →</JournalLink>
        <Line label="Выручка">{money(i.revenue)}</Line>
        <Line label="Себестоимость">{money(i.costOfGoodsSold)}</Line>
        <Line label="Валовая прибыль">{money(i.revenue - i.costOfGoodsSold)}</Line>
      </section>)}
      {!r.receipts && <p>Покупок за этот период нет. Причины отказов доступны в визитах.</p>}
      <Line label="Выплачено за товар под реализацию" link={{ ...period, types: ['supplier_payment'] }}>{money(r.supplierPayments)}</Line>
      <JournalLink {...period} view="sales">Все чеки →</JournalLink>
      <button onClick={() => show(true)}>К чекам и визитам</button>
    </details>
    <details><summary>Расходы</summary>
      <Line label="Долг на начало">{money(opening.debt)}</Line>
      <Line label="Аренда">{money(r.expenses.rent)}</Line>
      <Line label="Коммунальные платежи">{money(r.expenses.utilities)}</Line>
      <Line label="Обслуживание">{money(r.expenses.service)}</Line>
      <Line label="Начислено">{money(r.accrued)}</Line>
      <Line label="Оплачено с учётом долга">{money(r.paid)}</Line>
      <Line label="Долг на конец">{money(closing.debt)}</Line>
      <JournalLink {...period} view="expenses">Начисления и оплата →</JournalLink>
    </details>
    <details><summary>Движение денег</summary>
      <Line label="Касса на начало">{money(opening.cash)}</Line>
      <Line label="Продажи" link={{ ...period, view: 'sales' }}>{money(r.revenue)}</Line>
      <Line label="Закупки" link={{ ...period, view: 'purchases' }}>{money(-r.purchases)}</Line>
      <Line label="Выплаты за партию" link={{ ...period, types: ['supplier_payment'] }}>{money(-r.supplierPayments)}</Line>
      <Line label="Оплата содержания" link={{ ...period, types: ['maintenance_payment'] }}>{money(-r.paid)}</Line>
      <Line label="Вложения" link={{ ...period, view: 'development' }}>{money(-r.invested)}</Line>
      <Line label="Выводы" link={{ ...period, view: 'withdrawals' }}>{money(-r.withdrawn)}</Line>
      <Line label="Изменение кассы">{money(closing.cash - opening.cash)}</Line>
      <Line label="Касса на конец">{money(closing.cash)}</Line>
    </details>
    <details><summary>Остатки товаров</summary>
      <Line label="Стоимость своего запаса на начало">{money(goods.reduce((n, i) => n + i.openingCost, 0))}</Line>
      <Line label="На конец">{money(inventory)}</Line>
      {goods.map(i => <section key={i.id}>
        <JournalLink {...period} products={[i.id]}>{names[i.id]} · {i.opening} → {i.closing} шт.</JournalLink>
        <Line label="Стоимость">{money(i.openingCost)} → {money(i.cost)}</Line>
        <Line label="Куплено / продано всего">{i.purchased} / {i.sold} шт.</Line>
        {i.shelves ? i.shelves.map((p, index) => <Line key={index} label={'№ ' + (index + 1) + ' · остаток и цена'}>
          {p.quantity} шт. · {money(p.price)}</Line>) : <Line label="Розница на конец">{money(i.retail)}</Line>}
        {(i.batchOpening > 0 || i.batch > 0) && <>
          <Line label="Под реализацию">{i.batchOpening} → {i.batch} шт.</Line>
          {i.batch > 0 && r.batchStore && <Line label="Остаток партии">Магазин № {numberOf(r.batchStore)}</Line>}
          <Line label="Цена / поставщику">{money(i.batchPrice)} / {money(i.payout)}</Line>
        </>}
      </section>)}
      <h3>Прогноз при продаже всего запаса</h3>
      <Line label="Возможная выручка">{money(forecast)}</Line>
      <Line label="Возможная валовая прибыль">{money(forecast - inventory - owed)}</Line>
    </details>
    <details><summary>Эффективность торговли</summary>
      <Line label="Визиты" link={{ ...period, types: ['sale', 'visit_refused'] }}>{r.visitors}</Line>
      <Line label="С покупкой">{r.receipts}</Line>
      <Line label="Без чека">{r.visitors - r.receipts}</Line>
      <Line label="Продано">{sold} шт.</Line>
      <Line label="Конверсия">{percent(r.receipts, r.visitors)}</Line>
      <Line label="Средний чек">{r.receipts ? money(r.revenue / r.receipts) : '—'}</Line>
      <Line label="Средний размер корзины">{r.receipts ? (sold / r.receipts).toLocaleString('ru-RU',
        { maximumFractionDigits: 2 }) + ' шт.' : '—'}</Line>
      <Line label="Маржа">{percent(r.grossProfit, r.revenue)}</Line>
      <Line label="Рентабельность продаж">{percent(r.operatingProfit, r.revenue)}</Line>
      <Line label="Не хватило">{r.shortage} шт.</Line>
      <Line label="Отказ из-за цены">{r.refused} шт.</Line>
      {!r.receipts && <p>Прочерк означает, что для расчёта ещё нет данных.</p>}
      <JournalLink {...period} view="warnings">К причинам отказов →</JournalLink>
    </details>
    <details><summary>Инвестиции</summary>
      <Line label="Операционная прибыль за период">{money(r.operatingProfit)}</Line>
      <Line label="Вложения за период" link={{ ...period, view: 'development' }}>{money(r.invested)}</Line>
      <Line label="После вложений за период">{money(r.operatingProfit - r.invested)}</Line>
      <Line label="Операционная прибыль с начала игры">{money(r.cumulative)}</Line>
      <Line label="Вложения с начала игры" link={{ start: 1, end: r.end, view: 'development' }}>
        {money(r.cumulativeInvested)}
      </Line>
      <Line label="После вложений с начала игры">{money(r.cumulative - r.cumulativeInvested)}</Line>
    </details>
    <details><summary>Проверка баланса</summary>
      <Line label="Чистые оборотные средства">{money(closing.cash + inventory - closing.debt)}</Line>
      <Line label="С личным балансом">{money(closing.cash + inventory - closing.debt + closing.personal)}</Line>
      <p>{r.verified === null ? 'Восстановлено по истории' : r.verified ?
        'Касса, количества, стоимость запаса, долг и общий баланс сходятся с журналом.' : 'Обнаружено расхождение с журналом.'}</p>
    </details>
    <JournalLink {...period} audit>Сверить период</JournalLink>
    <JournalLink {...period}>Операции периода</JournalLink>
    <button onClick={() => show(true)}>Поставки и визиты периода</button>
    {records && <History day={r.end} first={r.start} history={history} close={() => show(false)} />}
  </>
}

export function Finance({ game, disabled, report, history, command }: FinanceProps) {
  const today = game.day
  const [comparison, compare] = useState(false)
  const [expenses, detail] = useState(false)
  const [period, choose] = useState('today')
  const [from, setFrom] = useState('1')
  const [to, setTo] = useState(String(today))
  const [[start, end], range] = useState([today, today] as const)
  const [error, showError] = useState('')
  const [data, receive] = useState<PeriodReport>()
  const [mode, show] = useState<'personal' | 'more' | null>(null)
  useEffect(() => report(start, end, receive), [report, start, end, game.lastEventSequence])
  function apply(a: number, b: number) {
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b > today || a > b) {
      showError('Укажите дни от 1 до ' + today + ' в прямом порядке. Сохранён предыдущий отчёт.')
      return
    }
    showError('')
    range([a, b])
  }
  const bounds = { start, end }
  const r = data
  const charge = game.dailyMaintenance * (working(game).length + 1)
  const live = r?.end === today && game.phase !== 'evening'
  const breakdown = r && r.start === start && r.end === end && <div className={s.breakdown}>
    <Line label="Выручка" link={{ ...bounds, view: 'sales' }}>{money(r.revenue)}</Line>
    <Line label="Себестоимость продаж" link={{ ...bounds, view: 'sales' }}>{money(r.costOfGoodsSold)}</Line>
    <Line label="Валовая прибыль" link={{ ...bounds, view: 'sales' }}>{money(r.grossProfit)}</Line>
    <Line label="Начислено за содержание" link={{ ...bounds, view: 'expenses' }}>{money(r.accrued)}</Line>
    <Line label="Выведено за период" link={{ ...bounds, view: 'withdrawals' }}>{money(r.withdrawn)}</Line>
    <button className={s.wide} onClick={() => show('more')}>Все расчёты →</button>
  </div>
  return <section className={s.finance}>
    <nav className={s.tabs} aria-label="Разделы финансов">
      <button aria-pressed={!expenses && !comparison} onClick={() => { detail(false); compare(false) }}>Сводка</button>
      <button aria-pressed={expenses} onClick={() => { detail(true); compare(false) }}>Расходы</button>
      <button disabled={!r || r.start !== start || r.end !== end} onClick={() => show('personal')}>Личные деньги</button>
      <JournalLink {...bounds}>Журнал</JournalLink>
    </nav>
    <div>
      <div className={s.line}>
        <StatisticsButton game={game} />
        <select aria-label="Период отчёта" value={period} onChange={e => {
          const p = e.target.value
          choose(p)
          showError('')
          if (p === 'yesterday') apply(today - 1, today - 1)
          if (p === 'today') apply(today, today)
          if (p === '7' || p === '30') apply(Math.max(1, today - Number(p) + 1), today)
          if (p === 'all') apply(1, today)
          if (p === 'network' && game.second) apply(game.second.activationDay, today)
        }}>
          <option value="today">Сегодня</option><option value="yesterday" disabled={today < 2}>Вчера</option>
          <option value="7">Последние 7 дней</option><option value="30">Последние 30 дней</option>
          {game.second && <option value="network" disabled={game.second.activationDay > today}>С открытия сети</option>}
          <option value="all">Всё время</option><option value="one">Отдельный день</option>
          <option value="range">Диапазон</option>
        </select>
      </div>
      {(period === 'range' || period === 'one') && <form className={s.flex} onSubmit={e => {
        e.preventDefault()
        const dayNumber = (text: string) => /^\d+$/.test(text.trim()) ? Number(text) : NaN
        apply(dayNumber(from), dayNumber(period === 'range' ? to : from))
      }}>
        <label>{period === 'range' ? 'С ' : 'День '}<input inputMode="numeric" value={from} onChange={e => setFrom(e.target.value)} /></label>
        {period === 'range' && <label>По <input inputMode="numeric" value={to} onChange={e => setTo(e.target.value)} /></label>}
        <button>Применить</button>
      </form>}
      {game.isStore && <WaitingButton game={game} disabled={disabled} command={command} />}
      {game.second && <div className={s.networkTools}>
        <button onClick={() => { detail(false); compare(!comparison) }}>{comparison ? 'К отчёту сети' : 'Сравнить магазины'}</button>
        <Transfer game={game} disabled={disabled || data?.verified === false} command={command} />
        <JournalLink start={start} end={end} view="transfers">Переводы →</JournalLink>
      </div>}
      {error && <p role="alert">{error}</p>}
      {!r || r.start !== start || r.end !== end ? <p role="status">Расчёт периода…</p> : <>
        <small>{r.start === r.end ? 'День ' + r.start : 'Дни ' + r.start + '–' + r.end + ' включительно'}
          {live ? ' · Промежуточный отчёт' : ' · Итог'}</small>
        {game.phase === 'evening' && start === today && end === today && game.accrued === 0 &&
          <section className={s.preview}>
            <strong>Льготный день · начислено 0 ₽</strong>
            {r.stores ? r.stores.map((p, index) => <p key={index}>Магазин № {index + 1} · тариф 700 ₽ ·
              погашено прежнего долга {money(p.paid)} · осталось {money(p.debt)}</p>) :
              <p>Тариф {game.isStore ? '700' : '250'} ₽ · погашено прежнего долга {money(r.paid)} · осталось {money(r.closing.debt)}</p>}
            Льготных дней осталось · {game.recovery?.grace ?? 0}
          </section>}
        {expenses ? <>
          <h3>Содержание · {money(r.accrued)}</h3>
          <Line label="Аренда">{money(r.expenses.rent)}</Line>
          <Line label="Коммунальные платежи">{money(r.expenses.utilities)}</Line>
          <Line label="Обслуживание">{money(r.expenses.service)}</Line>
          <Line label="Оплачено с долгом" link={{ ...bounds, view: 'expenses' }}>{money(r.paid)}</Line>
          <Line label="Долг на конец">{money(r.closing.debt)}</Line>
          <h3>Движение денег</h3>
          <Line label="Закупки" link={{ ...bounds, view: 'purchases' }}>{money(r.purchases)}</Line>
          <Line label="Поставщику за партию" link={{ ...bounds, types: ['supplier_payment'] }}>{money(r.supplierPayments)}</Line>
          <Line label="Вложения" link={{ ...bounds, view: 'development' }}>{money(r.invested)}</Line>
          <Line label="Личные деньги" link={{ ...bounds, view: 'withdrawals' }}>{money(r.withdrawn)}</Line>
          <p>В прибыли учтена себестоимость проданных товаров. Закупки меняют кассу и запас.</p>
          <button className={s.wide} onClick={() => show('more')}>Все расчёты →</button>
        </> : comparison && r.stores ? <Comparison data={r} /> : <>
        <div className={s.hero} data-loss={r.operatingProfit < 0}>
          {r.operatingProfit < 0 ? 'Операционный убыток' : 'Операционная прибыль'}
          <strong>{money(r.operatingProfit)}</strong>
        </div>
        {live && <p>{charge === 0 ? 'Сегодня действует льготное содержание.' :
          'Вечером будет начислено ' + money(charge) + '. Сегодня покрыто ' +
          percent(game.grossProfit, charge) + '. ' + (game.grossProfit < charge ?
            'Не хватает ' + money(charge - game.grossProfit) :
            'После содержания ' + money(game.grossProfit - charge))}</p>}
        {breakdown}
        </>}
      </>}
    </div>
    {r && r.start === start && r.end === end && <section className={s.end} aria-label="На конец периода">
      {!comparison && !expenses && <>
      <h3>На конец периода</h3>
      <Line label={game.second && end >= game.second.activationDay - 1 ? 'Кассы сети' :
        game.storeOpeningDay && game.storeOpeningDay <= end ? 'Касса магазина' : 'Касса ларька'} link={{ ...bounds, view: 'finance' }}>{money(r.closing.cash)}</Line>
      <Line label="Свой запас" link={{ ...bounds, audit: true }}>{money(r.goods.reduce((sum, i) => sum + i.cost, 0))}</Line>
      <Line label="Долг" link={{ ...bounds, view: 'expenses' }}>{money(r.closing.debt)}</Line>
      <Line label="Личный баланс" link={{ start: 1, end, view: 'withdrawals' }}>{money(r.closing.personal)}</Line>
      <small>{r.verified === null ? 'Восстановлено по истории' :
        r.verified ? 'Баланс сходится с журналом' : 'Расхождение с журналом'}</small>
      </>}
      {mode === 'more' && <Popup title="Все расчёты" close={() => show(null)}>
        <div className={s.finance}><p>{game.second && end >= game.second.activationDay - 1 ? 'Сеть' : 'Точка № 1'} · Дни {r.start}–{r.end}</p><Calculations data={r} history={history} /></div>
      </Popup>}
      {mode === 'personal' && <Personal game={game} disabled={disabled || r.verified === false}
        command={command} history={history} withdrawals={r.withdrawals} close={() => show(null)} />}
    </section>}
  </section>
}

export function FinanceButton({ icon, ...props }: FinanceProps & { icon?: ReactNode }) {
  const [open, show] = useState(false)
  return <>
    <button className={s.access} onClick={() => show(true)}>{icon}Финансы</button>
    {open && <Popup icon={<Icon name="cash" />} title="Финансы" close={() => show(false)}><Finance {...props} /></Popup>}
  </>
}
