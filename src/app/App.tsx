import { Morning } from '@ui/features/overview/Morning'
import { useMorning } from '@ui/store/morning'
import { bootstrap } from './bootstrap'

export function App() {
  const state = useMorning()
  if (state.status === 'ready') return <Morning snapshot={state.snapshot} />

  return (
    <main className="startup">
      {state.status === 'loading' ? <p role="status">Готовим ларёк…</p> : (
        <>
          <p role="alert">Не удалось загрузить данные ларька.</p>
          <button onClick={bootstrap}>Повторить запуск</button>
        </>
      )}
    </main>
  )
}
