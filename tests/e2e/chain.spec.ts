import { test, expect, type Page } from '@playwright/test'
import { ask, button, growKiosk, observe, seed } from './driver'

// Только в изолированной тестовой базе. Ускоряем ранние продажи крупными заказами,
// оставляя настоящие команды, движения запасов, вложения и журнал. Последний день штатный.
async function prepareChain(page: Page, id: string) {
  await page.evaluate(async gameId => {
    const moduleAt = (path: string) => import('/src/' + path + '.ts')
    const { database } = await moduleAt('infrastructure/storage/database')
    const { readArchive, writeDelta } = await moduleAt('infrastructure/storage/records')
    const { load } = await moduleAt('infrastructure/storage/load')
    const { restoreKiosk } = await moduleAt('application/game/kiosk')
    const { prepareMorning } = await moduleAt('infrastructure/random/morning')
    const db = database(() => { throw Error('Для теста нужна новая база') })
    await db.open()
    let save = await load(db, gameId)
    const game = restoreKiosk(save, await readArchive(db, gameId))
    let order = 0
    const run = async (name: string, fields = {}, morning?: { random: unknown[] }) => {
      const key = 'cmd_fixture_' + ++order
      const after = game.lastEventSequence()
      const action = { name, ...fields }
      const result = game.command(key, action, morning)
      if (result.status !== 'accepted') throw Error(name + ' · ' + result.reason)
      const delta = game.delta(after, key)
      if (morning) delta.morning = morning
      await db.transaction('rw', db.tables, () => writeDelta(db, delta, save.savedAt, save))
      save = { ...save, ...game.progress(), random: morning?.random ?? save.random }
    }
    await run('upgrade_to_store', { expectedRevision: save.day.revision })
    for (let i = 0; i < 12 && game.snapshot().upgrade.profit < 110000000; i++) {
      const morning = prepareMorning(save)
      const price = morning.offers[0].unitPrice
      const quantity = Math.floor(save.day.cashBalance / price)
      morning.plan = [{ ...morning.plan[0], requests: [{ productId: 'water', requestedQuantity: quantity, maxUnitPrice: 4000 }] }]
      await run('next_morning', {}, morning)
      if (i === 0) await run('set_retail_price', { productId: 'water', price: 4000 })
      await run('purchase_products', { items: [{ productId: 'water', quantity, expectedUnitPrice: price, supplierId: 'city_warehouse' }] })
      await run('start_trading')
      await run('finish_trading')
    }
    await run('open_second_store', { amount: 1500000, expectedRevision: save.day.revision, copyPrices: false })
    await run('next_morning', {}, prepareMorning(save))
    await run('save_automation_rule', { storeId: 'store_002', settings: { productId: 'milk',
      threshold: 2, initialTarget: 8, cashReserve: 0, supplierId: 'city_warehouse', wholesaleFallback: 'skip' } })
    await run('start_trading')
    await run('finish_trading')
    if (!game.reconciliation().ok) throw Error('Не сошлась исходная партия')
    db.close()
  }, id)
  await page.reload()
}

