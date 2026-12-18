import { expect, test, type Page } from '@playwright/test'
import { ask, button, growKiosk, growStore, observe, seed } from './driver'
import type { GameSnapshot } from '../../src/contracts/economy'

const name = 'KioskToRetailNetworkDB'
const snapshot = async (page: Page) => (await ask(page, 'get_game_snapshot')).payload as GameSnapshot

// Версии 1 и 2 имеют одинаковые ключи и индексы. Восстанавливаем старый формат
// только в новом контексте Chrome, не меняя базу исходной тестовой партии.
async function copyV1(source: Page, corrupt: boolean) {
  const state = await source.context().storageState({ indexedDB: true })
  const origin = state.origins.find(o => o.origin === new URL(source.url()).origin) as
    typeof state.origins[number] & { indexedDB: { name: string, version: number }[] }
  const db = origin.indexedDB.find(d => d.name === name)!
  expect(db.version).toBe(20) // Dexie хранит номер версии в десятых долях.
  db.version = 10
  const context = await source.context().browser()!.newContext({ storageState: state })
  const page = await context.newPage()
  await page.route('**/r2-copy', route => route.fulfill({ contentType: 'text/html', body: '<title>Р2</title>' }))
  await page.goto(new URL('/r2-copy', source.url()).href)
  await page.evaluate(({ name, corrupt }) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(name, 10)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction(['games', 'receipts', 'activeSessions'], 'readwrite')
      const game = tx.objectStore('games').openCursor()
      game.onsuccess = () => {
        const row = game.result!.value
        row.schemaVersion = 1
        delete row.business.locations
        game.result!.update(row)
      }
      const session = tx.objectStore('activeSessions').openCursor()
      session.onsuccess = () => sessionStorage.setItem('kiosk.tab', session.result!.value.tabId)
      if (corrupt) {
        const receipt = tx.objectStore('receipts').openCursor()
        receipt.onsuccess = () => receipt.result!.update({ ...receipt.result!.value, operationId: 'missing' })
      }
      tx.onabort = () => reject(tx.error)
      tx.oncomplete = () => { db.close(); resolve() }
    }
  }), { name, corrupt })
  await observe(page)
  return page
}

// Отдельно сравниваем номер формата и список. Переподключение меняет сеанс,
// все остальные строки и контрольные точки должны остаться прежними.
async function fingerprint(page: Page) {
  return page.evaluate(async name => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const tables = Array.from(db.objectStoreNames).filter(t => t !== 'activeSessions')
    const tx = db.transaction(tables)
    const records = await Promise.all(tables.map(table => new Promise<unknown[]>((resolve, reject) => {
      const request = tx.objectStore(table).getAll()
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })))
    db.close()
    const game = records[tables.indexOf('games')]![0] as {
      schemaVersion?: number, business: { locations?: { storeId: string, activationDay: number }[] }
    }
    const schema = game.schemaVersion
    const locations = game.business.locations
    delete game.schemaVersion
    delete game.business.locations
    const bytes = new TextEncoder().encode(JSON.stringify([tables, records]))
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
    return { version: db.version, schema, locations, hash }
  }, name)
}

async function migrate(source: Page, label: string, mode: 'rollback' | 'tabs' | 'normal' = 'normal') {
  await test.step(label, async () => {
    const original = await snapshot(source)
    const page = await copyV1(source, mode === 'rollback')
    try {
      const before = await fingerprint(page)
      expect(before).toMatchObject({ version: 10, schema: 1 })
      expect(before.locations).toBeUndefined()
      await page.goto(source.url())
      if (mode === 'rollback') {
        await expect(page.getByRole('alert')).toBeVisible()
        expect(await fingerprint(page)).toEqual(before)
        await expect(button(page, 'Начать игру')).toHaveCount(0)
        return
      }
      const locations = [{ storeId: original.storeId, activationDay: 1 }]
      if (original.second) locations.push({ storeId: original.second.storeId, activationDay: original.second.activationDay })
      for (let load = 0; load < 2; load++) {
        if (load) await page.reload()
        await page.waitForFunction(() => 'currentView' in window || document.querySelector('[role=alert]') !== null)
        await expect(page.locator('main [role=alert] h2').filter({ hasText: 'Игра приостановлена' })).toHaveCount(0)
        expect(await snapshot(page)).toEqual(original)
        expect(await ask(page, 'get_reconciliation')).toMatchObject({ payload: { ok: true } })
        expect(await fingerprint(page)).toEqual({ version: 20, schema: 2, locations, hash: before.hash })
      }
      if (mode === 'tabs') {
        const other = await page.context().newPage()
        await observe(other)
        await other.goto(page.url())
        await expect(other.getByText('Управление в другой вкладке')).toBeVisible()
        expect(await ask(other, 'start_trading', {}, 'cmd_other')).toMatchObject({ payload: { code: 'read_only' } })
        expect(await fingerprint(other)).toEqual(await fingerprint(page))
        expect((await fingerprint(page)).hash).toEqual(before.hash)
      }
    } finally {
      await page.context().close()
    }
  })
}

