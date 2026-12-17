import type { ProductId } from './product'
import type { Forecast } from './replenishment'
import type { DemandDay } from './target'
import type { RunReport } from './simulation-report'

export const decisions = {
  order: 'Заказ проведён', threshold: 'Условие не выполнено', minimum: 'Меньше оптового минимума',
  cash: 'Недостаточно денег с учётом резерва', loss: 'Риск убытка', range: 'Слишком большая сумма',
} satisfies Record<Forecast['result'], string>
export const levels = { info: 'Информация', warning: 'Предупреждение', critical: 'Критическое событие' }
export const modes = { normal: 'Обычная игра', simulation: 'Массовая симуляция' }

export const views = {
  all: 'Все записи', finance: 'Финансы', sales: 'Продажи', purchases: 'Закупки', expenses: 'Расходы',
  transfers: 'Переводы', withdrawals: 'Вывод средств', development: 'Развитие', automation: 'Автоматизация',
  adaptation: 'Адаптация', recovery: 'Восстановление', warnings: 'Отказы и предупреждения',
} as const

export const sources = { player: 'Игрок', system: 'Система', customer: 'Покупатель', automation: 'Автозакупка' }
export const titles = {
  adaptation_calculated: 'Расчёт спроса',
  adaptation_reset: 'Сброс адаптации',
  rule_deleted: 'Удаление автозакупки',
  rule_checked: 'Проверка автозакупки',
  rule_saved: 'Настройка автозакупки',
  initial_capital: 'Стартовый капитал', purchase: 'Закупка', sale: 'Продажа',
  maintenance_accrual: 'Начисление', maintenance_payment: 'Оплата содержания',
  transfer_out: 'Списание по переводу', transfer_in: 'Зачисление по переводу',
  opening_transfer_out: 'Перевод во второй магазин', opening_transfer_in: 'Стартовая касса второго магазина',
  network_created: 'Открытие сети',
  development_investment: 'Вложение в магазин', store_upgraded: 'Открытие магазина',
  withdrawal: 'Вывод средств', supplier_payment: 'Выплата поставщику',
  consignment_received: 'Приём партии', consignment_returned: 'Возврат партии',
  visit_refused: 'Без покупки', command_refused: 'Действие отклонено',
  price_changed: 'Изменение цены', consignment_price_changed: 'Цена партии',
  trading_started: 'Начало торговли', day_closed: 'Завершение дня', morning_opened: 'Начало дня',
  waiting_completed: 'Ожидание завершено', recovery_completed: 'Бизнес восстановлен',
}

export interface Period { start: number, end: number, through: number }
export interface Selection extends Period {
  firstSequence?: number
  storeId?: string
  view: keyof typeof views
  text: string
  products: ProductId[]
  sources: (keyof typeof sources)[]
  types: (keyof typeof titles)[]
  results?: (keyof typeof decisions)[]
  checksOnly?: boolean
  levels?: (keyof typeof levels)[]
  modes?: (keyof typeof modes)[]
  kind: 'any' | 'operation' | 'event'
}

export type JournalRequest =
  | { name: 'simulation_report', simulationId: string, through: number }
  | { name: 'get_adaptation_history', storeId: string, productId: ProductId, beforeDay: number }
  | { name: 'journal_page', filter: Selection, before: number, limit: number }
  | { name: 'journal_totals', filter: Selection, before: number }
  | { name: 'journal_card', id: string, through: number }
  | ({ name: 'audit_period' } & Period)

export interface JournalRow {
  observations?: DemandDay[]
  level: keyof typeof levels
  mode: keyof typeof modes
  storeId: string
  id: string
  number: number
  operation?: number
  type: keyof typeof titles
  source: keyof typeof sources
  day: number
  phase: 'morning' | 'trading' | 'evening'
  time: number
  label: string
  delta?: number
}

export interface JournalCard {
  row: JournalRow
  group: JournalRow[]
  trigger?: JournalRow
  checks?: { id: string, product: ProductId, before: number, paid: number, reserve: number,
    missing: number, result: string }[]
  cash?: [number, number]
  debt?: [number, number]
  facts: [string, string][]
  lines: { product: ProductId, quantity: number, price: number, before: number, after: number,
    batch: boolean, facts: [string, string][] }[]
  requests: { product: ProductId, requested: number, sold: number, limit: number, reason: string,
    offers: { batch: boolean, available: number, price: number }[] }[]
}

export interface Totals {
  checks: number
  orders: number
  skipped: number
  orderedCost: number
  count: number
  documents: number
  incoming: number
  outgoing: number
  units: number
  amount: number
  bought: number
  purchaseCost: number
  receipts: number
  revenue: number
  periodRevenue: number
}

export interface Check {
  name: string
  expected: number
  actual: number | null
  units?: boolean
}
export interface Audit extends Period {
  status: 'verified' | 'restored' | 'mismatch'
  checks: Check[]
  inventory: Check[]
  first: JournalRow | null
  issues: string[]
  differentDays?: number[]
  openingCash: number
  change: number
}

export interface JournalReplies {
  simulation_report: { report: RunReport | null }
  get_adaptation_history: { rows: (DemandDay & { eligible: boolean, isRecoveryDay: boolean })[], next: number | null }
  journal_page: { rows: JournalRow[], next: number | null }
  journal_totals: { totals: Totals, next: number | null }
  journal_card: { card: JournalCard | null }
  audit_period: Audit
}

export type ReadJournal = <Q extends JournalRequest>(request: Q,
  receive: (value: JournalReplies[Q['name']]) => void) => (() => void) | undefined
