import { departments, shorterLane } from '@shared/hall'
import type { Customer } from '@contracts/world'

export const demoStock = [24, 16, 8, 2, 0, 7, 11, 3, 21, 17]

function guest(number: number, arrives: number): Customer {
  const pair = departments[number % 5]!.ids
  return { number, arrives, service: arrives + 12000,
    requests: number === 42 ? [
      { productId: 'tea', requestedQuantity: 1 }, { productId: 'cookies', requestedQuantity: 2 },
      { productId: 'chocolate', requestedQuantity: 1 },
    ] : pair.slice(0, 1 + number % 2).map(productId => ({ productId, requestedQuantity: number % 3 ? 1 : 2 })) }
}

// Воспроизводим показываемую минуту без обращения к хранилищу ларька.
export function demoLanes(time: number) {
  const lanes: [Customer[], Customer[]] = [[], []]
  let next = 42
  function enter(at: number) {
    const index = shorterLane([lanes[0].length, lanes[1].length])
    if (index !== null) lanes[index].push(guest(next++, at))
  }
  for (let i = 0; i < 5; i++) enter(-1000)
  for (let at = 3000; at <= time; at += 3000) {
    lanes[at % 6000 === 0 ? 1 : 0].shift()
    enter(at)
  }
  const at = (Math.floor(time / 3000) + 1) * 3000
  return { lanes, browsing: [guest(next, at), guest(next+1, at+3000)] }
}