test('Р2. Перенос копий v1, повторная загрузка, вторая вкладка и откат', async ({ page }) => {
  test.setTimeout(300_000)
  async function start(source: Page) {
    await observe(source)
    await source.goto(page === source ? '/' : page.url())
    await expect(button(source, 'Начать игру')).toBeVisible()
    await seed(source)
    await button(source, 'Начать игру').click()
    await expect(source.getByRole('heading', { name: 'На полках' })).toBeVisible()
  }
  await start(page)
  await migrate(page, 'Ларёк без повторной выдачи капитала', 'tabs')
  const kiosk = await growKiosk(page)
  expect(kiosk.game.paidReceiptCount).toBeGreaterThan(0)
  await migrate(page, 'Неверная ссылка чека отменяет уже начатое обновление', 'rollback')
  const { run, snapshot: current } = await growStore(page, kiosk, true)
  await migrate(page, 'Магазин с личным балансом и фиксированным правилом')
  await run('open_second_store', { expectedRevision: (await current()).revision, amount: 500000,
    copyPrices: true, copyRules: true }, 'second')
  await migrate(page, 'Вечер после стартового перевода')
  await run('next_morning', {}, 'activate')
  await run('save_automation_rule', { storeId: 'store_001', settings: { productId: 'tea', mode: 'adaptive',
    threshold: 1, initialTarget: 3, maximumTarget: 5, supplierId: 'city_warehouse',
    cashReserve: 0, wholesaleFallback: 'city' } }, 'adaptive')
  await migrate(page, 'Две кассы, копия правила и адаптивная цель')
  await page.evaluate(() => {
    const worker = (window as unknown as { gameWorker: Worker }).gameWorker
    worker.addEventListener('message', ({ data }) => {
      if (data.type === 'simulation_progress' && data.payload.processedVisits > 0) {
        Object.assign(window, { served: true })
      }
    })
  })
  const running = ask(page, 'start_simulation', { days: 7, confirmed: true,
    expectedRevision: (await current()).revision }, 'cmd_period')
  await page.waitForFunction(() => 'served' in window)
  await ask(page, 'stop_simulation', { simulationId: 'cmd_period' }, 'cmd_stop')
  await running
  await expect(page.getByText('Симуляция на паузе')).toBeVisible()
  await migrate(page, 'Остаток симуляции и обработанные визиты')

  const browser = page.context().browser()!
  const debt = await browser.newPage()
  await start(debt)
  await ask(debt, 'purchase_products', { items: [{ productId: 'bread', quantity: 333,
    supplierId: 'city_warehouse', expectedUnitPrice: 3000 }] }, 'cmd_buy')
  await ask(debt, 'set_retail_price', { productId: 'bread', price: 6000 }, 'cmd_price')
  await ask(debt, 'start_trading', {}, 'cmd_trade')
  await ask(debt, 'finish_trading', {}, 'cmd_finish')
  expect((await snapshot(debt)).maintenanceDebt).toBe(24000)
  await migrate(debt, 'Неоплаченное содержание')
  await debt.close()

  const recovery = await browser.newPage()
  await start(recovery)
  await ask(recovery, 'start_simulation', { days: 40, confirmed: true,
    expectedRevision: (await snapshot(recovery)).revision }, 'cmd_empty')
  expect((await snapshot(recovery)).bankrupt).toBe(true)
  await ask(recovery, 'accept_consignment', {}, 'cmd_accept')
  expect((await snapshot(recovery)).recovery?.grace).toBe(2)
  await migrate(recovery, 'Активная партия под реализацию и льготные дни')
  await recovery.close()
})
