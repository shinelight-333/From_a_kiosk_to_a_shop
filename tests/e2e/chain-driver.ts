import type { Page } from '@playwright/test'

// Только в изолированной тестовой базе. Ускоряем ранние продажи крупными заказами,
// оставляя настоящие команды, движения запасов, вложения и журнал. Последний день штатный.
export async function prepareChain(page: Page, id: string, fifthPending = false, legacy = false) {
  await page.evaluate(async ({ gameId, fifthPending, legacy }) => {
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
    // Состояние Р8 до появления параметров ожидания и пояснений в маршрутах.
    const schedule = () => {
      if (!legacy) return prepareMorning(save)
      const morning = prepareMorning({ ...save, day: { ...save.day, waiting: undefined } })
      for (const visit of morning.plan) if (visit.route) delete visit.route.choice
      return morning
    }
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
      const morning = schedule()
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
    await run('next_morning', {}, schedule())
    await run('save_automation_rule', { storeId: 'store_002', settings: { productId: 'milk',
      threshold: 2, initialTarget: 8, cashReserve: 0, supplierId: 'city_warehouse', wholesaleFallback: 'skip' } })
    await run('start_trading')
    await run('finish_trading')
    if (fifthPending) {
      const { distribution, working } = await moduleAt('shared/network')
      for (const n of [3, 4, 5]) {
        const points = [save.day, ...working(save.day)]
        const { balances } = distribution(points.map(p => p.cashBalance))
        await run('expand_network', { expectedRevision: save.day.revision, balances,
          sourceStoreId: 'store_002', copyPrices: false, copyRules: true })
        if (n === 5) break
        await run('next_morning', {}, schedule())
        await run('start_trading')
        await run('finish_trading')
      }
    }
    if (!game.reconciliation().ok) throw Error('Не сошлась исходная партия')
    if (legacy) await db.table('games').update(gameId, { 'business.waiting': undefined })
    db.close()
  }, { gameId: id, fifthPending, legacy })
  await page.reload()
}
