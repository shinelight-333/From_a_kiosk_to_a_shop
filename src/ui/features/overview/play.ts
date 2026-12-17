import type { PeriodReport } from '@shared/finance'
import type { ComponentType } from 'react'
import type { CommandResult, PlayerAction } from '@shared/economy'
import type { AccountRow, SceneProps } from '@contracts/world'

export interface Play {
  report: (start: number, end: number, receive: (report: PeriodReport) => void) => (() => void) | undefined
  history: (day: number, receive: (rows: AccountRow[]) => void) => (() => void) | undefined
  Scene: ComponentType<SceneProps>
  command: (action: PlayerAction, done?: (result: CommandResult) => void) => void
}

const rubles = new Intl.NumberFormat('ru-RU', {
  style: 'currency', currency: 'RUB', minimumFractionDigits: 0, maximumFractionDigits: 2,
})
export const money = (value: number) => rubles.format(value === 0 ? 0 : value / 100)
export const clock = (ms: number) => [Math.floor(ms / 60000), Math.floor(ms / 1000) % 60]
  .map(n => String(n).padStart(2, '0')).join(':')
