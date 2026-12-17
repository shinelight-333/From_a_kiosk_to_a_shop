import { useContext, useEffect, useState } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import type { SimulationProgress } from '@shared/economy'
import type { RunReport } from '@shared/simulation-report'
import { decisions, type Selection } from '@shared/journal'
import { names } from '@shared/hall'
import { JournalContext, RunJournal } from '../journal/Journal'
import { Sheet, signed } from '../journal/Documents'
import { money } from '../overview/play'
import layout from '../settings/SaveScreens.module.css'
import { Row, Screen } from './Simulation'
import s from './Simulation.module.css'

type Details = { run: SimulationProgress, report: RunReport }
const sections = { finance: 'Финансы', rules: 'Автозакупки', checks: 'Сверка по пяти показателям' }
const count = (value: number) => value.toLocaleString('ru-RU')

function Finance({ run, report: r }: Details) {
  const { opening, closing } = r
  const capital = { cash: 'Кассы', inventory: 'Стоимость своего запаса', debt: 'Долг за содержание' }
  return <>
    <Row label="Выручка">{money(r.revenue)}</Row>
    <Row label="Себестоимость">{money(r.costOfGoodsSold)}</Row>
    <Row label="Валовая прибыль">{signed(r.grossProfit)}</Row>
    <Row label="Начислено за содержание">{money(r.accrued)}</Row>
    <Row label="Операционная прибыль">{signed(r.operatingProfit)}</Row>
    <RunJournal run={run} view="sales">Чеки запуска</RunJournal>
    <h3>Движение денег</h3>
    <Row label="Закупки">{money(r.purchases)}</Row>
    <Row label="Оплачено за содержание">{money(r.paid)}</Row>
    <Row label="Выплаты за товар под реализацию">{money(r.supplierPayments)}</Row>
    {(Object.keys(capital) as (keyof typeof capital)[]).map(key =>
      <Row key={key} label={capital[key]}>{money(opening[key])} → {money(closing[key])}
        <small>Изменение {signed(closing[key] - opening[key])}</small></Row>)}
    <RunJournal run={run} kind="operation">Финансовые операции</RunJournal>
    {r.stores.length > 1 && r.stores.map((point, index) => <section key={point.storeId}>
      <h3>Магазин № {index + 1}</h3>
      <Row label="Чеков / визитов">{count(point.receipts)} / {count(point.visits)}</Row>
      <Row label="Операционная прибыль">{signed(point.profit)}</Row>
      <Row label="Касса на конец">{money(point.cash)}</Row>
      <RunJournal run={run} storeId={point.storeId}>Журнал магазина № {index + 1}</RunJournal>
    </section>)}
  </>
}

function Rules({ run, report: r }: Details) {
  const checks = Object.values(r.rules).reduce((sum, n) => sum + n, 0)
  return <>
    <Row label="Проверок правил">{count(checks)}</Row>
    {!r.rules.order && <Row label="Заказов проведено">0</Row>}
    {!r.rules.threshold && <Row label="Условие не выполнено">0</Row>}
    <Row label="Пропущено заказов">{count(checks - r.rules.order - r.rules.threshold)}</Row>
    {(Object.keys(decisions) as (keyof typeof decisions)[]).map(key =>
      r.rules[key] ? <RunJournal key={key} run={run} view="automation" results={[key]} checksOnly>
        {decisions[key]} · {count(r.rules[key])} ›
      </RunJournal> : null)}
    {!checks && <p>За эту часть запуска проверок автозакупок не было.</p>}
    <h3>Цели запаса</h3>
    <Row label="Пересчётов">{count(r.calculations)}</Row>
    <Row label="Изменений целей">{count(r.changes.reduce((total, row) => total + row.count, 0))}</Row>
    {r.changes.map(row => <RunJournal key={row.storeId + row.productId} run={run} view="adaptation"
      storeId={row.storeId} products={[row.productId]}>
      {names[row.productId]}{r.stores.length > 1 && (row.storeId === 'store_002' ? ' · № 2' : ' · № 1')}
      {' · '}{row.from} → {row.to} шт. · изменений {row.count} ›
    </RunJournal>)}
    {!!r.calculations && <RunJournal run={run} view="adaptation">История пересчётов</RunJournal>}
  </>
}

function Checks({ run, report: r }: Details) {
  const stock: Partial<Selection> = { types: ['sale', 'purchase', 'consignment_received', 'consignment_returned'] }
  const related: Partial<Selection>[] = [{ view: 'finance' }, stock, stock, { view: 'expenses' }, { view: 'finance' }]
  return <>
    <p>Разница между расчётом и фактом. Расхождения по точкам и товарам складываются по модулю.</p>
    {r.checks.map((check, index) => {
      const format = check.units ? (value: number) => count(value) + ' шт.' : money
      return <details key={check.label}>
        <summary>{check.label} · {format(check.difference)}</summary>
        <strong>Расчёт / факт</strong>
        {check.rows.map(row => <Row key={row.label} label={row.label}>
          {format(row.expected)} / {format(row.actual)}
        </Row>)}
        <RunJournal run={run} {...related[index]}>Связанные записи</RunJournal>
      </details>
    })}
    {!!r.differentDays.length && <p role="alert">Расхождения в итогах дней — {r.differentDays.join(', ')}</p>}
    {!!r.issues.length && <p role="alert">Журнал и состояние игры расходятся. Нужна проверка сохранения.</p>}
  </>
}

