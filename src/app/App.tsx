import { useGame } from '@ui/store/morning'
import { SaveScreens } from '@ui/features/settings/SaveScreens'
import { lazy, Suspense } from 'react'
import type { SceneProps } from '@contracts/world'
import { JournalContext } from '@ui/features/journal/Journal'
import { ResetContext } from '@ui/features/automation/AdaptationHistory'
import { bootstrap, command, history, report, send, journal } from './bootstrap'

const World = lazy(() => import('@world/Scene'))
function Scene(props: SceneProps) {
  return <Suspense fallback={<p role="status">Готовим сцену…</p>}><World {...props} /></Suspense>
}

export function App() {
  const { view, pending, error } = useGame()
  const key = [view?.sessionId, view?.snapshot?.gameId, view?.snapshot?.phase,
    view?.owner, view?.snapshot?.day].join(':')
  return <JournalContext.Provider value={journal}>
    <ResetContext.Provider value={view?.owner && !view.pending && !pending && !error ? command : undefined}>
      <SaveScreens key={key} view={view} pending={pending} error={error} retry={bootstrap}
        history={history} report={report} send={send} command={command} Scene={Scene} />
    </ResetContext.Provider>
  </JournalContext.Provider>
}
