import type { GameSnapshot } from './economy'
import type { Street } from './world'

export type SaveAction = 'open' | 'create_game' | 'save' | 'transfer' | 'restart'

export interface SaveView {
  needsAudit?: boolean
  street: Street
  snapshot: GameSnapshot | null
  savedAt: string
  sessionId: string
  owner: boolean
  pending: boolean
  processed: number
  total: number
  usage: number | null
}

export interface SaveFailure {
  code: string
  message: string
}

export type SaveMessage =
  | { type: 'storage_result', payload: SaveView }
  | { type: 'storage_error', payload: SaveFailure }
  | { type: 'storage_status', payload: string }
