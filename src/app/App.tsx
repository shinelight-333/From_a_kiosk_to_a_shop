import { useGame } from '@ui/store/morning'
import { SaveScreens } from '@ui/features/settings/SaveScreens'
import { lazy, Suspense } from 'react'
import type { SceneProps } from '@contracts/world'
import { bootstrap, command, history, report, send } from './bootstrap'

const World = lazy(() => import('@world/Scene'))
function Scene(props: SceneProps) {
  return <Suspense fallback={<p role="status">Готовим сцену…</p>}><World {...props} /></Suspense>
}

export function App() {
  const { view, pending, error } = useGame()
  return <SaveScreens key={[view?.sessionId, view?.snapshot?.gameId, view?.snapshot?.phase,
    view?.owner, view?.snapshot?.day].join(':')} view={view} pending={pending} error={error} retry={bootstrap}
    history={history} report={report} send={send} command={command} Scene={Scene} />
}
