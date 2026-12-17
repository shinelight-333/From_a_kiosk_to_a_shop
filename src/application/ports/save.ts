import type { NetworkMode, StoreActivity } from '@shared/network'
import type { AdaptationState, DemandObservation } from '@domain/adaptation/target'
import type { DailySummary } from '../reconciliation/daily'
import type { Day, Entry } from '../journal/ledger'
import type { CommandResult, Visit, VisitResult } from '@shared/economy'

export interface CommandRecord {
  signature: string
  result: CommandResult
}

export interface Progress {
  adaptationStates?: AdaptationState[]
  day: Day
  plan: Visit[]
  nextVisit: number
  closed: CommandResult | null
}

export interface Archive {
  history: Entry[]
  commands: [string, CommandRecord][]
}

export interface MorningPlan {
  plan: Visit[]
  offers: Day['offers']
  random: RandomState[]
}

export interface Delta {
  simulationResult?: CommandRecord
  adaptationStates?: AdaptationState[]
  demandObservations?: DemandObservation[]
  summary?: DailySummary | undefined
  stores?: (DailySummary | undefined)[]
  morning?: MorningPlan
  day: Day
  nextVisit: number
  closed: CommandResult | null
  entries: Entry[]
  command: CommandRecord | null
}

export interface RandomState {
  streamId: string
  version: string
  initialSeed: number[]
  currentState: number[]
}

export interface SavedGame extends Progress {
  mode?: NetworkMode
  activity?: [StoreActivity, StoreActivity]
  needsAudit?: boolean
  results?: VisitResult[]
  random: RandomState[]
  savedAt: string
}

export class SaveError extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}
