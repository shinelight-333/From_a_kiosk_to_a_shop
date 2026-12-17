import { requestMorning } from '@ui/bridge/worker-client'
import { useMorning } from '@ui/store/morning'

let dispose: (() => void) | undefined

export function bootstrap() {
  dispose?.()
  useMorning.setState({ status: 'loading' }, true)

  let worker: Worker | undefined
  try {
    worker = new Worker(new URL('../worker/game.worker.ts', import.meta.url), { type: 'module' })
    const detach = requestMorning(worker, snapshot => {
      if (snapshot) {
        useMorning.setState({ status: 'ready', snapshot }, true)
      } else {
        worker?.terminate()
        useMorning.setState({ status: 'error' }, true)
      }
    })
    dispose = () => {
      detach()
      worker?.terminate()
    }
  } catch {
    worker?.terminate()
    useMorning.setState({ status: 'error' }, true)
  }
}

if (import.meta.hot) import.meta.hot.dispose(() => dispose?.())
