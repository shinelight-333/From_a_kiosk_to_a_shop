import { test, expect } from '@playwright/test'
import { button, growKiosk, growStore, observe, seed } from './driver'

for (const [width, height] of [[360,640], [390,844], [1440,900]] as const) {
  test('Р7. От первого чека до двух магазинов · ' + width, async ({ page }) => {
    test.setTimeout(150000)
    const errors: string[] = []
    page.on('pageerror', e => errors.push(e.message))
    await page.setViewportSize({ width, height })
    await observe(page)
    await page.goto('/')
    const click = (name: string) => button(page, name).click()
    const level = (n: number) => page.getByRole('button', { name: new RegExp('^Развитие · Ур. ' + n) })
    const shot = async (label: string) => {
      await page.evaluate(() => document.fonts.ready)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        [...document.querySelectorAll('dialog[open]')].every(el => el.scrollWidth <= el.clientWidth + 1))).toBe(true)
      await page.screenshot({ path: test.info().outputPath(width + '-' + label + '.png') })
    }
    await expect(button(page, 'Начать игру')).toBeVisible()
    await seed(page)
    await click('Начать игру')
    await level(1).click()
    await expect(page.getByRole('dialog')).toContainText('Начинающий торговец')
    await click('К обзору')
    let decorated = false
    const { game, snapshot } = await growKiosk(page, async n => {
      if (decorated || n !== 3) return
      await expect(level(3)).toBeVisible()
      await expect(page.getByLabel('Праздничная гирлянда')).toBeVisible()
      await shot('kiosk')
      decorated = true
    })
    expect(decorated).toBe(true)
    expect(game.earnedOn).toHaveLength(4)
    expect(game.invested).toBe(0)
    await level(4).click()
    if (width < 700) await expect(page.getByText(/Вложить .* · останется/)).toBeInViewport()
    await shot('map')
    await click('Отложить')
    expect(await snapshot()).toEqual(game)

    // Имитируем сохранение Р6 на отдельном origin Playwright. В журнале остаются все документы.
    await page.evaluate(id => new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('KioskToRetailNetworkDB')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        const tx = db.transaction('games', 'readwrite')
        const games = tx.objectStore('games')
        const request = games.get(id)
        request.onsuccess = () => {
          const row = request.result
          delete row.business.earnedOn
          delete row.business.discountFrom
          games.put(row)
        }
        tx.oncomplete = () => { db.close(); resolve() }
        tx.onabort = () => reject(tx.error)
      }
    }), game.gameId)
    await page.reload()
    await level(4).click()
    expect(await snapshot()).toEqual(game)
    await click('Открыть магазин →')
    await page.getByRole('button', { name: /^Вложить/ }).click()
    await expect(page.getByText(/Открытие завтра/)).toBeVisible()
    const pending = await snapshot()
    expect(pending).toMatchObject({ invested: 1000000, earnedOn: game.earnedOn, storeOpeningDay: game.day + 1 })
    await page.reload()
    await expect(level(4)).toBeVisible()
    expect(await snapshot()).toEqual(pending)
    await click('Следующее утро')
    await click('Осмотреть зал')
    await expect(level(5)).toBeVisible()
    const store = await snapshot()
    expect(store.stock.slice(0, 6)).toEqual(game.stock)
    expect(store.stock.slice(6).map(i => i.quantity)).toEqual([0,0,0,0])
    const { run } = await growStore(page, { game: store, snapshot }, true)
    const before = await snapshot()
    expect(before.offers.find(o => o.productId === 'water' && o.minimumQuantity === 1)?.unitPrice).toBe(1940)
    await level(7).click()
    await expect(page.getByRole('dialog').getByText(/оба поставщика дают ещё 3% после оптовой скидки/)).toBeVisible()
    if (width < 700) await expect(page.getByText(/Вложить .* · останется/)).toBeInViewport()
    await shot('network')
    await click('Распределить деньги')
    await click('Поровну')
    await click('Выбрать настройки')
    await page.getByLabel('Скопировать цены магазина № 1').check()
    await page.getByLabel('Скопировать правила магазина № 1').check()
    await click('Проверить открытие')
    expect(await snapshot()).toEqual(before)
    await click('Вложить 15 000 ₽ · открыть завтра')
    await expect(page.getByText('Магазин № 2 · Открытие завтра')).toBeVisible()
    const paid = await snapshot()
    expect(paid).toMatchObject({ earnedOn: before.earnedOn, invested: 2500000, cashBalance: 1000000,
      second: { cashBalance: 1000000, activationDay: before.day + 1, copyPrices: true } })
    await page.reload()
    await expect(level(7)).toBeVisible()
    expect(await snapshot()).toEqual(paid)
    await click('Следующее утро')
    await click('Осмотреть зал')
    const active = await snapshot()
    expect(active.earnedOn).toEqual([...paid.earnedOn, active.day])
    expect(active.automationRules).toHaveLength(2)
    expect(active.automationRules![1]).toMatchObject({ enabled: false, copiedFrom: active.automationRules![0]!.id })
    expect(active.second!.stock.map(i => i.retailPrice)).toEqual(active.stock.map(i => i.retailPrice))
    await run('set_retail_price', { storeId: 'store_002', productId: 'water', price: 3600 }, 'independent')
    expect((await snapshot()).stock).toEqual(active.stock)
    await run('purchase_products', { storeId: 'store_002', items: [{ productId: 'water',
      supplierId: 'city_warehouse', quantity: 15, expectedUnitPrice: 1940 }] }, 'discount')
    await run('enable_automation_rule', { storeId: 'store_002', expectedRevision: (await snapshot()).revision,
      settings: { productId: 'milk', supplierId: 'city_warehouse', threshold: 3, initialTarget: 5,
        cashReserve: 0, wholesaleFallback: 'skip' } }, 'auto')
    const purchases = await snapshot()
    expect(purchases.second!.cashBalance).toBe(active.second!.cashBalance - 15 * 1940 - 5 * 5820)
    expect(purchases.automationRules![0]).toEqual(active.automationRules![0])
    await run('start_trading', {}, 'final')
    await run('finish_trading', {}, 'end')
    await expect(level(8)).toBeVisible()
    const final = await snapshot()
    expect(final.accrued).toBe(140000)
    await page.reload()
    await level(8).click()
    expect(await snapshot()).toEqual(final)
    await page.getByText(/Все уровни и награды/).click()
    await expect(page.getByRole('dialog').getByRole('listitem')).toHaveCount(12)
    await expect(page.getByRole('dialog')).toContainText('Бронзовая звезда')
    await shot('rewards')
    expect(errors).toEqual([])
  })
}
