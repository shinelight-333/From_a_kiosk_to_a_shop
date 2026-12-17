import { firstMorning } from '@application/game/first-morning'
import { randomStream } from '@infrastructure/random/xoshiro'
import { createHandler } from './message-handler'

const attendance = randomStream()
const customers = randomStream()
const game = firstMorning('game_' + crypto.randomUUID(), attendance.draw, customers.draw)
const handle = createHandler(game, crypto.randomUUID())

self.onmessage = ({ data }: MessageEvent<unknown>) => {
  self.postMessage(handle(data))
}