for (const [width, height] of [[360,640], [390,844], [1440,900]] as const) {
  test('Р8. Открытия, кассы, победа и свободная игра · ' + width, async ({ page }) => {
    test.setTimeout(120000)
    page.setDefaultTimeout(10000)
    const errors: string[] = []
    page.on('pageerror', e => errors.push(e.message))
    await page.setViewportSize({ width, height })
    await observe(page)
    await page.goto('/')
    const click = (name: string) => button(page, name).click({ timeout: 10000 })
    const level = (n: number) => page.getByRole('button', { name: new RegExp('^Развитие · Ур. ' + n) })
    async function shot(label: string) {
      await page.evaluate(() => document.fonts.ready)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        [...document.querySelectorAll('dialog[open]')].every(el => el.scrollWidth <= el.clientWidth + 1))).toBe(true)
      await page.screenshot({ path: test.info().outputPath(width + '-' + label + '.png') })
    }
    await expect(button(page, 'Начать игру')).toBeVisible()
    await seed(page)
    await click('Начать игру')
    await expect(level(1)).toBeVisible()
    const { game, snapshot } = await growKiosk(page)
    await prepareChain(page, game.gameId)
    for (const n of [3, 4, 5]) {
      await expect(level(n + 6)).toBeVisible({ timeout: 12000 })
      const before = await snapshot()
      await level(n + 6).click()
      await click('Распределить деньги')
      await page.getByLabel('Образец настроек').selectOption('store_002')
      await page.getByLabel('Скопировать цены').check()
      await page.getByLabel('Скопировать правила').check()
      const field = page.getByLabel('Остаток № ' + n)
      await field.fill('4999,99')
      await expect(button(page, 'Проверить открытие')).toBeDisabled()
      await click('Авторасчёт')
      await click('Проверить открытие')
      if (n === 3) await shot('opening')
      expect(await snapshot()).toEqual(before)
      await page.getByRole('button', { name: /^Вложить/ }).click()
      await expect(page.getByText(/открытие в день/)).toBeVisible()
      const paid = await snapshot()
      expect(paid.others).toHaveLength(n - 2)
      expect(paid.earnedOn).toEqual(before.earnedOn)
      await page.reload()
      await expect(level(n + 6)).toBeVisible()
      expect(await snapshot()).toEqual(paid)
      await click('Следующее утро')
      if (n < 5) {
        await expect(page.getByLabel('Выбрать магазин')).toBeVisible()
        await ask(page, 'start_trading', {}, 'cmd_trade_' + n)
        await ask(page, 'finish_trading', {}, 'cmd_close_' + n)
      }
    }
    const victory = page.getByRole('dialog', { name: 'Миллионер!' })
    await expect(victory).toBeVisible()
    await shot('victory')
    if (width === 390) {
      await victory.getByRole('button', { name: 'Новая игра' }).click()
      await expect(button(page, 'Начать заново')).toBeVisible()
      await click('Отмена')
    } else await click('Продолжить игру')
    const won = await snapshot()
    expect(won.earnedOn).toHaveLength(12)
    expect(won.invested).toBe(37500000)
    expect(won.automationRules).toHaveLength(4)
    await page.reload()
    await expect(page.getByLabel('Выбрать магазин')).toBeVisible()
    await expect(victory).not.toBeVisible()
    expect(await snapshot()).toEqual(won)
    const board = page.getByRole('region', { name: 'Обзор сети' })
    await expect(board.getByRole('button', { name: /^Карта ·/ })).toHaveCount(5)
    await expect(board.getByRole('button', { name: /^Карта .*Нет товара/ })).toHaveCount(5)
    await board.scrollIntoViewIfNeeded()
    await page.evaluate(() => window.scrollTo(0, 0))
    await shot('map')
    await board.getByRole('button', { name: /^Карта · Магазин № 4/ }).click()
    await expect(page.getByLabel('Выбрать магазин')).toHaveValue('store_004')
    await click('Сеть')
    await click('Перейти · Магазин № 4')
    await expect(page.getByLabel('Выбрать магазин')).toHaveValue('store_004')
    await click('Сеть')
    await click('Перевод между магазинами')
    await page.getByRole('combobox', { name: 'Отправитель' }).selectOption('3')
    await page.getByRole('combobox', { name: 'Получатель' }).selectOption('4')
    await page.getByLabel('Сумма перевода, ₽').fill('12,34')
    await page.getByRole('button', { name: /^Перевести .*из № 4 в № 5/ }).click()
    await click('Готово')
    const moved = await snapshot()
    expect(moved.others![2]!.cashBalance).toBe(won.others![2]!.cashBalance + 1234)
    const rules = await ask(page, 'edit_automation_rules', { expectedRevision: moved.revision,
      edit: { action: 'enable', scope: 'common', stores: [1,2,3,4,5].map(i => 'store_00' + i),
        products: moved.stock.map(i => i.id), patch: { threshold: 1, initialTarget: 3, cashReserve: 0 } } }, 'cmd_rules50')
    expect(rules).toMatchObject({ payload: { commandResult: { status: 'accepted' } } })
    expect((await snapshot()).automationRules).toHaveLength(50)
    await page.reload()
    await expect(page.getByLabel('Выбрать магазин')).toBeVisible()
    expect((await snapshot()).victory).toEqual(won.victory)
    await expect(board.getByRole('button', { name: /^Карта .*Мало товара/ })).toHaveCount(5)
    await expect(victory).not.toBeVisible()
    const active = await snapshot()
    const raise = await ask(page, 'edit_automation_rules', { expectedRevision: active.revision,
      edit: { action: 'enable', scope: 'common', stores: ['store_001'],
        products: active.stock.map(i => i.id), patch: { threshold: 4, initialTarget: 5 } } }, 'cmd_restock')
    expect(raise).toMatchObject({ payload: { commandResult: { status: 'accepted' } } })
    await expect(board.getByRole('button', { name: /^Карта .*Ожидается поставка/ })).toHaveCount(1)
    await page.reload()
    await expect(board.getByRole('button', { name: /^Карта .*Всё в порядке/ })).toHaveCount(1)
    await shot('stocked')
    expect(await ask(page, 'get_reconciliation')).toMatchObject({ payload: { ok: true } })
    expect(errors).toEqual([])
  })
}
