import { describe, expect, it } from 'vitest'
import { kopecks } from '@shared/money'
import { costOfSale } from './stock'

describe('П47, П177. Себестоимость строки чека', () => {
  it('округляет половину вверх и полностью списывает последнюю единицу', () => {
    let cost = kopecks(10000)
    const amounts = [3, 2, 1].map(quantity => {
      const amount = costOfSale(cost, quantity, 1)
      cost = kopecks(cost - amount)
      return amount
    })
    expect(amounts).toEqual([3333, 3334, 3333])
    expect(cost).toBe(0)
    expect(costOfSale(kopecks(10000), 3, 2)).toBe(6667)
  })

  it('не теряет копейки на больших промежуточных значениях', () => {
    expect(costOfSale(kopecks(Number.MAX_SAFE_INTEGER), 10, 9)).toBe(8106479329266892)
    expect(() => costOfSale(kopecks(100), 1, 2)).toThrow()
  })
})
