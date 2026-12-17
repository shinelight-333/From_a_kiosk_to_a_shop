import { create } from 'zustand'
import type { SaveFailure, SaveView } from '@contracts/save'

interface GameState {
  view: SaveView | null
  pending: string
  error: SaveFailure | null
}

export const useGame = create<GameState>(() => ({
  view: null, pending: 'Загрузка игры…', error: null,
}))
