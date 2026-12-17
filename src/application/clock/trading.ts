import type { Speed } from '@shared/economy'

export const DAY_MS = 120_000

// Отсчёт от опорной точки исключает накопление ошибок округления на кадрах.
export class TradingClock {
  private anchor = 0
  private start = 0
  private speed: Speed = 1
  running = false

  begin(time: number, speed: Speed, now: number) {
    this.anchor = now
    this.start = time
    this.speed = speed
    this.running = true
  }

  at(now: number) {
    return Math.min(DAY_MS, this.start + Math.floor(Math.max(0, now - this.anchor) * this.speed))
  }
}
