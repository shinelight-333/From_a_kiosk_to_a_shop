import { useGame } from '@ui/store/morning'
import { SaveScreens } from '@ui/features/settings/SaveScreens'
import { bootstrap, send } from './bootstrap'

export function App() {
  const { view, pending, error } = useGame()
  return <SaveScreens key={[view?.sessionId, view?.snapshot?.gameId, view?.snapshot?.phase,
    view?.owner].join(':')} view={view} pending={pending} error={error} retry={bootstrap} send={send} />
}
