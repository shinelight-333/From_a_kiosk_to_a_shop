import { planVisits } from '@domain/customers/visits'
import { createKiosk } from './kiosk'

type Draw = (count: number) => number

export function firstMorning(gameId: string, attendance: Draw, customers: Draw) {
  return createKiosk(gameId, planVisits(attendance, customers))
}
