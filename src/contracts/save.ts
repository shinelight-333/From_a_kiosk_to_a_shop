import type { NetworkMode, StoreActivity } from '@shared/network'
import type { GameSnapshot } from './economy'
import type { Street } from './world'
import type { ProductId } from '@shared/product'
import type { Phase, SimulationProgress, SupplierId } from '@shared/economy'
import type { PROTOCOL_VERSION } from './worker-messages'
import type { Forecast } from '@shared/replenishment'

export type Feedback = { sequence: number, storeId: string } & (
  { type: 'delivery', supplier: SupplierId, products: ProductId[] } |
  { type: 'decision', id: string, phase: Phase, time: number, product: ProductId, reserve: number,
    evaluation: Forecast, supplyId?: string })

export type SaveAction = NetworkMode | 'open' | 'create_game' | 'save' | 'transfer' | 'restart'

export interface SaveView {
  simulation?: SimulationProgress
  feedback?: Feedback[]
  needsAudit?: boolean
  street: Street
  network?: {
    mode: NetworkMode
    activity: StoreActivity[]
    floors?: Pick<Street, 'queue' | 'secondLane' | 'browsing'>[]
    totals?: number[]
    secondFloor: Pick<Street, 'queue' | 'secondLane' | 'browsing'>
    secondTotal: number
  }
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
  | { type: 'simulation_progress', protocolVersion: typeof PROTOCOL_VERSION, sessionId: string,
      gameId: string, payload: SimulationProgress }
  | { type: 'storage_result', payload: SaveView }
  | { type: 'storage_error', payload: SaveFailure }
  | { type: 'storage_status', payload: string }
