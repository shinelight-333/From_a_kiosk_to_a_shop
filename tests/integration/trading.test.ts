import { expect, it } from 'vitest'
import { TradingClock } from '@application/clock/trading'
import { firstMorning } from '@application/game/first-morning'
import { visibleQueue } from '@worker/street'
import { shorterLane, level } from '@shared/hall'

it('Смена скорости учитывает прежний отрезок и не включает время паузы', () => {
  const clock = new TradingClock()
  clock.begin(0, 1, 150)
  expect(clock.at(30150)).toBe(30000)
  clock.begin(clock.at(30150), 5, 90150)
  expect(clock.at(108149)).toBe(119995)
  expect(clock.at(108150)).toBe(120000)
  expect(clock.at(200000)).toBe(120000)
  clock.begin(7, 2, 1.5)
  expect(clock.at(2.4)).toBe(8)
})

it('Один покупатель у окна и до четырёх ожидающих, следующий приходит после расчёта', () => {
  const game = firstMorning('street', () => 0, () => 0)
  const queue = (ms: number) => visibleQueue({ ...game.progress(), savedAt: '', random: [] }, ms)
  expect(queue(0)).toEqual([])
  game.command('cmd_open', { name: 'start_trading' })
  expect(queue(0)).toHaveLength(1)
  expect(queue(2999).map(v => v.number)).toEqual([1,2,3,4,5])
  expect(() => game.setTime(3000)).toThrow()
  game.serveNext()
  game.setTime(3350)
  expect(queue(3350).map(v => v.number)).toEqual([2,3,4,5,6])
  expect(queue(3350)[4]?.arrives).toBe(3000)
  const paused = game.command('cmd_stop', { name: 'pause_trading' })
  game.command('cmd_speed', { name: 'set_game_speed', speed: 5 })
  expect(game.command('cmd_stop', { name: 'pause_trading' })).toEqual(paused)
  expect(game.snapshot()).toMatchObject({ isPaused:true, speed:5, gameTimeMs:3350 })
  game.command('cmd_go', { name:'resume_trading' })
  expect(game.snapshot().isPaused).toBe(false)
})

it('Назначение кассы с учётом обслуживаемого и уровни наполнения полок', () => {
  expect(shorterLane([1,2])).toBe(0)
  expect(shorterLane([3,3])).toBe(0)
  expect(shorterLane([4,3])).toBe(1)
  expect(shorterLane([4,4])).toBeNull()
  expect([0,1,4,5,9,10,20,21,99].map(level)).toEqual([0,1,1,2,2,3,3,4,4])
})

it('С пропуском кадров и при раннем завершении получаются те же визиты и суммы', () => {
  function run(step: number) {
    const game = firstMorning('plan', () => 0, () => 0)
    game.command('cmd_buy', { name:'purchase_products',items:[
      { productId:'water', supplierId:'city_warehouse', quantity:18, expectedUnitPrice:2000 },
    ] })
    game.command('cmd_open', { name:'start_trading' })
    const plan = game.progress().plan
    let i = 0
    for (let t = step; t <= 120000; t += step) {
      while (plan[i] && plan[i]!.serviceTimeMs <= t) {
        game.serveNext()
        i++
      }
      game.setTime(t)
    }
    game.command('cmd_finish', { name:'finish_trading' })
    return { day: game.snapshot(), events: game.page(0,100) }
  }
  expect(run(350)).toEqual(run(30000))
  expect(run(30000)).toEqual(run(130000))
})
