import { create } from 'zustand'
import type { MorningSnapshot } from '@contracts/worker-messages'

type MorningState =
  | { status: 'loading' | 'error' }
  | { status: 'ready', snapshot: MorningSnapshot }

export const useMorning = create<MorningState>(() => ({ status: 'loading' }))
