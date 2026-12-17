import { persistentWorker } from './persistence'

const handle = persistentWorker(message => self.postMessage(message))
self.onmessage = ({ data }: MessageEvent<unknown>) => handle(data, reply => self.postMessage(reply))
