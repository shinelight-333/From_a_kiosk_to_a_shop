import { Fragment, useState } from 'react'
import type { PeriodReport, StoreReport } from '@shared/finance'
import { STORE_IDS } from '@shared/network'
import type { Selection } from '@shared/journal'
import { JournalLink } from '../journal/Journal'
import { money } from './play'
import s from './NetworkFinance.module.css'

const ratio = (value: number, denominator: number) => denominator ?
  (value * 100 / denominator).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + '%' : '—'
const delta = (n: number) => n ? (n > 0 ? 'выше' : 'ниже') + ' на ' + money(Math.abs(n)) : 'такая же'
const average = (value: number, count: number) => count ? money(value / count) : '—'
const visits = { types: ['sale', 'visit_refused'] } satisfies Partial<Selection>
const sales = { view: 'sales' } as const
const expenses = { view: 'expenses' } as const
const transfers = { view: 'transfers' } as const
const cost = (r: StoreReport) => r.purchases + r.paid + r.supplierPayments + r.invested + r.withdrawn

export function Comparison({ data }: { data: PeriodReport }) {
  const [expanded, expand] = useState('')
  const [a, b] = data.stores!
  const { start, end, closing } = data
  const network: StoreReport = { ...data, opened: 1, days: a.days, openingCash: data.opening.cash,
    closingCash: closing.cash, debt: closing.debt, inventory: data.goods.reduce((sum, i) => sum + i.cost, 0),
    incoming: 0, outgoing: 0 }
  const difference = a.operatingProfit - b.operatingProfit
  const stores = data.stores!.filter(p => p.opened <= end)
  const columns = [...stores, network]
  const calculations: Record<string, (r: StoreReport) => string> = {
    'Конверсия': r => r.visitors ? r.receipts + ' ÷ ' + r.visitors + ' × 100%' : 'Нет визитов',
    'Средний чек': r => r.receipts ? money(r.revenue) + ' ÷ ' + r.receipts : 'Нет чеков',
    'Валовая прибыль': r => money(r.revenue) + ' − ' + money(r.costOfGoodsSold),
    'Содержание': r => [r.expenses.rent, r.expenses.utilities, r.expenses.service].map(money).join(' + '),
    'Опер. прибыль': r => money(r.grossProfit) + ' − ' + money(r.accrued),
    'Валовая маржа': r => r.revenue ? money(r.grossProfit) + ' ÷ ' + money(r.revenue) + ' × 100%' : 'Нет выручки',
    'Рентабельность': r => r.revenue ? money(r.operatingProfit) + ' ÷ ' + money(r.revenue) + ' × 100%' : 'Нет выручки',
    'Прибыль за день': r => r.days ? money(r.operatingProfit) + ' ÷ ' + r.days : 'Нет торговых дней',
    'Касса на конец': r => money(r.openingCash) + ' + ' + money(r.revenue + r.incoming) + ' − ' + money(cost(r) + r.outgoing),
  }
  function row(title: string, value: (point: StoreReport) => string | number, link: Partial<Selection> = {},
    financial = false) {
    const formula = calculations[title]
    const open = expanded === title
    return <Fragment><tr data-highlight={title === 'Опер. прибыль'}>
      <th scope="row">{formula ? <button className={s.formula} aria-expanded={open}
        onClick={() => expand(open ? '' : title)}>{title} {open ? '−' : '+'}</button> : title}</th>
      {columns.map((point, index) => {
        const label = point === network ? 'Сеть' : 'Магазин № ' + (index + 1)
        const selected = point === network ? {} : { storeId: STORE_IDS[index]! }
        return <td key={index}>{!financial && !point.days ? '—' :
          <JournalLink {...link} {...selected} start={start} end={end} className={s.cell}>
            <span className={s.hidden}>{title} · {label} · </span>{value(point)}
          </JournalLink>}</td>
      })}
    </tr>
      {open && formula && <tr><td className={s.calculation} colSpan={columns.length + 1}>
        {columns.map((point, index) => <div key={index}><b>{point === network ? 'Сеть' : '№ ' + (index + 1)}</b>
          <span>{financial || point.days ? formula(point) : 'Нет торговых дней'}</span></div>)}
      </td></tr>}
    </Fragment>
  }
  const header = <thead><tr><th>Показатель</th>{stores.map((_, i) => <th key={i}>№ {i + 1}</th>)}<th>Сеть</th></tr></thead>
  return <section className={s.compare} aria-label="Сравнение магазинов">
    <div>
      <h3>Сравнение · {start === end ? 'день ' + start : 'дни ' + start + '–' + end}</h3>
      <table>{header}<tbody>
        {row('Визиты', r => r.visitors, visits)}
        {row('Чеки', r => r.receipts, sales)}
        {row('Без покупки', r => r.visitors - r.receipts, { types: ['visit_refused'] })}
        {row('Конверсия', r => ratio(r.receipts, r.visitors), visits)}
        {row('Средний чек', r => average(r.revenue, r.receipts), sales)}
        {row('Выручка', r => money(r.revenue), sales)}
        {row('Себестоимость', r => money(r.costOfGoodsSold), sales)}
        {row('Валовая прибыль', r => money(r.grossProfit), sales)}
        {row('Содержание', r => money(r.accrued), expenses)}
        {row('Опер. прибыль', r => money(r.operatingProfit), { view: 'finance' })}
        {row('Валовая маржа', r => ratio(r.grossProfit, r.revenue), sales)}
        {row('Рентабельность', r => ratio(r.operatingProfit, r.revenue), { view: 'finance' })}
      </tbody></table>
      <small>«+» показывает расчёт. Числа открывают журнал.</small>
    </div>
    <aside>
      <div className={s.profit}>Операционная прибыль сети<strong>{money(data.operatingProfit)}</strong></div>
      {stores.length > 2 ? <div className={s.explain}>{stores.map((p, i) => <p key={i}>
        № {i + 1} · {p.days} дн. · {money(p.operatingProfit)}</p>)}</div> : b.days ? <div className={s.explain}>
        <b>{difference ? 'У № ' + (difference > 0 ? 1 : 2) + ' на ' + money(Math.abs(difference)) + ' больше прибыли' :
          'Прибыль магазинов одинакова'}</b>
        <p>У № 2 выручка {delta(b.revenue - a.revenue)}, себестоимость {delta(b.costOfGoodsSold - a.costOfGoodsSold)}.
          {a.accrued === b.accrued ? ' Расходы на содержание равны.' : ' Стоимость содержания ' + delta(b.accrued - a.accrued) + '.'}</p>
      </div> : <p>У магазина № 2 нет торговых дней в периоде. Первый торговый день — {b.opened}. Вечер открытия учитывается только в финансах.</p>}
      <div className={s.line}>Личный баланс<b>{money(closing.personal)}</b></div>
      <div className={s.line}>Кассы сети<b>{money(closing.cash)}</b></div>
      {columns.some(point => !point.receipts) && <p>Прочерк означает, что ещё нет торговых дней или данных для деления. Без чеков средний чек не рассчитывается.</p>}
      <JournalLink start={start} end={end} audit className={s.launch}>Сверить точки и сеть</JournalLink>
    </aside>
    <details>
      <summary>Стаж, расходы и движение денег</summary>
      <p>История № 1 начинается с ларька. Дни работы без продаж входят в среднее. Внутренние переводы не входят во внешние поступления и выплаты сети.</p>
      <table>{header}<tbody>
        {row('Первый день', r => r.opened, {}, true)}
        {row('Дней торговли', r => r.days, visits, true)}
        {row('Прибыль за день', r => average(r.operatingProfit, r.days), { view: 'finance' })}
        {row('Аренда', r => money(r.expenses.rent), expenses)}
        {row('Коммунальные', r => money(r.expenses.utilities), expenses)}
        {row('Обслуживание', r => money(r.expenses.service), expenses)}
        {row('Начало периода', r => money(r.openingCash), { view: 'finance' }, true)}
        {row('Поступления', r => money(r.revenue), sales, true)}
        {row('Выплаты', r => money(cost(r)), { view: 'finance' }, true)}
        {row('Получено', r => money(r.incoming), transfers, true)}
        {row('Переведено', r => money(r.outgoing), transfers, true)}
        {row('Касса на конец', r => money(r.closingCash), { view: 'finance' }, true)}
        {row('Запасы', r => money(r.inventory), {}, true)}
        {row('Долг', r => money(r.debt), expenses, true)}
      </tbody></table>
    </details>
  </section>
}