export function SimulationReport({ game, run, close }: {
  game: GameSnapshot, run: SimulationProgress, close: () => void
}) {
  const read = useContext(JournalContext)
  const [report, receive] = useState<RunReport | null>()
  const [section, open] = useState<keyof typeof sections>()
  const partial = run.status === 'paused'
  const bankrupt = run.status === 'bankrupt'
  const reason = partial ? run.stopCommandId ? 'Остановлено игроком' : 'Расчёт прерван' :
    bankrupt ? 'Симуляция остановлена из-за банкротства' : run.status === 'refused' ? 'Запуск отклонён' : 'Симуляция завершена'
  const title = partial ? 'Частичный отчёт' : 'Итог симуляции'
  const range = (n: number) => n === 1 ? 'День ' + run.startDay : 'Дни ' + run.startDay + '–' + (run.startDay + n - 1)
  const requested = range(run.requestedDays)
  const back = <button className={layout.secondary} onClick={close}>
    {partial ? 'К продолжению' : bankrupt ? 'К восстановлению бизнеса' : 'К вечернему отчёту'}</button>
  useEffect(() => read({ name: 'simulation_report', simulationId: run.id, through: run.lastConfirmedSequence },
    data => receive(data.report)), [read, run.id, run.lastConfirmedSequence])
  if (!report) return <main className="startup"><p role="status">{report === null ?
    'Сохранённая позиция изменилась. Откройте отчёт заново.' : 'Сверяем журнал запуска…'}</p>{back}</main>
  const matches = report.checks.filter(row => row.difference === 0).length
  const ok = matches === 5 && !report.issues.length
  const conversion = report.visits ? (report.receipts / report.visits).toLocaleString('ru-RU',
    { style: 'percent', maximumFractionDigits: 2 }) : '—'
  const done = run.completedDays ? range(run.completedDays) : 'Нет'
  const boundary = run.phase === 'evening' ? 'Закрытые дни · ' + done :
    'День ' + run.day + ' не закрыт. Учтено визитов за этот день — ' + report.lastDayVisits + '.'
  const prior = report.priorVisits > 0 && 'Первый день · визитов до запуска — ' + report.priorVisits +
    ', в отчёте — ' + report.firstDayVisits + '.'
  return <Screen game={game} day={run.day} title={title} badge={<span className={layout.badge}>Сохранено</span>}
    error={!ok ? 'Обнаружено расхождение. Проверьте журнал и расчёты.' : report.differentDays.length ?
      'Сохранённые итоги дней расходятся с журналом. Для отчёта использованы исходные записи.' : ''}
    summary={<>
      <div className={s.progress}>Запрошенный период<div><strong>{requested}</strong></div></div>
      <Row label="Закрытые дни">{done}</Row>
      <Row label="Торговых точек">{report.stores.length}</Row>
      <Row label="Записей в журнале">{count(report.entries)}</Row>
      <div className={s.note}><strong>Граница отчёта</strong>
        {report.entries ? 'Записи ' + run.firstSequence + '–' + run.lastConfirmedSequence + '. ' : 'Новых записей нет. '}
        {boundary} {prior}</div>
    </>}
    actions={<>{back}<RunJournal run={run} className={s.stop}>Журнал периода</RunJournal></>}>
    <h2>{reason}</h2>
    <div>Завершено дней — {run.completedDays} из {run.requestedDays}. {run.status !== 'completed' && boundary}
      {prior && <div className={s.mobile}>{prior}</div>}</div>
    <div className={ok && report.operatingProfit >= 0 ? s.result : s.loss}>
      <Row label={partial ? 'Промежуточная прибыль' : 'Операционная прибыль'}>{signed(report.operatingProfit)}</Row>
      <small>{requested} · {report.stores.length === 2 ? '2 магазина' : game.isStore ? 'Магазин' : 'Ларёк'} · {ok ? 'Сверка 5 из 5' : 'Требуется проверка'}</small>
    </div>
    <div className={s.figures}>
      <Row label="Визиты">{count(report.visits)}</Row>
      <Row label="Оплаченные чеки">{count(report.receipts)}</Row>
      <Row label="Без покупки">{count(report.refused)}</Row>
      <Row label="Конверсия">{conversion}</Row>
      <Row label="Поставки">{count(report.supplies)}</Row>
      <Row label="Финансовые операции">{count(report.operations)}</Row>
      <Row label="Записей в журнале">{count(report.entries)}</Row>
    </div>
    <div className={s.links}>
      {(Object.keys(sections) as (keyof typeof sections)[]).map(key =>
        <button key={key} className={layout.secondary} onClick={() => open(key)}>{sections[key]} ›</button>)}
    </div>
    {section && <Sheet title={sections[section]} close={() => open(undefined)}>
      <div className={s.details}>
        {section === 'finance' ? <Finance run={run} report={report} /> :
          section === 'rules' ? <Rules run={run} report={report} /> : <Checks run={run} report={report} />}
      </div>
    </Sheet>}
  </Screen>
}
