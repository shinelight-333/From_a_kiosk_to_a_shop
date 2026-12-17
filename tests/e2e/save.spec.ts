import { test, expect, type Page } from '@playwright/test'

// Используем настоящий Worker приложения без отладочного API в рабочей сборке.
async function observe(page: Page) {
  await page.addInitScript(() => {
    const Native = window.Worker
    window.Worker = class extends Native {
      constructor(url: URL | string, options?: WorkerOptions) {
        super(url, options)
        Object.assign(window, { gameWorker: this })
        this.addEventListener('message', ({ data }) => {
          if (data.type === 'storage_result') Object.assign(window, { currentView: data.payload })
        })
      }
    }
  })
}

async function ask(page: Page, name: string, fields = {}, commandId?: string) {
  return page.evaluate(({ name, fields, commandId }) => new Promise<Record<string, unknown>>(resolve => {
    const { gameWorker: worker, currentView } = window as unknown as {
      gameWorker: Worker, currentView: { sessionId: string, snapshot: { gameId: string } }
    }
    const requestId = crypto.randomUUID()
    function receive({ data }: MessageEvent) {
      if (data.requestId === requestId) {
        worker.removeEventListener('message', receive)
        resolve(data)
      }
    }
    worker.addEventListener('message', receive)
    worker.postMessage({ type: commandId ? 'command' : 'query', protocolVersion: 1,
      messageId: crypto.randomUUID(), requestId, gameId: currentView.snapshot.gameId,
      sessionId: currentView.sessionId, commandId, payload: { name, ...fields } })
  }), { name, fields, commandId })
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const cart = { items: [
  { productId: 'bread', quantity: 10, supplierId: 'city_warehouse', expectedUnitPrice: 3000 },
  { productId: 'milk', quantity: 30, supplierId: 'wholesale_market', expectedUnitPrice: 5400 },
] }

async function reviewCart(page: Page) {
  if (test.info().project.name === 'mobile') {
    await page.getByRole('button', { name: /Проверить заказ/ }).click()
  }
  return page.getByRole('button', { name: /^Купить за/ })
}

async function morning(page: Page) {
  await expect(page.getByRole('heading', { name: 'На полках' })).toBeVisible()
}

async function screen(page: Page, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const viewportOnly = name.endsWith('19-7') || ['shop18-7', 'recipient18-7', 'confirm18-7', 'progress18', 'confirm18', 'welcome18'].includes(name) ||
    name.endsWith('18-5') || name.endsWith('18-4') || name.endsWith('18-3') || name.endsWith('18-2') ||
    name.endsWith('17') || ['catalog16', 'period16', 'withdraw16', 'personal16'].includes(name)
  await page.screenshot({ path: test.info().outputPath(name + '.png'), fullPage: !viewportOnly })
}

test.beforeEach(async ({ page }) => {
  await observe(page)
  await page.goto('/')
  await expect(button(page, 'Начать игру')).toBeVisible()
})

test('П239–П241, П244, П270–П271. Старт, корзина, журнал и новая игра', async ({ page }) => {
  await screen(page, 'start')
  await button(page, 'Начать игру').click()
  await morning(page)
  const initial = await ask(page, 'get_game_snapshot')
  expect(initial.payload).toMatchObject({ cashBalance: 1000000, lastOperationSequence: 1 })
  expect(await ask(page, 'update_purchase_cart', cart, 'cmd_cart')).toMatchObject({ type: 'commit_batch' })
  await page.reload()
  await morning(page)
  expect(await ask(page, 'get_game_snapshot')).toMatchObject({ gameId: initial.gameId,
    payload: { ...initial.payload as object, cart: cart.items, revision: 2 } })
  expect(await ask(page, 'purchase_products', cart, 'cmd_buy')).toMatchObject({ type: 'commit_batch' })
  await page.getByRole('button', { name: /Сохранено/ }).click()
  await screen(page, 'save')
  await button(page, 'Сохранить').click()
  await expect(button(page, 'Сохранить')).toBeEnabled()
  await page.reload()
  await morning(page)
  expect(await ask(page, 'purchase_products', cart, 'cmd_buy')).toMatchObject({ type: 'command_result' })
  expect(await ask(page, 'get_game_snapshot')).toMatchObject({ payload: { cashBalance: 808000,
    lastOperationSequence: 3, cart: [], stock: expect.arrayContaining([expect.objectContaining({
      id: 'milk', quantity: 30, ownedTotalCost: 162000 })]) } })
  expect(await ask(page, 'get_reconciliation')).toMatchObject({ payload: { ok: true } })
  await page.getByRole('button', { name: /Сохранено/ }).click()
  await button(page, 'Новая игра').click()
  await button(page, 'Отмена').click()
  expect((await ask(page, 'get_game_snapshot')).gameId).toBe(initial.gameId)
  await button(page, 'Новая игра').click()
  await button(page, 'Начать заново').click()
  await morning(page)
  await page.reload()
  await morning(page)
  const next = await ask(page, 'get_game_snapshot')
  expect(next.gameId).not.toBe(initial.gameId)
  expect(next.payload).toMatchObject({ cashBalance: 1000000, lastOperationSequence: 1 })
})

test('П249, П251. Торговля на паузе и возврат к закрытому вечеру', async ({ page }) => {
  await button(page, 'Начать игру').click()
  await morning(page)
  await ask(page, 'purchase_products', cart, 'cmd_buy')
  await ask(page, 'start_trading', {}, 'cmd_open')
  await page.reload()
  await expect(page.getByText('Торговля на паузе')).toBeVisible()
  await screen(page, 'pause')
  await page.getByRole('button', { name: /Продолжить торговлю/ }).click()
  await button(page, 'Завершить день').click()
  await button(page, 'Подтвердить завершение').click()
  await expect(page.getByRole('heading', { name: 'Итоги дня' })).toBeVisible()
  const evening = await ask(page, 'get_game_snapshot')
  expect(evening.payload).toMatchObject({ phase: 'evening', accrued: 25000 })
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Итоги дня' })).toBeVisible()
  await ask(page, 'finish_trading', {}, 'cmd_close_again')
  const restored = await ask(page, 'get_game_snapshot')
  expect(restored.revision).toBe(evening.revision)
  expect(restored.payload).toEqual(evening.payload)
  expect(await ask(page, 'get_reconciliation')).toMatchObject({ payload: { ok: true } })
})

test('П262–П265. Передача права записи между вкладками', async ({ page, context }) => {
  await button(page, 'Начать игру').click()
  await morning(page)
  const other = await context.newPage()
  await observe(other)
  await other.goto('/')
  await expect(button(other, 'Перенести управление')).toBeVisible()
  await screen(other, 'viewer')
  expect(await ask(other, 'purchase_products', cart, 'cmd_buy')).toMatchObject({ payload: { code: 'read_only' } })
  await button(other, 'Перенести управление').click()
  await morning(other)
  await expect(button(page, 'Перенести управление')).toBeVisible()
  expect(await ask(page, 'purchase_products', cart, 'cmd_buy')).toMatchObject({ payload: { code: 'read_only' } })
  expect(await ask(other, 'purchase_products', cart, 'cmd_buy')).toMatchObject({ type: 'commit_batch' })
  await other.close()
  await button(page, 'Перенести управление').click()
  await morning(page)
  expect(await ask(page, 'get_game_snapshot')).toMatchObject({ payload: { cashBalance: 808000 } })
})

test('П267. Повреждение пустого запаса блокирует перезапись', async ({ page }) => {
  await button(page, 'Начать игру').click()
  await morning(page)
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('KioskToRetailNetworkDB')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('stockPositions', 'readwrite')
      const cursor = tx.objectStore('stockPositions').openCursor()
      cursor.onsuccess = () => cursor.result!.update({ ...cursor.result!.value, ownedTotalCost: 1 })
      tx.oncomplete = () => { db.close(); resolve() }
    }
  }))
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('остаток')
  await expect(button(page, 'Начать игру')).toHaveCount(0)
  await button(page, 'Повторить загрузку').click()
  await expect(page.getByRole('alert')).toContainText('остаток')
})

test('П268. Ошибка записи второй поставки отменяет всю корзину', async ({ page }) => {
  await button(page, 'Начать игру').click()
  await morning(page)
  await page.workers()[0]!.evaluate(() => {
    const add = IDBObjectStore.prototype.add
    let remaining = 2
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'supplies' && --remaining === 0) {
        throw new DOMException('Test quota', 'QuotaExceededError')
      }
      return add.apply(this, args)
    }
  })
  expect(await ask(page, 'purchase_products', cart, 'cmd_order')).toMatchObject({ type: 'error' })
  await expect(page.getByRole('heading', { name: 'Недостаточно места' })).toBeVisible()
  await button(page, 'Повторить загрузку').click()
  await morning(page)
  expect(await ask(page, 'get_game_snapshot')).toMatchObject({ payload: {
    cashBalance: 1000000, lastOperationSequence: 1, supplyCount: 0 } })
  expect((await ask(page, 'get_command_result', { id: 'cmd_order' })).payload).toBeNull()
  expect(await ask(page, 'purchase_products', cart, 'cmd_order')).toMatchObject({ type: 'commit_batch' })
  expect(await ask(page, 'get_game_snapshot')).toMatchObject({ payload: { cashBalance: 808000 } })
  expect(await ask(page, 'get_reconciliation')).toMatchObject({ payload: { ok: true } })
})

test('П249. После сбоя в середине торговли уже проведённые визиты не повторяются', async ({ page }) => {
  await button(page, 'Начать игру').click()
  await morning(page)
  await ask(page, 'purchase_products', cart, 'cmd_buy')
  await ask(page, 'start_trading', {}, 'cmd_open')
  await page.workers()[0]!.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'storeDayStates' && args[0].nextVisit === 14) {
        throw new DOMException('Test quota', 'QuotaExceededError')
      }
      return put.apply(this, args)
    }
  })
  expect(await ask(page, 'finish_trading', {}, 'cmd_close')).toMatchObject({ type: 'error' })
  await page.reload()
  await expect(page.getByText(/^13 из /)).toBeVisible()
  await ask(page, 'finish_trading', {}, 'cmd_close')
  await expect(page.getByRole('heading', { name: 'Итоги дня' })).toBeVisible()
  expect(await ask(page, 'get_reconciliation')).toMatchObject({ payload: { ok: true } })
})

async function seed(page: Page) {
  // Фиксируем зерно только в Worker этой изолированной игры до создания первого утра.
  await page.workers()[0]!.evaluate(() => {
    const fill = crypto.getRandomValues.bind(crypto)
    crypto.getRandomValues = function <T extends ArrayBufferView<ArrayBuffer>>(array: T): T {
      if (array instanceof Uint32Array && array.length === 4) {
        array.set([5, 6, 7, 8])
        return array
      }
      return fill(array)
    }
  })
}

test('П64, П251. Вывод и достижение остаются после перезагрузки', async ({ page }) => {
  await seed(page)
  await button(page, 'Начать игру').click()
  await morning(page)
  const prices = { water: 2000, bread: 3000, cookies: 4500, juice: 5500, milk: 6000, eggs: 9000 }
  const items = Object.entries(prices).map(([productId, expectedUnitPrice]) =>
    ({ productId, expectedUnitPrice, quantity: 20, supplierId: 'city_warehouse' }))
  await ask(page, 'purchase_products', { items }, 'cmd_buy')
  await ask(page, 'start_trading', {}, 'cmd_open')
  await ask(page, 'finish_trading', {}, 'cmd_close')
  await ask(page, 'withdraw_money', { amount: 1 }, 'cmd_draw')
  const before = await ask(page, 'get_game_snapshot')
  expect(before.payload).toMatchObject({ personalBalance: 1, achievements: [{ code: 'first_withdrawal' }] })
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Итоги дня' })).toBeVisible()
  expect(await ask(page, 'withdraw_money', { amount: 1 }, 'cmd_draw')).toMatchObject({ type: 'command_result' })
  expect((await ask(page, 'get_game_snapshot')).payload).toEqual(before.payload)
  expect(await ask(page, 'get_reconciliation')).toMatchObject({ payload: { ok: true } })
})

test('П269. Несовместимый формат не заменяется пустой игрой', async ({ page }) => {
  await button(page, 'Начать игру').click()
  await morning(page)
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('KioskToRetailNetworkDB')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('games', 'readwrite')
      const cursor = tx.objectStore('games').openCursor()
      cursor.onsuccess = () => cursor.result!.update({ ...cursor.result!.value, schemaVersion: 999 })
      tx.oncomplete = () => { db.close(); resolve() }
    }
  }))
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Версии не совпадают' })).toBeVisible()
  await expect(button(page, 'Начать игру')).toHaveCount(0)
  await screen(page, 'version')
})

test('Мир. Зал, закупка, очередь, продажи, пауза и завершение', async ({ page }) => {
  const click = (name: string) => button(page, name).click()
  const canvas = page.locator('canvas')
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await seed(page)
  async function tap(x: number, y: number) {
    const box = (await canvas.boundingBox())!
    await canvas.click({ position: { x: x * box.width / 940, y: y * box.height / 600 } })
  }
  await click('Начать игру')
  await expect(canvas).toBeVisible({ timeout: 12000 })
  const before = await ask(page, 'get_game_snapshot')
  await click('Демо магазина')
  await expect(canvas).toBeVisible()
  await click('Пауза')
  await expect(button(page, 'Продолжить')).toBeVisible()
  await screen(page, 'hall')
  await tap(471,130)
  await expect(page.getByRole('dialog')).toContainText('→ Молочные')
  await expect(page.getByRole('dialog')).toContainText('Нет товара')
  await click('Закрыть')
  await click('К ларьку')
  await expect(canvas).toBeVisible()
  expect((await ask(page, 'get_game_snapshot')).payload).toEqual(before.payload)
  await tap(310,275)
  await click('Городской склад · Вода')
  await page.getByRole('textbox', { name: 'Вода' }).fill('999')
  await expect(await reviewCart(page)).toBeDisabled()
  await click('Изменить заказ')
  await click('По 20 шт. со склада')
  await expect(await reviewCart(page)).toBeEnabled()
  await page.reload()
  await morning(page)
  await click('Закупить товары')
  await expect(page.getByRole('textbox', { name: 'Вода' })).toHaveValue('20')
  await (await reviewCart(page)).click()
  await expect(page.getByText(/Поставка принята/)).toBeVisible()
  const bought = await ask(page, 'get_game_snapshot')
  expect(bought.payload).toMatchObject({ cashBalance: 400000, supplyCount: 1 })
  await expect(button(page,'Начать торговлю')).toBeInViewport({ ratio: 1 })
  await page.waitForTimeout(1000) // Снимаем середину показа машины после подтверждения поставки.
  await screen(page, 'kiosk')
  await click('Начать торговлю')
  await expect(canvas).toBeVisible()
  await expect(page.getByText('00:02 из 02:00')).toBeVisible()
  await tap(374,325)
  await expect(page.getByRole('dialog')).toContainText('Визит № 1')
  await expect(page.getByRole('dialog')).toContainText('Чек на')
  await click('Закрыть')
  await click('×2')
  await expect(button(page,'×2')).toHaveAttribute('aria-pressed','true')
  await expect(page.getByText('Посмотреть первый чек →')).toBeVisible({ timeout: 12000 })
  await click('Пауза')
  await expect(button(page, 'Продолжить')).toBeVisible()
  await expect(button(page,'Завершить день')).toBeInViewport({ ratio: 1 })
  await screen(page, 'trading')
  const frozen = await ask(page, 'get_game_snapshot')
  const sale = frozen.payload as { revenue: number, cashBalance: number, stock: { quantity: number }[] }
  expect(sale.revenue).toBeGreaterThan(0)
  expect(sale.cashBalance).toBe(400000 + sale.revenue)
  expect(sale.stock.some(row => row.quantity < 20)).toBe(true)
  await click('История визитов')
  await expect(page.getByRole('dialog')).toContainText('Запрос и результат')
  await click('Закрыть')
  await click('Завершить день')
  await click('Остаться на паузе')
  expect((await ask(page, 'get_game_snapshot')).payload).toEqual(frozen.payload)
  await page.reload()
  await expect(page.getByText('Торговля на паузе')).toBeVisible()
  expect((await ask(page, 'get_game_snapshot')).payload).toEqual(frozen.payload)
  await click('Продолжить торговлю · ×2')
  await click('×5')
  await expect(button(page,'×5')).toHaveAttribute('aria-pressed','true')
  await click('Завершить день')
  await click('Вернуться к торговле')
  await expect(button(page,'Пауза')).toBeEnabled()
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
    Reflect.deleteProperty(document,'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(button(page, 'Продолжить')).toBeVisible()
  await click('Завершить день')
  await click('Подтвердить завершение')
  await expect(page.getByRole('heading', { name:'Итоги дня' })).toBeVisible()
  expect(await ask(page,'get_reconciliation')).toMatchObject({ payload:{ ok:true } })
  expect(errors).toEqual([])
})

test('Мир. Автоматическое закрытие на ×5 без пропуска визитов', async ({ page }) => {
  test.setTimeout(50000)
  await seed(page)
  await button(page, 'Начать игру').click()
  await button(page, 'Закупить товары').click()
  await button(page, 'По 20 шт. со склада').click()
  await (await reviewCart(page)).click()
  await button(page, 'Начать торговлю').click()
  await button(page, '×5').click()
  await expect(page.getByRole('heading', { name:'Итоги дня' })).toBeVisible({ timeout: 38000 })
  const end = await ask(page, 'get_game_snapshot')
  expect(end.payload).toMatchObject({ phase:'evening', accrued:25000 })
  expect(await ask(page,'get_reconciliation')).toMatchObject({ payload:{ ok:true } })
  const count = await page.getByText(/^\d+ из \d+$/).innerText()
  const [processed,total] = count.split(' из ')
  expect(processed).toBe(total)
  await page.reload()
  await expect(page.getByRole('heading', { name:'Итоги дня' })).toBeVisible()
  expect((await ask(page,'get_game_snapshot')).payload).toEqual(end.payload)
})

test('Этап 15. Поставки и оплаченный чек остаются доступными на второе утро', async ({ page }) => {
  await seed(page)
  const click = (name: string) => button(page, name).click()
  await click('Начать игру')
  await morning(page)
  await ask(page, 'purchase_products', cart, 'cmd_order')
  await click('Поставки и визиты')
  await page.getByRole('button', { name: /Оптовый рынок · Поставка № 2/ }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('30 × 54')
  await expect(dialog).toContainText('0 → 30 шт.')
  await screen(page, 'supply15')
  await click('Закрыть')
  await click('Начать торговлю')
  await ask(page, 'finish_trading', {}, 'cmd_close')
  await expect(button(page, 'Следующее утро')).toBeVisible()
  const before = (await ask(page, 'get_game_snapshot')).payload as { cashBalance: number, stock: unknown }
  await click('Следующее утро')
  await morning(page)
  const next = await ask(page, 'get_game_snapshot')
  expect(next.payload).toMatchObject({ day: 2, cashBalance: before.cashBalance, stock: before.stock,
    revenue: 0, accrued: 0, costOfGoodsSold: 0 })
  await page.reload()
  await morning(page)
  expect((await ask(page, 'get_game_snapshot')).payload).toEqual(next.payload)
  await click('Поставки и визиты')
  await click('← Раньше')
  await page.getByRole('button', { name: /^№ 1 ·/ }).click()
  await expect(dialog).toContainText('Чек № 1')
  await dialog.getByText('Операция № 4').click()
  await expect(dialog).toContainText('Связанный чек № 1')
  await expect(dialog.getByText('Связанный чек № 1')).toBeInViewport()
  await screen(page, 'receipt15')
  await click('Закрыть')
  await click('Начать торговлю')
  await ask(page, 'finish_trading', {}, 'cmd_close2')
  await page.reload()
  await expect(button(page, 'Следующее утро')).toBeVisible()
  expect(await ask(page, 'get_reconciliation')).toMatchObject({ payload: { ok: true } })
})

test('Этап 15. Остановка, возврат, ожидание, повторная помощь и выплата после загрузки', async ({ page }) => {
  test.setTimeout(180000)
  const click = (name: string) => button(page, name).click()
  await seed(page)
  await click('Начать игру')
  await morning(page)
  // Через команды Worker проводим дни с пустыми полками, без подмены денег и журнала.
  for (let d = 1; d <= 40; d++) {
    if (d > 1) await ask(page, 'next_morning', {}, 'cmd_day' + d)
    await ask(page, 'start_trading', {}, 'cmd_start' + d)
    expect(await ask(page, 'finish_trading', {}, 'cmd_end' + d)).toMatchObject({ type: 'commit_batch' })
  }
  await expect(page.getByText('Ларёк остановлен')).toBeVisible()
  await screen(page, 'stop15')
  await click('Новая игра')
  await click('Отмена')
  await click('Товар под реализацию')
  await click('Принять 60 шт. в ларёк')
  await click('Следующее утро')
  await morning(page)
  await click('Вернуть остаток')
  await click('Подтвердить возврат')
  await click('Дождаться следующего утра')
  await click('Подтвердить ожидание')
  await expect(page.getByText('День 42 · Утро')).toBeVisible()
  await click('Товар под реализацию')
  await click('Принять 60 шт. в ларёк')
  await morning(page)
  await page.reload()
  await morning(page)
  await click('Начать торговлю')
  await ask(page, 'finish_trading', {}, 'cmd_end42')
  await expect(button(page, 'Следующее утро')).toBeVisible()
  const result = await ask(page, 'get_game_snapshot')
  expect(result.payload).toMatchObject({ day: 42, accrued: 0 })
  expect((result.payload as { cashBalance: number }).cashBalance).toBeGreaterThan(0)
  await screen(page, 'recovery15')
  await page.reload()
  await expect(button(page, 'Следующее утро')).toBeVisible()
  expect((await ask(page, 'get_game_snapshot')).payload).toEqual(result.payload)
  expect(await ask(page, 'get_reconciliation')).toMatchObject({ payload: { ok: true } })
  expect((await ask(page, 'get_day_history', { day: 42 })).payload).toEqual(
    expect.arrayContaining([expect.objectContaining({ payout: expect.objectContaining({ amount: expect.any(Number) }) })]))
  await click('Вернуть остаток')
  await click('Подтвердить возврат')
  await expect(page.getByText(/Ларёк восстановлен/)).toBeVisible()
  await page.reload()
  await expect(page.getByText(/Ларёк восстановлен/)).toBeVisible()
  expect(await ask(page, 'get_reconciliation')).toMatchObject({ payload: { ok: true } })
})

test('Этап 16. Каталог, скрытая ошибка, заказ П24 и цена с убытком', async ({ page }) => {
  const click = (name: string) => button(page, name).click()
  await click('Начать игру')
  await click('Закупить товары')
  const search = page.getByRole('searchbox')
  const qty = (name: string) => page.getByRole('textbox', { name, exact: true })
  await click('Оптовый рынок · Молоко')
  await qty('Молоко').fill('29')
  await search.fill('  ХЛЕБ ')
  await expect(qty('Молоко')).toHaveCount(0)
  await expect(qty('Хлеб')).toBeVisible()
  await expect(await reviewCart(page)).toBeDisabled()
  await click('Молоко · Минимум 30 шт. →')
  await qty('Молоко').fill('30')
  await click('Вернуть фильтры')
  await expect(search).toHaveValue('  ХЛЕБ ')
  await click('Сбросить')
  await page.getByLabel('Категория').selectOption({ label: 'Напитки' })
  await expect(page.getByRole('textbox')).toHaveCount(2)
  await page.getByLabel('Сортировка', { exact: true }).selectOption('retail')
  await click('Направление сортировки')
  await expect(page.getByRole('textbox').first()).toHaveAccessibleName('Сок')
  await click('Сбросить')
  for (const [name, quantity] of [['Хлеб', '15'], ['Печенье', '10'], ['Яйца', '10']] as const) {
    await click('Городской склад · ' + name)
    await qty(name).fill(quantity)
  }
  await click('Оптовый рынок · Вода')
  await click('Оптовый рынок · Сок')
  await expect(button(page, 'В заказе · 6')).toBeVisible()
  await screen(page, 'catalog16')
  await search.fill('мол')
  const pay = await reviewCart(page)
  await expect(pay).toHaveText('Купить за 5 445 ₽')
  await expect(page.getByText('405 ₽', { exact: true })).toBeVisible()
  await expect(page.getByText('4 555 ₽', { exact: true })).toBeVisible()
  await screen(page, 'order16')
  await pay.click()
  await click('Пропустить показ')
  expect(await ask(page, 'get_game_snapshot')).toMatchObject({ payload: { cashBalance: 455500, supplyCount: 2 } })
  await click('Цены')
  await page.getByRole('searchbox').fill('мол')
  const price = page.getByLabel('Цена · Молоко')
  await price.fill('47,99')
  await expect(button(page, 'Сохранить · Молоко')).toBeDisabled()
  await price.fill('50')
  await click('Сохранить · Молоко')
  await expect(page.getByRole('alert')).toContainText('120')
  await screen(page, 'price16')
  await click('Отмена')
  await expect(price).toHaveValue('90')
  await price.fill('50')
  await click('Сохранить · Молоко')
  await click('Подтвердить убыток · Молоко')
  await expect(page.getByText(/Сейчас 50/)).toBeVisible()
  await page.reload()
  await morning(page)
  expect(await ask(page, 'get_game_snapshot')).toMatchObject({ payload: { cashBalance: 455500,
    stock: expect.arrayContaining([expect.objectContaining({ id: 'milk', retailPrice: 5000 })]) } })
})

test('Этап 16. Отчёт, личные деньги, достижение, повторное нажатие и прошлый период', async ({ page }) => {
  const click = (name: string) => button(page, name).click()
  const personal = page.getByRole('button', { name: /^Личные деньги/ })
  await seed(page)
  await click('Начать игру')
  await morning(page)
  await click('Финансы')
  await personal.click()
  await expect(page.getByText('Вывод доступен вечером после расчётов.')).toBeVisible()
  await click('К отчёту')
  await click('Закрыть')
  await click('Закупить товары')
  await click('По 20 шт. со склада')
  await (await reviewCart(page)).click()
  await click('Начать торговлю')
  await ask(page, 'finish_trading', {}, 'cmd_close')
  await expect(personal).toBeVisible()
  await expect(button(page, 'Следующее утро')).toBeInViewport({ ratio: 1 })
  for (const action of [personal, button(page, 'Все расчёты →')]) {
    const colors = await action.evaluate(element => {
      const style = getComputedStyle(element)
      return [style.color, style.backgroundColor]
    })
    expect(colors[0]).not.toBe(colors[1])
  }
  await screen(page, 'report16')
  await personal.click()
  const field = page.getByLabel('Сумма вывода, ₽')
  await field.fill('0,001')
  await expect(button(page, 'Вывести')).toBeDisabled()
  await field.fill('10000')
  await expect(page.getByRole('alert')).toContainText('Превышение')
  await click('25%')
  const before = (await ask(page, 'get_game_snapshot')).payload as { withdrawalLimit: number, cashBalance: number }
  const amount = Math.floor(before.withdrawalLimit / 4)
  await expect(field).toHaveValue((amount / 100).toFixed(2).replace('.', ','))
  await screen(page, 'withdraw16')
  await page.getByRole('button', { name: /^Вывести / }).evaluate(el => {
    const button = el as HTMLButtonElement
    button.click()
    button.click()
  })
  await expect(page.getByText(/Выведено .*Первый заработок/)).toBeVisible()
  await click('К отчёту')
  await page.reload()
  await personal.click()
  await expect(page.getByText(/Достижения · 1 из 5/)).toBeVisible()
  await page.getByText('История выводов · 1').click()
  const record = page.getByRole('button', { name: /^Операция №/ })
  await record.scrollIntoViewIfNeeded()
  await screen(page, 'personal16')
  await record.click()
  await expect(page.getByRole('dialog', { name: 'Поставки и визиты' })).toContainText('Личные деньги')
  await click('Закрыть')
  await click('К отчёту')
  expect(await ask(page, 'get_game_snapshot')).toMatchObject({ payload: {
    cashBalance: before.cashBalance - amount, personalBalance: amount } })
  await click('Следующее утро')
  await morning(page)
  await ask(page, 'start_trading', {}, 'cmd_start2')
  await ask(page, 'finish_trading', {}, 'cmd_close2')
  await expect(personal).toBeVisible()
  const limit = await personal.innerText()
  const period = page.getByLabel('Период отчёта')
  await period.selectOption('yesterday')
  await expect(page.getByText('День 1 · Итог', { exact: true })).toBeVisible()
  await expect(personal).toHaveText(limit)
  await period.selectOption('range')
  await page.getByLabel('С', { exact: true }).fill('2')
  await page.getByLabel('По', { exact: true }).fill('1')
  await click('Применить')
  await expect(page.getByRole('alert')).toContainText('предыдущий отчёт')
  await period.selectOption('all')
  await expect(page.getByText(/Дни 1–2 включительно/)).toBeVisible()
  await click('Все расчёты →')
  await page.getByText('Движение денег', { exact: true }).click()
  await expect(page.getByText('Касса на начало', { exact: true })).toBeVisible()
  await screen(page, 'period16')
  await click('Закупки →')
  await expect(page.getByLabel('Представление журнала')).toHaveValue('purchases')
  await expect(page.getByLabel('Итоги всех страниц')).toContainText('6 000 ₽')
  await click('← Назад')
  await expect(button(page, 'Закупки →')).toBeVisible()
  await click('Операции периода')
  await expect(page.getByRole('dialog', { name: 'Журнал' })).toContainText('Дни 1–2')
  await click('← Назад')
  await click('Поставки и визиты периода')
  await click('← Раньше')
  await expect(page.getByText('День 1', { exact: true })).toBeVisible()
  expect(await ask(page, 'get_reconciliation')).toMatchObject({ payload: { ok: true } })
})

test('Этап 16. Предупреждение о риске и отмена сохраняют деньги', async ({ page }) => {
  await seed(page)
  await button(page, 'Начать игру').click()
  await morning(page)
  await button(page, 'Закупить товары').click()
  await button(page, 'По 20 шт. со склада').click()
  await (await reviewCart(page)).click()
  await button(page, 'Начать торговлю').click()
  await ask(page, 'finish_trading', {}, 'cmd_close')
  await button(page, 'Следующее утро').click()
  await morning(page)
  // Свободные деньги вложены в запас. Наценка ограничивает продажи второго дня.
  const snapshot = (await ask(page, 'get_game_snapshot')).payload as {
    cashBalance: number, stock: { id: string, basePurchasePrice: number }[]
  }
  for (const i of snapshot.stock) await ask(page, 'set_retail_price',
    { productId: i.id, price: i.basePurchasePrice * 2 }, 'cmd_' + i.id)
  await ask(page, 'purchase_products', { items: [{ productId: 'bread', quantity: Math.floor((snapshot.cashBalance - 30000) / 3000),
    supplierId: 'city_warehouse', expectedUnitPrice: 3000 }] }, 'cmd_order')
  await ask(page, 'start_trading', {}, 'cmd_day2')
  await ask(page, 'finish_trading', {}, 'cmd_end2')
  const before = (await ask(page, 'get_game_snapshot')).payload as {
    cashBalance: number, personalBalance: number, withdrawalLimit: number
  }
  expect(before.cashBalance).toBeGreaterThan(0)
  expect(before.withdrawalLimit).toBe(before.cashBalance)
  await page.getByRole('button', { name: /^Личные деньги/ }).click()
  await button(page, 'Максимум').click()
  await page.getByRole('button', { name: /^Вывести / }).click()
  await expect(page.getByRole('alert')).toContainText('Риск нехватки')
  await screen(page, 'risk16')
  await button(page, 'Отмена').click()
  expect((await ask(page, 'get_game_snapshot')).payload).toMatchObject({
    cashBalance: before.cashBalance, personalBalance: before.personalBalance })
  await button(page, 'Максимум').click()
  await page.getByRole('button', { name: /^Вывести / }).click()
  await button(page, 'Подтвердить риск и вывести').click()
  await expect(page.getByText(/Выведено .*Первый заработок/)).toBeVisible()
  expect(await ask(page, 'get_reconciliation')).toMatchObject({ payload: { ok: true } })
})

test('Этап 16. При долге вывод закрыт', async ({ page }) => {
  await seed(page)
  await button(page, 'Начать игру').click()
  await morning(page)
  await ask(page, 'purchase_products', { items: [{ productId: 'bread', quantity: 333,
    supplierId: 'city_warehouse', expectedUnitPrice: 3000 }] }, 'cmd_buy')
  await ask(page, 'set_retail_price', { productId: 'bread', price: 6000 }, 'cmd_high')
  await ask(page, 'start_trading', {}, 'cmd_open')
  await ask(page, 'finish_trading', {}, 'cmd_close')
  await page.getByRole('button', { name: /^Личные деньги/ }).click()
  await expect(page.getByText('Сначала погасите долг ларька за содержание.')).toBeVisible()
  await expect(page.getByLabel('Сумма вывода, ₽')).toHaveCount(0)
  expect(await ask(page, 'get_game_snapshot')).toMatchObject({ payload: { maintenanceDebt: 24000, withdrawalLimit: 0 } })
})
test('Этап 17. Выручка, поиск, все страницы, карточки и сверка дня', async ({ page }) => {
  await seed(page)
  const click = (name: string) => button(page, name).click()
  const dialog = (name: string) => page.getByRole('dialog', { name, exact: true })
  await click('Начать игру')
  await morning(page)
  await click('Закупить товары')
  await click('По 20 шт. со склада')
  await (await reviewCart(page)).click()
  await click('Начать торговлю')
  await ask(page, 'finish_trading', {}, 'cmd_evening17')
  await expect(button(page, 'Выручка →')).toBeVisible()
  await screen(page, 'report17')
  await click('Выручка →')
  const rows = dialog('Журнал')
  await expect(page.getByLabel('Представление журнала')).toHaveValue('sales')
  const totals = page.getByLabel('Итоги всех страниц')
  await expect(totals).toContainText('4 605 ₽')
  const first = await totals.innerText()
  await page.getByLabel('Записей на странице').selectOption('25')
  const mobile = test.info().project.name === 'mobile'
  await click(mobile ? 'Загрузить ещё' : 'Далее')
  await expect(rows.getByRole('button', { name: /receipt_001/ })).toBeVisible()
  expect(await totals.innerText()).toBe(first)
  const search = page.getByLabel('Поиск по журналу')
  await search.fill('  МоЛ ')
  await expect(rows.getByRole('button', { name: /День 1.*Продажа/ }).first()).toContainText('Молоко')
  await expect(totals).toContainText('Выручка периода')
  await search.scrollIntoViewIfNeeded()
  await screen(page, 'search17')
  await search.fill('receipt_001')
  await search.press('Enter')
  const receipt = page.getByRole('dialog', { name: /^Продажа · op_/ })
  await expect(receipt).toContainText('Валовая прибыль')
  await expect(receipt).toContainText('visit_')
  await screen(page, 'card17')
  await receipt.getByRole('button', { name: '← Назад' }).click()
  await expect(search).toHaveValue('receipt_001')
  await click('Сверить весь день')
  await expect(dialog('Проверка баланса')).toContainText('Все пять проверок пройдены')
  await expect(dialog('Проверка баланса')).toContainText('8 355 ₽')
  await screen(page, 'audit17')
  await dialog('Проверка баланса').getByText('По товарам и источникам').click()
  await expect(dialog('Проверка баланса')).toContainText('Молоко · под реализацию')
  await dialog('Проверка баланса').getByRole('button', { name: '← Назад' }).click()
  await expect(search).toHaveValue('receipt_001')
  await click('← Назад')
  await expect(button(page, 'Следующее утро')).toBeVisible()
  await click('Следующее утро')
  await morning(page)
  await click('Финансы')
  await page.getByLabel('Период отчёта').selectOption('yesterday')
  await click('Журнал →')
  await click('Сверить весь день')
  await expect(dialog('Проверка баланса')).toContainText('Восстановлено по истории')
  await dialog('Проверка баланса').getByRole('button', { name: '← Назад' }).click()
  await dialog('Журнал').getByRole('button', { name: '← Назад' }).click()
  await expect(page.getByLabel('Период отчёта')).toHaveValue('yesterday')
})

test('Этап 17. Группа поставок, пустой поиск, фильтры, обновление и сохранение', async ({ page }) => {
  const click = (name: string) => button(page, name).click()
  await click('Начать игру')
  await morning(page)
  await ask(page, 'purchase_products', cart, 'cmd_group')
  await click('Поставки и визиты')
  await click('Журнал')
  const list = page.getByRole('dialog', { name: 'Журнал', exact: true })
  const summary = page.getByLabel('Итоги всех страниц')
  await expect(summary).toContainText('1 920 ₽')
  await list.getByRole('button', { name: /supply_002/ }).click()
  const card = page.getByRole('dialog', { name: 'Закупка · op_003' })
  await expect(card).toContainText('Связанные операции · -1 920 ₽')
  await screen(page, 'group17')
  await card.getByRole('button', { name: /supply_001/ }).click()
  await expect(page.getByRole('dialog', { name: 'Закупка · op_002' })).toContainText('300 ₽')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.getByLabel('Поиск по журналу').fill('нет такого товара')
  await expect(list).toContainText('Записей нет')
  await click('Сбросить')
  await click('Фильтры')
  await click('Молоко')
  await click('Хлеб')
  await click('Игрок')
  await expect(summary).toContainText('2 / 2')
  await screen(page, 'filters17')
  await click('Хлеб ×')
  await click('Фильтры')
  await expect(summary).toContainText('1 620 ₽')
  await ask(page, 'set_retail_price', { productId: 'milk', price: 9100 }, 'cmd_price17')
  await expect(list).toContainText('Есть новые записи')
  await expect(summary).toContainText('1 / 1')
  await click('Обновить')
  await expect(summary).toContainText('2 / 1')
  await expect(list).toContainText('Изменение цены')
  await page.reload()
  await morning(page)
  await click('Финансы')
  await click('Журнал →')
  await expect(list).toContainText('Изменение цены')
})

test('Этап 17. Копейка расхождения оставляет журнал доступным и блокирует списание', async ({ page }) => {
  await button(page, 'Начать игру').click()
  await morning(page)
  await ask(page, 'purchase_products', { items: [
    { productId: 'water', supplierId: 'city_warehouse', quantity: 166, expectedUnitPrice: 2000 },
    { productId: 'bread', supplierId: 'city_warehouse', quantity: 1, expectedUnitPrice: 3000 },
  ] }, 'cmd_before_damage')
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('KioskToRetailNetworkDB')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('stores', 'readwrite')
      const cursor = tx.objectStore('stores').openCursor()
      cursor.onsuccess = () => cursor.result!.update({ ...cursor.result!.value, cashBalance: 665001 })
      tx.oncomplete = () => { db.close(); resolve() }
    }
  }))
  await page.reload()
  await button(page, 'Проверить баланс').click()
  const balance = page.getByRole('dialog', { name: 'Проверка баланса' })
  await expect(balance).toContainText('+0,01 ₽')
  await screen(page, 'mismatch17')
  await button(page, 'Все записи периода →').click()
  await expect(page.getByRole('button', { name: /op_001/ })).toBeVisible()
  expect(await ask(page, 'purchase_products', cart, 'cmd_blocked')).toMatchObject({
    payload: { status: 'refused', reason: 'journal_mismatch' } })
  expect(await ask(page, 'get_game_snapshot')).toMatchObject({
    payload: { lastEventSequence: 2, cashBalance: 665001 } })
})

test('Этап 17. Индексы операций и событий за пять дней дают ту же историю и суммы', async ({ page }) => {
  await seed(page)
  await button(page, 'Начать игру').click()
  await morning(page)
  await ask(page, 'purchase_products', cart, 'cmd_supply17')
  for (let day = 1; day <= 5; day++) {
    if (day > 1) await ask(page, 'next_morning', {}, 'cmd_morning' + day)
    await ask(page, 'start_trading', {}, 'cmd_open' + day)
    await ask(page, 'finish_trading', {}, 'cmd_close' + day)
  }
  const { lastEventSequence: through, cashBalance } = (await ask(page, 'get_game_snapshot')).payload as {
    lastEventSequence: number, cashBalance: number
  }
  expect(through).toBeGreaterThan(250)
  const filter = { view: 'all', sources: [], types: [], products: [], kind: 'any', text: '', through, start: 1, end: 5 }
  let before: number | null = through + 1
  const rows: number[] = []
  while (before !== null) {
    const data = (await ask(page, 'journal_page', { filter, before, limit: 25 })).payload as {
      next: number | null, rows: { number: number }[]
    }
    rows.push(...data.rows.map(i => i.number))
    before = data.next
  }
  expect(rows).toEqual(Array.from({ length: through }, (_, i) => through - i))
  before = through + 1
  let sum = 0, count = 0
  while (before !== null) {
    const data = (await ask(page, 'journal_totals', { filter, before })).payload as {
      next: number | null, totals: { incoming: number, outgoing: number, count: number }
    }
    count += data.totals.count
    sum += data.totals.incoming - data.totals.outgoing
    before = data.next
  }
  expect(sum).toBe(cashBalance)
  expect(count).toBe(through)
  const period = (await ask(page, 'journal_page', {
    filter: { ...filter, start: 2, end: 2 }, before: through + 1, limit: 100,
  })).payload as { rows: { day: number }[] }
  expect(period.rows.length).toBeGreaterThan(50)
  expect(period.rows.every(i => i.day === 2)).toBe(true)
  expect(await ask(page, 'journal_card', { id: 'day_2_visit_001', through }))
    .toMatchObject({ payload: { card: { row: { day: 2 } } } })
  expect(await ask(page, 'journal_card', { id: 'visit_001', through }))
    .toMatchObject({ payload: { card: { row: { day: 1 } } } })
  expect(await ask(page, 'journal_page', { filter, before: through + 1, limit: 1000 }))
    .toMatchObject({ type: 'error', payload: { code: 'invalid_request' } })
})

test('Этап 17. П309. Ошибка дневного итога не меняет кассу и не останавливает торговлю', async ({ page }) => {
  await seed(page)
  await button(page, 'Начать игру').click()
  await morning(page)
  await ask(page, 'purchase_products', cart, 'cmd_day_order')
  await ask(page, 'start_trading', {}, 'cmd_day_open')
  await ask(page, 'finish_trading', {}, 'cmd_day_close')
  const snapshot = (await ask(page, 'get_game_snapshot')).payload as { lastEventSequence: number, cashBalance: number }
  const query = { start: 1, end: 1, through: snapshot.lastEventSequence }
  expect(await ask(page, 'audit_period', query)).toMatchObject({ payload: { status: 'verified', differentDays: [] } })
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('KioskToRetailNetworkDB')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('storeDayStates', 'readwrite')
      const cursor = tx.objectStore('storeDayStates').openCursor()
      cursor.onsuccess = () => {
        const row = cursor.result!.value
        row.summary.revenue++
        cursor.result!.update(row)
      }
      tx.oncomplete = () => { db.close(); resolve() }
    }
  }))
  await page.reload()
  await button(page, 'Журнал →').click()
  await button(page, 'Сверить весь день').click()
  await expect(page.getByRole('alert')).toContainText('Дневной итог расходится с документами')
  await expect(page.getByRole('dialog', { name: 'Проверка баланса' })).toContainText('Все пять проверок пройдены')
  await screen(page, 'daily17')
  expect(await ask(page, 'get_game_snapshot')).toMatchObject({ payload: {
    cashBalance: snapshot.cashBalance, lastEventSequence: snapshot.lastEventSequence } })
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await button(page, 'Следующее утро').click()
  await morning(page)
})

test('Этап 17. П303–П304. Запоздалые ответы не подменяют результаты нового поиска', async ({ page }) => {
  await button(page, 'Начать игру').click()
  await morning(page)
  await ask(page, 'purchase_products', cart, 'cmd_group')
  await page.evaluate(() => {
    const worker = (window as unknown as { gameWorker: Worker }).gameWorker
    const post = worker.postMessage.bind(worker)
    const delayed = new Set<string>()
    const release: MessageEvent[] = []
    worker.postMessage = (data: { requestId: string, payload: { name: string, filter?: { text: string } } }) => {
      if (data.payload?.filter?.text === 'мол' &&
        (data.payload.name === 'journal_page' || data.payload.name === 'journal_totals')) delayed.add(data.requestId)
      post(data)
    }
    const receive = worker.onmessage!
    worker.onmessage = event => {
      if (delayed.has(event.data.requestId)) {
        release.push(event)
        if (release.length === 2) document.documentElement.dataset.held = 'yes'
      } else receive.call(worker, event)
    }
    Object.assign(window, { release: () => release.forEach(e => receive.call(worker, e)) })
  })
  await button(page, 'Финансы').click()
  await button(page, 'Журнал →').click()
  const field = page.getByLabel('Поиск по журналу')
  await field.fill('мол')
  await expect(page.locator('html')).toHaveAttribute('data-held', 'yes')
  await expect(page.getByText(/Рассчитывается…/)).toBeVisible()
  await field.fill('хлеб')
  const totals = page.getByLabel('Итоги всех страниц')
  await expect(totals).toContainText('300 ₽')
  await page.evaluate(() => (window as unknown as { release: () => void }).release())
  await expect(totals).not.toContainText('1 620 ₽')
  await expect(page.getByRole('button', { name: /supply_001/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /supply_002/ })).toHaveCount(0)
})

async function reachStore(page: Page) {
  test.setTimeout(110000)
  await seed(page)
  await button(page, 'Начать игру').click()
  await morning(page)
  const development = page.getByRole('button', { name: /^Развитие/ })
  await development.click()
  await expect(page.getByRole('dialog')).toContainText('Оплаченные чеки')
  await screen(page, 'progress18')
  await button(page, 'К обзору').click()
  const snapshot = async () => (await ask(page, 'get_game_snapshot')).payload as import('../../src/contracts/economy').GameSnapshot
  let game = await snapshot()
  for (let day = 1; day <= 14 && !game.upgrade.eligible; day++) {
    if (day > 1) await ask(page, 'next_morning', {}, 'cmd_next_' + day)
    const items = game.stock.filter(i => i.quantity < 19).map(i => ({
      productId: i.id, supplierId: 'city_warehouse', quantity: 19 - i.quantity, expectedUnitPrice: i.basePurchasePrice,
    }))
    if (items.length) await ask(page, 'purchase_products', { items }, 'cmd_buy_' + day)
    await ask(page, 'start_trading', {}, 'cmd_start_' + day)
    await ask(page, 'finish_trading', {}, 'cmd_finish_' + day)
    game = await snapshot()
  }
  expect(game.upgrade.eligible).toBe(true)
  return { game, snapshot, development }
}

test('20.1. П127–П128, П258. Спрос первого дня магазина в IndexedDB и повторное закрытие', async ({ page }) => {
  const { game, snapshot } = await reachStore(page)
  await ask(page, 'upgrade_to_store', { expectedRevision: game.revision }, 'cmd_upgrade')
  await button(page, 'Следующее утро').click()
  await button(page, 'Осмотреть зал').click()
  const shop = await snapshot()
  const readDay = () => page.evaluate(({ gameId, day }) => new Promise<{
    rows: { gameId: string, storeId: string, productId: string, day: number, soldQuantity: number,
      shortageQuantity: number, demandQuantity: number, eligible: boolean, isRecoveryDay: boolean }[]
    visits: { result: import('../../src/shared/economy').VisitResult }[]
  }>((resolve, reject) => {
    const open = indexedDB.open('KioskToRetailNetworkDB')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(['demandObservations', 'customerVisits'])
      const rows = tx.objectStore('demandObservations').getAll()
      const visits = tx.objectStore('customerVisits').index('[gameId+day]').getAll([gameId, day])
      tx.oncomplete = () => { db.close(); resolve({ rows: rows.result, visits: visits.result }) }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }), { gameId: shop.gameId, day: shop.day })

  await ask(page, 'purchase_products', { items: shop.stock.map(item => ({
    productId: item.id, supplierId: 'city_warehouse', quantity: 1, expectedUnitPrice: item.basePurchasePrice,
  })) }, 'cmd_demand_stock')
  await ask(page, 'start_trading', {}, 'cmd_demand_open')
  expect((await readDay()).rows).toEqual([])
  await ask(page, 'finish_trading', {}, 'cmd_demand_close')
  const { rows, visits } = await readDay()
  expect(rows).toHaveLength(10)
  const requests = visits.flatMap(visit => visit.result.requests)
  expect(requests.some(r => r.purchasedQuantity > 0)).toBe(true)
  expect(requests.some(r => r.shortageQuantity > 0)).toBe(true)
  for (const { id } of shop.stock) {
    const lines = requests.filter(r => r.productId === id)
    const soldQuantity = lines.reduce((total, r) => total + r.purchasedQuantity, 0)
    const shortageQuantity = lines.reduce((total, r) => total + r.shortageQuantity, 0)
    expect(rows.find(row => row.productId === id)).toEqual({ gameId: shop.gameId, storeId: shop.storeId,
      productId: id, day: shop.day, soldQuantity, shortageQuantity, demandQuantity: soldQuantity + shortageQuantity,
      eligible: true, isRecoveryDay: false })
  }
  const closed = await snapshot()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Итоги дня' })).toBeVisible()
  expect(await ask(page, 'finish_trading', {}, 'cmd_demand_repeat')).toMatchObject({
    type: 'command_result', payload: { status: 'accepted' },
  })
  expect((await readDay()).rows).toEqual(rows)
  expect(await snapshot()).toEqual(closed)
})

test('20.2. П128, П258. Пять дней из истории 20.1, шестой день и сохранение расчёта', async ({ page }) => {
  const { game, snapshot } = await reachStore(page)
  await ask(page, 'upgrade_to_store', { expectedRevision: game.revision }, 'cmd_upgrade')
  await button(page, 'Следующее утро').click()
  await button(page, 'Осмотреть зал').click()
  const shop = await snapshot()
  const closeDay = async (n: number) => {
    if (n > 1) await ask(page, 'next_morning', {}, 'cmd_target_morning_' + n)
    await ask(page, 'start_trading', {}, 'cmd_target_open_' + n)
    await ask(page, 'finish_trading', {}, 'cmd_target_close_' + n)
    expect(await snapshot()).toMatchObject({ day: shop.day + n - 1, phase: 'evening', supplyCount: shop.supplyCount })
  }
  const read = (legacy = false) => page.evaluate(legacy => new Promise<{
    rows: { productId: string, day: number, demandQuantity: number }[]
    states: { productId: string, observations: unknown[], weightedSum: number, calculatedTarget: number }[]
  }>((resolve, reject) => {
    const open = indexedDB.open('KioskToRetailNetworkDB')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(['demandObservations', 'adaptationStates'], legacy ? 'readwrite' : 'readonly')
      const rows = tx.objectStore('demandObservations').getAll()
      const states = tx.objectStore('adaptationStates').getAll()
      // Только в изолированной тестовой игре воспроизводим формат 20.1 до перезагрузки.
      if (legacy) tx.objectStore('adaptationStates').clear()
      tx.oncomplete = () => { db.close(); resolve({ rows: rows.result, states: states.result }) }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }), legacy)
  for (let n = 1; n <= 5; n++) await closeDay(n)
  const fifth = await read(true)
  expect(fifth.states).toHaveLength(10)
  expect(fifth.states.every(state => state.observations.length === 5)).toBe(true)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Итоги дня' })).toBeVisible()
  await closeDay(6)
  const sixth = await read()
  expect(sixth.rows).toHaveLength(60)
  expect(sixth.states).toHaveLength(10)
  for (const { id } of shop.stock) {
    const observations = sixth.rows.filter(row => row.productId === id).sort((a, b) => a.day - b.day).slice(-5)
    const weightedSum = observations.reduce((sum, row, i) => sum + (i + 1) * row.demandQuantity, 0)
    expect(sixth.states.find(state => state.productId === id)).toMatchObject({
      observations, weightedSum, calculatedTarget: Math.ceil(2 * weightedSum / 15),
      lastProcessedDay: shop.day + 5, lastCalculatedDay: shop.day + 5, algorithmVersion: '1.0.0',
    })
  }
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Итоги дня' })).toBeVisible()
  await ask(page, 'finish_trading', {}, 'cmd_target_repeat')
  expect(await read()).toEqual(sixth)
})

test('20.3. П89, П129. Адаптивная цель, прогноз оплаты и возврат к ручному значению после загрузки', async ({ page }) => {
  const { game, snapshot } = await reachStore(page)
  await ask(page, 'upgrade_to_store', { expectedRevision: game.revision }, 'cmd_upgrade_adaptive')
  await button(page, 'Следующее утро').click()
  await button(page, 'Осмотреть зал').click()
  for (let n = 1; n <= 5; n++) {
    await ask(page, 'start_trading', {}, 'cmd_adaptive_start_' + n)
    await ask(page, 'finish_trading', {}, 'cmd_adaptive_end_' + n)
    await ask(page, 'next_morning', {}, 'cmd_adaptive_next_' + n)
  }
  const before = await snapshot()
  const demand = before.demandTargets!.find(row => row.storeId === before.storeId && row.productId === 'tea')!
  expect(demand.days).toBe(5)
  const target = Math.min(5, Math.max(2, Math.ceil(2 * demand.weightedSum / 15)))
  const initial = target === 3 ? 4 : 3
  expect(before.stock.find(item => item.id === 'tea')?.quantity).toBe(0)
  await button(page, 'Автозакупки').click()
  const rules = page.getByRole('dialog', { name: 'Автозакупки' })
  const tea = rules.getByRole('button', { name: /^Чай/ })
  await tea.click()
  await rules.getByLabel(/Если осталось меньше/).fill('1')
  await rules.getByLabel(/Пополнить до/).fill(String(initial))
  await rules.getByLabel(/Оставить в кассе/).fill('0')
  await button(page, 'Адаптивная').click()
  await expect(rules.getByLabel(/Начальная цель/)).toHaveValue(String(initial))
  const maximum = rules.getByLabel(/Максимум, шт/)
  await expect(maximum).toHaveValue('100')
  await maximum.fill('2')
  await button(page, 'Перейти к включению').click()
  await expect(rules.getByRole('alert')).toContainText('от ' + initial + ' шт.')
  expect(await snapshot()).toEqual(before)
  await maximum.fill('5')
  await expect(rules).toContainText('5 из 5')
  await expect(rules).toContainText('Действующая цель ' + target + ' шт.')
  await button(page, 'Перейти к включению').click()
  await expect(rules).toContainText('Пополнить до ' + target + ' шт.')
  const confirm = rules.getByRole('button', { name: /^Включить · Сейчас/ })
  await expect(confirm).toContainText(String(target * 80))
  await confirm.click()
  await expect(tea).toContainText('Адаптивная цель')
  const paid = await snapshot()
  expect(paid).toMatchObject({ cashBalance: before.cashBalance - target * 8000, supplyCount: before.supplyCount + 1,
    automationRules: [{ mode: 'adaptive', initialTarget: initial, maximumTarget: 5, enabled: true }] })
  expect(paid.stock.find(item => item.id === 'tea')?.quantity).toBe(target)
  await page.reload()
  await morning(page)
  expect(await snapshot()).toEqual(paid)
  await button(page, 'Автозакупки').click()
  await tea.click()
  await expect(button(page, 'Адаптивная')).toHaveAttribute('aria-pressed', 'true')
  await expect(maximum).toHaveValue('5')
  await button(page, 'Фиксированная').click()
  await expect(rules.getByLabel(/Пополнить до/)).toHaveValue(String(initial))
  await button(page, 'Проверить изменения').click()
  await button(page, 'Применить · Без закупки').click()
  await expect(tea).toContainText('до ' + initial + ' шт.')
  expect(await snapshot()).toMatchObject({ cashBalance: paid.cashBalance, supplyCount: paid.supplyCount,
    demandTargets: paid.demandTargets, automationRules: [{ mode: 'fixed', initialTarget: initial }] })
})

test('20.4. П12, П289–П290. Карточка спроса, таблица и прогноз без оформления заказа', async ({ page }) => {
  const { game, snapshot } = await reachStore(page)
  await ask(page, 'upgrade_to_store', { expectedRevision: game.revision }, 'cmd_card_upgrade')
  await button(page, 'Следующее утро').click()
  await button(page, 'Осмотреть зал').click()
  const shop = await snapshot()
  const settings = { productId: 'tea', mode: 'adaptive', threshold: 1, initialTarget: 3, maximumTarget: 5,
    supplierId: 'city_warehouse', cashReserve: 0, wholesaleFallback: 'city' }
  await ask(page, 'save_automation_rule', { storeId: shop.storeId, settings }, 'cmd_card_rule')
  const card = page.getByRole('dialog', { name: 'Адаптация', exact: true })
  for (let n = 1; n <= 5; n++) {
    await ask(page, 'start_trading', {}, 'cmd_card_start_' + n)
    await ask(page, 'finish_trading', {}, 'cmd_card_end_' + n)
    if (n === 1) {
      await button(page, 'Адаптация').click()
      await expect(card).toContainText('1 из 5 дней')
      await expect(card).toContainText('действует начальная цель')
      await expect(card.getByRole('img')).toHaveCount(1)
      await expect(card).not.toContainText('Средний спрос')
      await page.keyboard.press('Escape')
      await expect(card).toHaveCount(0)
    }
    if (n < 5) await ask(page, 'next_morning', {}, 'cmd_card_next_' + n)
  }
  const before = await snapshot()
  const demand = before.demandTargets!.find(row => row.storeId === shop.storeId && row.productId === 'tea')!
  const sum = demand.observations.reduce((total, row, i) => total + (i + 1) * row.demandQuantity, 0)
  const target = Math.min(5, Math.max(2, Math.ceil(2 * sum / 15)))
  await button(page, 'Адаптация').click()
  await expect(card.getByLabel('Товар')).toHaveValue('tea')
  await expect(card).toContainText('3 → ' + target + ' шт.')
  await expect(card).toContainText('Вечером заказов нет')
  await expect(card.getByRole('img')).toHaveCount(5)
  await card.getByText('Как получилась цель ' + target + ' шт.').click()
  const table = card.getByRole('table', { name: 'Расчёт спроса по дням' })
  for (const [i, row] of demand.observations.entries()) {
    await expect(table.getByRole('row').nth(i + 1).locator('th,td')).toHaveText([
      row.day, row.soldQuantity, row.shortageQuantity, row.demandQuantity, i + 1, (i + 1) * row.demandQuantity,
    ].map(String))
  }
  await expect(card).toContainText(sum + ' ÷ 15')
  await card.getByText('Прогноз следующего заказа').click()
  await expect(card).toContainText('3 × 80 ₽ = 240 ₽')
  await expect(card).toContainText(target + ' × 80 ₽ = ' + target * 80 + ' ₽')
  await expect(card).toContainText('Разница в заявках')
  expect(await card.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  await button(page, 'История спроса').click()
  const journal = page.getByRole('dialog', { name: 'Журнал', exact: true })
  await expect(journal).toBeVisible()
  await journal.getByRole('button', { name: '← Назад' }).click()
  await card.getByLabel('Товар').selectOption('milk')
  await expect(card).toContainText('Правило не задано')
  await expect(card.getByRole('img')).toHaveCount(5)
  await card.getByRole('button', { name: '← Назад' }).click()
  expect(await snapshot()).toEqual(before)
})

test('20.5. П13–П14, П133, П257. Отмена и подтверждение сброса, история после перезагрузки', async ({ page }) => {
  const { game, snapshot } = await reachStore(page)
  await ask(page, 'upgrade_to_store', { expectedRevision: game.revision }, 'cmd_reset_upgrade')
  await button(page, 'Следующее утро').click()
  await button(page, 'Осмотреть зал').click()
  const shop = await snapshot()
  await ask(page, 'save_automation_rule', { storeId: shop.storeId, settings: {
    productId: 'milk', mode: 'adaptive', threshold: 10, initialTarget: 20, maximumTarget: 100,
    supplierId: 'city_warehouse', cashReserve: 200000, wholesaleFallback: 'city',
  } }, 'cmd_reset_rule')
  for (let d = 1; d <= 5; d++) {
    await ask(page, 'start_trading', {}, 'cmd_reset_start_' + d)
    await ask(page, 'finish_trading', {}, 'cmd_reset_end_' + d)
    if (d < 5) await ask(page, 'next_morning', {}, 'cmd_reset_next_' + d)
  }
  const before = await snapshot()
  await page.reload()
  await button(page, 'Адаптация').click()
  const card = page.getByRole('dialog', { name: 'Адаптация', exact: true })
  const reset = page.getByRole('dialog', { name: 'Сброс адаптации' })
  await expect(card).toContainText('5 из 5 дней')
  await button(page, 'Сброс адаптации').click()
  await reset.getByRole('button', { name: /Все 10 товаров/ }).click()
  await button(page, 'Проверить выбор').click()
  await expect(reset).toContainText('Расчётов к сбросу 10')
  await button(page, 'Отмена').click()
  expect(await snapshot()).toEqual(before)
  await button(page, 'Сброс адаптации').click()
  await button(page, 'Проверить выбор').click()
  await expect(reset).toContainText('Дней 5 → 0')
  await reset.getByRole('button', { name: /Сбросить · Молоко · Магазин № 1/ }).click()
  await expect(card).toContainText('Адаптация сброшена')
  await expect(card).toContainText('0 из 5 дней')
  const cleared = await snapshot()
  expect(cleared).toMatchObject({ cashBalance: before.cashBalance, stock: before.stock, supplyCount: before.supplyCount,
    automationRules: before.automationRules, lastOperationSequence: before.lastOperationSequence })
  expect(cleared.demandTargets!.filter(row => row.days === 0)).toMatchObject([
    { productId: 'milk', resetAtDay: before.day, resetAtSequence: cleared.lastEventSequence },
  ])
  await page.reload()
  await button(page, 'Адаптация').click()
  await expect(card).toContainText('0 из 5 дней')
  await button(page, 'Спрос за все дни').click()
  const archive = page.getByRole('dialog', { name: 'Спрос за все дни' })
  await expect(archive.getByText('До сброса', { exact: true })).toHaveCount(5)
  expect(await archive.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  await archive.getByRole('button', { name: '← Назад' }).click()
  await button(page, 'История пересчётов').click()
  const journal = page.getByRole('dialog', { name: 'История пересчётов' })
  await expect(journal.getByRole('button', { name: /Сброс адаптации/ })).toHaveCount(1)
  const calculations = journal.getByRole('button', { name: /Расчёт спроса/ })
  await expect(calculations).toHaveCount(5)
  await calculations.first().click()
  await expect(page.getByRole('dialog', { name: /^Расчёт спроса/ })).toContainText('Сумма с весами')
  expect(await snapshot()).toEqual(cleared)
})

test('18.1. П76–П80, П90–П91. Оплата, перезагрузка и первое утро магазина', async ({ page }) => {
  const { game, snapshot, development } = await reachStore(page)
  await development.click()
  await button(page, 'Открыть магазин →').click()
  await expect(page.getByRole('dialog')).toContainText('Лимит вывода после')
  await button(page, 'Отложить').click()
  expect(await snapshot()).toEqual(game)
  await development.click()
  await button(page, 'Открыть магазин →').click()
  if (test.info().project.name === 'desktop') await expect(page.locator('dialog canvas')).toBeVisible()
  await screen(page, 'confirm18')
  await page.getByRole('button', { name: /^Вложить/ }).click()
  await expect(page.getByText(/Открытие завтра/)).toBeVisible()
  await page.reload()
  await expect(page.getByText(/Открытие завтра/)).toBeVisible()
  const paid = await snapshot()
  await page.getByRole('button', { name: /^Вложено/ }).click()
  const journal = page.getByRole('dialog', { name: 'Журнал', exact: true })
  await expect(journal.getByLabel('Представление журнала')).toHaveValue('development')
  await expect(journal).toContainText('Вложение в магазин')
  await page.keyboard.press('Escape')
  await expect(journal).not.toBeVisible()
  expect(paid).toMatchObject({ cashBalance: game.cashBalance - 1000000, invested: 1000000,
    lastOperationSequence: game.lastOperationSequence + 1, operatingProfit: game.operatingProfit,
    dailyMaintenance: 25000, storeOpeningDay: game.day + 1, isStore: false })
  await button(page, 'Следующее утро').click()
  await expect(page.getByRole('dialog', { name: 'Магазин открыт' })).toBeVisible()
  await expect(page.locator('canvas')).toBeVisible()
  await screen(page, 'welcome18')
  const shop = await snapshot()
  expect(shop).toMatchObject({ cashBalance: paid.cashBalance, dailyMaintenance: 70000,
    day: paid.day + 1, storeId: game.storeId, isStore: true, cart: [], lastOperationSequence: paid.lastOperationSequence })
  expect(shop.stock.slice(0, 6)).toEqual(game.stock)
  expect(shop.stock.slice(6).map(i => i.quantity)).toEqual([0, 0, 0, 0])
  await button(page, 'Добавить в корзину').click()
  await expect(page.getByRole('heading', { name: 'Закупка товаров' })).toBeVisible()
  await page.reload()
  await morning(page)
  const restored = await snapshot()
  expect(restored.cashBalance).toBe(paid.cashBalance)
  expect(restored.cart.reduce((n, i) => n + i.quantity * i.expectedUnitPrice, 0)).toBe(236000)
  await expect(page.locator('canvas')).toBeVisible()
  await expect(button(page, 'Начать торговлю')).toBeInViewport({ ratio: 1 })
  await expect(button(page, 'Автозакупки')).toBeInViewport({ ratio: 1 })
  await screen(page, 'morning19-7')
  await screen(page, 'store18')
  await ask(page, 'purchase_products', { items: restored.cart }, 'cmd_store_purchase')
  expect((await snapshot()).cashBalance).toBe(paid.cashBalance - 236000)
  await ask(page, 'start_trading', {}, 'cmd_store_open')
  await ask(page, 'finish_trading', {}, 'cmd_store_close')
  await expect(page.getByRole('heading', { name: 'Итоги дня' })).toBeVisible()
  expect((await snapshot()).accrued).toBe(70000)
  expect(await ask(page, 'get_reconciliation')).toMatchObject({ payload: { ok: true } })
})

test('18.2. П83–П85, П96, П247. Две очереди, отделы, возобновление и общий итог', async ({ page }) => {
  const { game, snapshot } = await reachStore(page)
  const click = (name: string) => button(page, name).click()
  const floor = () => page.evaluate(() => (window as unknown as {
    currentView: import('../../src/contracts/save').SaveView
  }).currentView.street)
  await ask(page, 'upgrade_to_store', { expectedRevision: game.revision }, 'cmd_upgrade')
  await click('Следующее утро')
  await click('Осмотреть зал')
  await click('Отделы')
  await expect(page.getByRole('dialog')).toContainText('Чай и сладости')
  await click('Закрыть')
  const shop = await snapshot()
  const items = shop.stock.map(row => ({ productId: row.id, supplierId: 'city_warehouse',
    quantity: 8, expectedUnitPrice: row.basePurchasePrice }))
  await ask(page, 'purchase_products', { items }, 'cmd_stock')
  const stocked = await snapshot()
  await click('Начать торговлю')
  await expect(page.locator('canvas')).toBeVisible()
  const lane1 = page.getByRole('button', { name: /^Касса 1 · Визит/ })
  const lane2 = page.getByRole('button', { name: /^Касса 2 · Визит/ })
  await expect(lane2).toBeVisible({ timeout: 10000 })
  await click('Пауза')
  await expect(button(page, 'Продолжить')).toBeVisible()
  const initial = await floor()
  expect(initial.queue[0]?.number).toBe(1)
  expect(initial.secondLane[0]?.number).toBe(2)
  expect((await snapshot()).stock).toEqual(stocked.stock)
  await lane2.click()
  await expect(page.getByRole('dialog')).toContainText('До оплаты товар не резервируется')
  await click('Закрыть')
  await click('Продолжить')
  await expect(page.getByRole('button', { name: /^Касса 1 · Визит № 3 / })).toBeVisible()
  await click('Пауза')
  await expect(button(page, 'Продолжить')).toBeVisible()
  await expect(button(page, 'Завершить день')).toBeInViewport({ ratio: 1 })
  const atPause = await floor()
  expect(atPause.history[0]?.route?.lane).toBe(0)
  expect(atPause.browsing.length).toBeGreaterThan(0)
  await screen(page, 'hall18-2')
  await lane1.click()
  await expect(page.getByRole('dialog')).toContainText('→ Касса 1')
  await screen(page, 'request18-2')
  await click('Закрыть')
  const box = (await page.locator('canvas').boundingBox())!
  await page.locator('canvas').click({ position: { x: box.width * .5, y: box.height * .21 } })
  const shelves = page.getByRole('dialog', { name: 'Отделы' })
  await expect(shelves).toContainText('Молоко · Упаковка 1 л')
  await expect(shelves).toContainText('Дефицит сегодня')
  await expect(button(page, 'Закрыть')).toBeInViewport({ ratio: 1 })
  await screen(page, 'shelves18-2')
  await shelves.getByRole('button', { name: /^Йогурт/ }).click()
  await expect(shelves.getByRole('heading', { name: /Йогурт · Стаканчик/ })).toBeInViewport()
  await shelves.getByRole('button', { name: /^Шоколад/ }).click()
  await expect(shelves.getByRole('heading', { name: /Шоколад · Плитка/ })).toBeInViewport()
  await click('Закрыть')
  await click('×5')
  const paused = await snapshot()
  await page.reload()
  await expect(button(page, 'Посмотреть состояние')).toBeVisible()
  await click('Посмотреть состояние')
  expect(await snapshot()).toEqual(paused)
  expect(await floor()).toMatchObject({ ...atPause, restored: true })
  await click('Продолжить')
  await expect(page.getByText(/^Визиты [1-9]\d+ из /)).toBeVisible()
  await click('Завершить день')
  await click('Подтвердить завершение')
  await expect(page.getByRole('heading', { name: 'Итоги дня' })).toBeVisible()
  const final = await floor()
  expect(final.history.length).toBeGreaterThanOrEqual(100)
  expect(final.history.length).toBeLessThanOrEqual(140)
  expect(final.history.at(-1)?.time).toBe(118000)
  const end = await snapshot()
  expect(end.cashBalance).toBe(stocked.cashBalance + end.revenue - 70000)
  expect(await ask(page, 'get_reconciliation')).toMatchObject({ payload: { ok: true } })
})

test('18.2. Расписание магазина из 18.1 восстанавливается без переноса первого расчёта', async ({ page }) => {
  const { game, snapshot } = await reachStore(page)
  await ask(page, 'upgrade_to_store', { expectedRevision: game.revision }, 'cmd_upgrade')
  await button(page, 'Следующее утро').click()
  await button(page, 'Осмотреть зал').click()
  const shop = await snapshot()
  // В изолированной базе этого сценария воспроизводим старый формат утреннего плана.
  const first = await page.evaluate(({ gameId, day }) => new Promise<unknown>((resolve, reject) => {
    const open = indexedDB.open('KioskToRetailNetworkDB')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('customerVisits', 'readwrite')
      const table = tx.objectStore('customerVisits')
      const rows = table.index('[gameId+day]').getAll([gameId, day])
      let request: unknown
      rows.onsuccess = () => {
        const plan = rows.result.sort((a, b) => a.serviceTimeMs - b.serviceTimeMs)
        request = plan[0].requests.map(({ productId, requestedQuantity }: { productId: string, requestedQuantity: number }) => ({ productId, requestedQuantity }))
        plan.forEach((v, i) => {
          delete v.route
          v.serviceTimeMs = Math.round(3000 + 115000 * i / (plan.length - 1))
          v.arrivalTimeMs = i < 5 ? i * 700 : plan[i - 5].serviceTimeMs
          table.put(v)
        })
      }
      tx.oncomplete = () => { db.close(); resolve(request) }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }), { gameId: shop.gameId, day: shop.day })
  await page.reload()
  await button(page, 'Осмотреть зал').click({ timeout: 5000 })
  await morning(page)
  expect(await snapshot()).toEqual(shop)
  await button(page, 'Начать торговлю').click()
  await expect(page.getByRole('button', { name: /^Касса 1 · Визит/ })).toBeVisible()
  await button(page, 'Пауза').click()
  await expect(button(page, 'Продолжить')).toBeVisible()
  const head = await page.evaluate(() => (window as unknown as {
    currentView: import('../../src/contracts/save').SaveView
  }).currentView.street.queue[0])
  expect(head).toMatchObject({ number: 1, service: 3000, requests: first, route: { lane: 0 } })
  await ask(page, 'finish_trading', {}, 'cmd_legacy_finish')
  expect(await ask(page, 'get_reconciliation')).toMatchObject({ payload: { ok: true } })
})

test('19.1. Выключенное правило сохраняется после перезагрузки и редактируется без дубля', async ({ page }) => {
  const { game, snapshot } = await reachStore(page)
  await ask(page, 'upgrade_to_store', { expectedRevision: game.revision }, 'cmd_upgrade_rules')
  await button(page, 'Следующее утро').click()
  await button(page, 'Настроить автозакупки').click()
  const before = await snapshot()
  const rules = page.getByRole('dialog', { name: 'Автозакупки' })
  const milk = rules.getByRole('button', { name: /^Молоко/ })
  const save = button(page, 'Сохранить выключенным')
  await milk.click()
  await rules.getByLabel(/Если осталось меньше/).fill('10')
  await rules.getByLabel(/Пополнить до/).fill('10')
  await rules.getByLabel('Поставщик').selectOption('wholesale_market')
  await rules.getByLabel(/Если нужно/).selectOption('city')
  await rules.getByLabel(/Оставить в кассе/).fill('2000,01')
  await save.click()
  await expect(rules.getByRole('alert')).toContainText('выше порога')
  expect(await snapshot()).toEqual(before)
  await rules.getByLabel(/Пополнить до/).fill('50')
  await screen(page, 'rule19-7')
  await save.click()
  await expect(milk).toContainText('до 50 шт.')
  const saved = await snapshot()
  expect(saved.automationRules).toHaveLength(1)
  const rule = saved.automationRules![0]!
  expect(rule).toMatchObject({ enabled: false, mode: 'fixed', productId: 'milk', supplierId: 'wholesale_market',
    wholesaleFallback: 'city', threshold: 10, initialTarget: 50, cashReserve: 200001 })
  await page.reload()
  await button(page, 'Настроить автозакупки').click()
  await milk.click()
  await expect(rules.getByLabel(/Оставить в кассе/)).toHaveValue('2000,01')
  await rules.getByLabel(/Пополнить до/).fill('60')
  await button(page, 'Отмена').click()
  expect(await snapshot()).toEqual(saved)
  await milk.click()
  await rules.getByLabel(/Пополнить до/).fill('60')
  await save.click()
  await expect(milk).toContainText('до 60 шт.')
  expect(await snapshot()).toEqual({ ...before, revision: before.revision + 2,
    lastEventSequence: before.lastEventSequence + 2, automationRules: [{ ...rule, initialTarget: 60 }] })
})

test('19.4. Три действия при недоборе минимума и резерв до подтверждения', async ({ page }) => {
  const { game, snapshot } = await reachStore(page)
  await ask(page, 'upgrade_to_store', { expectedRevision: game.revision }, 'cmd_upgrade_limits')
  await button(page, 'Следующее утро').click()
  await button(page, 'Настроить автозакупки').click()
  const before = await snapshot()
  const rules = page.getByRole('dialog', { name: 'Автозакупки' })
  await rules.getByRole('button', { name: /^Чай/ }).click()
  await rules.getByLabel(/Если осталось меньше/).fill('3')
  await rules.getByLabel(/Пополнить до/).fill('5')
  await rules.getByLabel('Поставщик').selectOption('wholesale_market')
  const reserve = rules.getByLabel(/Оставить в кассе/)
  await reserve.fill('0')
  const options = rules.getByRole('group', { name: 'Варианты при недоборе минимума' })
  await expect(options.getByRole('button')).toHaveCount(3)
  await expect(options.getByRole('button', { name: /Пропустить заказ/ })).toHaveAttribute('aria-pressed', 'true')
  await options.getByRole('button', { name: /Городской склад/ }).click()
  await expect(rules.getByLabel(/Если нужно/)).toHaveValue('city')
  await expect(rules).toContainText('0 → 5 шт.')
  await options.getByRole('button', { name: /Заказать минимум/ }).click()
  await expect(rules).toContainText('превысит цель на 25 шт.')
  await expect(rules).toContainText('0 → 30 шт.')
  const price = before.offers.find(o => o.productId === 'tea' && o.supplierId === 'wholesale_market')!.unitPrice
  await reserve.fill(((before.cashBalance - 30 * price + 1) / 100).toFixed(2))
  await expect(rules).toContainText('Не хватает 0,01')
  await button(page, 'Перейти к включению').click()
  await expect(button(page, 'Включить · Без закупки')).toBeVisible()
  await button(page, 'Включить · Без закупки').scrollIntoViewIfNeeded()
  await screen(page, 'reserve19-7')
  await button(page, 'Назад к настройкам').click()
  expect(await snapshot()).toEqual(before)
  await button(page, 'Перейти к включению').click()
  await button(page, 'Включить · Без закупки').click()
  await expect(rules.getByRole('status')).toContainText('Не хватает 0,01')
  const saved = await snapshot()
  expect(saved).toMatchObject({ cashBalance: before.cashBalance, supplyCount: before.supplyCount, stock: before.stock })
  await page.reload()
  // При пропуске не было закупки. Первое утро снова открывается с приветствием.
  await button(page, 'Настроить автозакупки').click()
  await rules.getByRole('button', { name: /^Чай/ }).click()
  await button(page, 'Последняя проверка · Чай').click()
  const card = page.getByRole('dialog', { name: /^Настройка автозакупки/ })
  await expect(card).toContainText('Недостаточно денег с учётом резерва')
  await expect(card).toContainText('0,01 ₽')
  expect(await snapshot()).toEqual(saved)
})

test('19.4. П324. Отмена ручной закупки с риском сохраняет корзину и кассу', async ({ page }) => {
  await button(page, 'Начать игру').click()
  await button(page, 'Закупить товары').click()
  await button(page, 'Цены').click()
  await page.getByRole('searchbox').fill('мол')
  await page.getByLabel('Цена · Молоко').fill('55')
  await button(page, 'Сохранить · Молоко').click()
  await expect(page.getByText(/Сейчас 55/)).toBeVisible()
  await button(page, 'Закупка').click()
  await button(page, 'Городской склад · Молоко').click()
  const qty = page.getByRole('textbox', { name: 'Молоко', exact: true })
  await qty.fill('35')
  const pay = await reviewCart(page)
  await expect(page.getByRole('alert')).toContainText('риск убытка 175')
  const before = (await ask(page, 'get_game_snapshot')).payload
  expect(before).toMatchObject({ cart: [{ productId: 'milk', quantity: 35 }] })
  await pay.click()
  await expect(button(page, 'Подтвердить риск и купить')).toBeVisible()
  await button(page, 'Изменить заказ').click()
  await expect(qty).toHaveValue('35')
  expect((await ask(page, 'get_game_snapshot')).payload).toEqual(before)
})

test('19.2. Возврат из прогноза, включение и единственная поставка после перезагрузки', async ({ page }) => {
  const { game, snapshot } = await reachStore(page)
  await ask(page, 'upgrade_to_store', { expectedRevision: game.revision }, 'cmd_upgrade_auto')
  await button(page, 'Следующее утро').click()
  await button(page, 'Настроить автозакупки').click()
  const before = await snapshot()
  const rules = page.getByRole('dialog', { name: 'Автозакупки' })
  const tea = rules.getByRole('button', { name: /^Чай/ })
  const price = before.offers.find(o => o.productId === 'tea' && o.supplierId === 'city_warehouse')!.unitPrice
  await tea.click()
  await rules.getByLabel(/Если осталось меньше/).fill('3')
  await rules.getByLabel(/Пополнить до/).fill('5')
  await rules.getByLabel(/Оставить в кассе/).fill('0')
  await button(page, 'Перейти к включению').click()
  const enable = rules.getByRole('button', { name: /^Включить · Сейчас/ })
  await expect(enable).toBeVisible()
  await expect(rules).toContainText('0 → 5 шт.')
  await enable.scrollIntoViewIfNeeded()
  await screen(page, 'forecast19-7')
  await button(page, 'Назад к настройкам').click()
  await expect(rules.getByLabel(/Пополнить до/)).toHaveValue('5')
  expect(await snapshot()).toEqual(before)
  await button(page, 'Перейти к включению').click()
  await enable.click()
  await expect(tea).toContainText('Включено')
  const paid = await snapshot()
  expect(paid).toMatchObject({ cashBalance: before.cashBalance - price * 5, supplyCount: before.supplyCount + 1,
    lastOperationSequence: before.lastOperationSequence + 1, automationRules: [{ productId: 'tea', enabled: true }] })
  expect(paid.stock.find(i => i.id === 'tea')?.quantity).toBe(5)
  await page.reload()
  await morning(page)
  await button(page, 'Автозакупки').click()
  await expect(tea).toContainText('Включено')
  expect(await snapshot()).toEqual(paid)
  await tea.click()
  await button(page, 'Проверить изменения').click()
  await button(page, 'Применить · Без закупки').click()
  await expect(tea).toBeVisible()
  expect(await snapshot()).toMatchObject({ cashBalance: paid.cashBalance, supplyCount: paid.supplyCount })
})

test('19.3. Автопоставка в торговле, отключение на паузе и восстановление без повторной оплаты', async ({ page }) => {
  const { game, snapshot } = await reachStore(page)
  await ask(page, 'upgrade_to_store', { expectedRevision: game.revision }, 'cmd_upgrade_day_rules')
  await button(page, 'Следующее утро').click()
  await button(page, 'Осмотреть зал').click()
  await ask(page, 'purchase_products', { items: [
    { productId: 'water', supplierId: 'city_warehouse', quantity: 1, expectedUnitPrice: 2000 },
  ] }, 'cmd_one_water')
  await ask(page, 'set_retail_price', { productId: 'water', price: 2000 }, 'cmd_water_price')
  const before = await snapshot()
  const quantity = before.stock.find(i => i.id === 'water')!.quantity
  await ask(page, 'enable_automation_rule', { storeId: before.storeId, expectedRevision: before.revision,
    settings: { productId: 'water', supplierId: 'city_warehouse', threshold: quantity,
      initialTarget: quantity + 2, cashReserve: 0, wholesaleFallback: 'skip' } }, 'cmd_enable_day')
  expect((await snapshot()).supplyCount).toBe(before.supplyCount)
  await button(page, 'Начать торговлю').click()
  await button(page, '×5').click()
  await expect.poll(async () => (await snapshot()).supplyCount, { timeout: 22000 }).toBeGreaterThan(before.supplyCount)
  await button(page, 'Пауза').click()
  await expect(button(page, 'Продолжить')).toBeVisible()
  await button(page, 'Отделы').click()
  const panel = page.getByRole('dialog', { name: 'Отделы' })
  await panel.getByRole('button', { name: /^Вода/ }).click()
  await button(page, 'Отключить автозакупку').click()
  await expect(panel).toContainText('Автозакупка выключена')
  const paused = await snapshot()
  await page.reload()
  await expect(button(page, 'Продолжить торговлю · ×5')).toBeVisible()
  await button(page, 'Посмотреть состояние').click()
  await expect(button(page, 'Продолжить')).toBeVisible()
  expect(await snapshot()).toMatchObject({ cashBalance: paused.cashBalance, supplyCount: paused.supplyCount,
    stock: paused.stock, automationRules: [{ productId: 'water', enabled: false }] })
  await ask(page, 'finish_trading', {}, 'cmd_end_day_rules')
  expect((await snapshot()).supplyCount).toBe(paused.supplyCount)
  expect(await ask(page, 'get_reconciliation')).toMatchObject({ payload: { ok: true } })
})

test('19.5. П86. Из уведомления доступны расчёт и поставка, пропуск показа не повторяет оплату', async ({ page }) => {
  const { game, snapshot } = await reachStore(page)
  await ask(page, 'upgrade_to_store', { expectedRevision: game.revision }, 'cmd_upgrade_notice')
  await button(page, 'Следующее утро').click()
  await button(page, 'Настроить автозакупки').click()
  const rules = page.getByRole('dialog', { name: 'Автозакупки' })
  await rules.getByRole('button', { name: /^Чай/ }).click()
  await rules.getByLabel(/Если осталось меньше/).fill('3')
  await rules.getByLabel(/Пополнить до/).fill('5')
  await rules.getByLabel(/Оставить в кассе/).fill('0')
  const before = await snapshot()
  await button(page, 'Перейти к включению').click()
  await rules.getByRole('button', { name: /^Включить · Сейчас/ }).click()
  await button(page, 'Пропустить показ').click()
  const paid = await snapshot()
  expect(paid).toMatchObject({ cashBalance: before.cashBalance - 40000, supplyCount: before.supplyCount + 1 })
  const notices = rules.getByRole('region', { name: 'Решения автозакупок' })
  await expect(notices).toContainText('На полке 0 → 5 шт.')
  await screen(page, 'delivery19-7')
  await notices.getByRole('button', { name: 'Расчёт' }).click()
  await expect(page.getByRole('dialog', { name: /^Настройка автозакупки/ })).toContainText('Заказ проведён')
  await page.keyboard.press('Escape')
  await notices.getByRole('button', { name: 'Поставка' }).click()
  await expect(page.getByRole('dialog', { name: /^Закупка ·/ })).toContainText('Чай')
  await page.reload()
  await morning(page)
  await expect(button(page, 'Пропустить показ')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Решения автозакупок' })).toHaveCount(0)
  expect(await snapshot()).toEqual(paid)
})

test('19.5. П328–П329. Удаление после пропуска сохраняет проверку и причину в IndexedDB', async ({ page }) => {
  const { game, snapshot } = await reachStore(page)
  await ask(page, 'upgrade_to_store', { expectedRevision: game.revision }, 'cmd_upgrade_archive')
  await button(page, 'Следующее утро').click()
  await button(page, 'Настроить автозакупки').click()
  const before = await snapshot()
  const rules = page.getByRole('dialog', { name: 'Автозакупки' })
  const tea = rules.getByRole('button', { name: /^Чай/ })
  await tea.click()
  await rules.getByLabel(/Если осталось меньше/).fill('3')
  await rules.getByLabel(/Пополнить до/).fill('5')
  await rules.getByLabel(/Оставить в кассе/).fill((before.cashBalance / 100).toFixed(2))
  await button(page, 'Перейти к включению').click()
  await button(page, 'Включить · Без закупки').click()
  await expect(rules).toContainText('Не хватает 400')
  await expect(button(page, 'Пропустить показ')).toHaveCount(0)
  await tea.click()
  await button(page, 'Удалить правило').click()
  await button(page, 'Назад к настройкам').click()
  await expect(rules.getByLabel(/Пополнить до/)).toHaveValue('5')
  await button(page, 'Удалить правило').click()
  await button(page, 'Удалить правило · Чай').click()
  await expect(tea).toContainText('Настроить правило')
  await page.reload()
  await button(page, 'Настроить автозакупки').click()
  const restored = await snapshot()
  expect(restored.automationRules).toBeUndefined()
  expect(restored).toMatchObject({ cashBalance: before.cashBalance, stock: before.stock, supplyCount: before.supplyCount })
  await button(page, 'История проверок').click()
  const journal = page.getByRole('dialog', { name: 'Журнал', exact: true })
  await button(page, 'Фильтры').click()
  await button(page, 'Предупреждение').click()
  await button(page, 'Недостаточно денег с учётом резерва').click()
  await journal.getByRole('button', { name: /Чай · Недостаточно денег/ }).click()
  const check = page.getByRole('dialog', { name: /^Настройка автозакупки/ })
  await expect(check).toContainText('5 × 80 ₽ = 400 ₽')
  await expect(check).toContainText('Фиксированная цель')
  await screen(page, 'history19-7')
})

async function reachNetwork(page: Page, fixedSecondStore = false, copyRule = false) {
  const { game, snapshot, development } = await reachStore(page)
  test.setTimeout(180000)
  const click = (name: string) => button(page, name).click({ timeout: 6000 })
  const run = async (name: string, fields: object, id: string) => {
    expect(await ask(page, name, fields, 'cmd_net_' + id)).toMatchObject({
      type: 'commit_batch', payload: { commandResult: { status: 'accepted' } },
    })
  }
  await run('upgrade_to_store', { expectedRevision: game.revision }, 'store')
  let state = await snapshot()
  for (let d = 0; d < 22 && (state.upgrade.profit < 3000000 || state.cashBalance < 3500000); d++) {
    await run('next_morning', {}, 'day' + d)
    if (copyRule && d === 0) await run('save_automation_rule', { storeId: state.storeId, settings: {
      productId: 'milk', supplierId: 'city_warehouse', threshold: 3, initialTarget: 5,
      cashReserve: 0, wholesaleFallback: 'skip',
    } }, 'rule')
    state = await snapshot()
    const targets = [22, 30, 18, 19, 28, 16, 16, 16, 13, 11]
    let remaining: number = state.cashBalance
    const items = state.stock.flatMap((row, i) => {
      const quantity = Math.min(Math.floor(remaining / row.basePurchasePrice), targets[i]! - row.quantity)
      if (quantity <= 0) return []
      remaining -= quantity * row.basePurchasePrice
      return [{ productId: row.id, supplierId: 'city_warehouse', quantity, expectedUnitPrice: row.basePurchasePrice }]
    })
    if (items.length) await run('purchase_products', { items }, 'buy' + d)
    await run('start_trading', {}, 'start' + d)
    await run('finish_trading', {}, 'finish' + d)
    state = await snapshot()
  }
  expect(state.upgrade.profit).toBeGreaterThanOrEqual(3000000)
  expect(state.cashBalance).toBeGreaterThanOrEqual(3500000)
  if (state.cashBalance > 3500000) await run('withdraw_money', { amount: state.cashBalance - 3500000 }, 'cash')
  const before = await snapshot()
  const open = async () => {
    await development.click({ timeout: 5000 })
    await click('Распределить деньги')
  }
  await open()
  const field = page.getByLabel('Перевод в магазин № 2, ₽')
  await expect(field).toHaveValue('5000')
  await click('Поровну')
  await expect(field).toHaveValue('10000')
  await click('Максимум')
  await expect(field).toHaveValue('15000')
  for (const invalid of ['4999,99', '15000,01']) {
    await field.fill(invalid)
    await expect(button(page, 'Выбрать настройки')).toBeDisabled()
    await expect(page.getByRole('alert')).toContainText('0,01')
  }
  await field.fill('8000')
  await expect(page.getByRole('dialog')).toContainText('12 000')
  await screen(page, 'split18-3')
  await click('Выбрать настройки')
  await page.getByLabel('Скопировать цены магазина № 1').check()
  await screen(page, 'settings18-3')
  await click('Проверить открытие')
  await click('Отложить')
  expect(await snapshot()).toEqual(before)

  // Сбой последней записи в общей транзакции должен отменить обе кассовые операции.
  await page.workers()[0]!.evaluate(() => {
    const add = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'transfers') throw new DOMException('Test quota', 'QuotaExceededError')
      return add.apply(this, args)
    }
  })
  const action = { expectedRevision: before.revision, amount: 500000, copyPrices: false, copyRules: copyRule }
  expect(await ask(page, 'open_second_store', action, 'cmd_net_fault')).toMatchObject({ type: 'error' })
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Итоги дня' })).toBeVisible()
  expect(await snapshot()).toEqual(before)
  await run('withdraw_money', { amount: 1000000 }, 'minimum')
  const boundary = await snapshot()
  expect(boundary.cashBalance).toBe(2500000)
  await open()
  await expect(field).toHaveCount(0)
  await expect(button(page, 'Поровну')).toHaveCount(0)
  await screen(page, 'fixed18-3')
  await click('Выбрать настройки')
  await expect(page.getByLabel('Начальные цены')).toBeChecked()
  if (copyRule) {
    await expect(page.getByLabel('Без правил', { exact: true })).toBeChecked()
    await page.getByLabel('Скопировать правила магазина № 1').check()
  }
  await click('Проверить открытие')
  const pay = button(page, 'Вложить 15 000 ₽ · открыть завтра')
  await expect(pay).toBeInViewport({ ratio: 1 })
  await screen(page, 'confirm18-3')
  await pay.click()
  const pending = page.getByText('Магазин № 2 · Открытие завтра')
  await expect(pending).toBeVisible()
  const paid = await snapshot()
  expect(paid).toMatchObject({ cashBalance: 500000, invested: 2500000, accrued: 70000,
    lastOperationSequence: boundary.lastOperationSequence + 3, second: { cashBalance: 500000, activationDay: before.day + 1 } })
  expect(paid.stock).toEqual(before.stock)
  await page.reload()
  await expect(pending).toBeVisible()
  expect(await snapshot()).toEqual(paid)
  await screen(page, 'pending18-3')
  await click('Открытие сети →')
  const log = page.getByRole('dialog', { name: 'Журнал', exact: true })
  await expect(log).toContainText('Стартовая касса второго магазина')
  await expect(log).toContainText('Перевод во второй магазин')
  await page.keyboard.press('Escape')
  if (fixedSecondStore) await seed(page)
  await click('Следующее утро')
  await expect(page.getByRole('dialog', { name: 'Магазин № 2 открыт' })).toBeVisible()
  const start = await snapshot()
  expect(start.cashBalance).toBe(500000)
  expect(start.second!.cashBalance).toBe(500000)
  expect(start.second!.stock.map(i => i.quantity)).toEqual(Array(10).fill(0))
  await screen(page, 'first18-3')
  await click('Добавить в корзину')
  await expect(page.getByRole('heading', { name: 'Закупка товаров' })).toBeVisible()
  const draft = await snapshot()
  expect(draft.second!.cart.reduce((n, i) => n + i.quantity, 0)).toBe(78)
  expect(draft.second!.cashBalance).toBe(500000)
  expect(draft.cart).toHaveLength(0)
  await page.reload()
  await morning(page)
  expect(await snapshot()).toEqual(draft)
  await click('Закупить товары')
  await (await reviewCart(page)).click()
  await morning(page)
  const stocked = await snapshot()
  expect(stocked.second!.cashBalance).toBe(102000)
  expect(stocked.cashBalance).toBe(500000)
  expect(stocked.stock).toEqual(before.stock)
  return { click, run, snapshot, stocked }
}

test('19.6. П107, П114, П229. Копия после перезагрузки, фильтр и закупка второй точки', async ({ page }) => {
  const { click, snapshot, stocked } = await reachNetwork(page, false, true)
  const first = stocked.automationRules!.find(r => r.storeId === stocked.storeId)!
  const second = stocked.second!
  const copy = stocked.automationRules!.find(r => r.storeId === second.storeId)!
  expect(copy).toMatchObject({ copiedFrom: first.id, enabled: false, threshold: 3, initialTarget: 5 })
  expect(copy.id).not.toBe(first.id)
  await click('Сеть')
  const openRules = page.getByRole('button', { name: /^Автозакупки сети/ })
  await expect(openRules).toContainText('Включено 0')
  await openRules.click()
  const rules = page.getByRole('dialog', { name: 'Автозакупки' })
  const stores = rules.getByRole('region', { name: /^Товары магазина №/ })
  await expect(stores.getByRole('button')).toHaveCount(20)
  await screen(page, 'network19-7')
  await rules.getByRole('navigation', { name: 'Правила магазинов' }).getByRole('button', { name: /^Магазин № 2/ }).click()
  await expect(stores.getByRole('button')).toHaveCount(10)
  const milk = second.stock.find(row => row.id === 'milk')!
  const row = stores.getByRole('button', { name: /^Молоко/ })
  await row.click()
  await expect(rules.getByLabel(/Пополнить до/)).toHaveValue('5')
  await rules.getByLabel(/Если осталось меньше/).fill(String(milk.quantity + 1))
  await rules.getByLabel(/Пополнить до/).fill(String(milk.quantity + 2))
  await click('Перейти к включению')
  await rules.getByRole('button', { name: /^Включить · Сейчас/ }).click()
  await expect(row).toContainText('Включено')
  await rules.getByRole('button', { name: 'Закрыть', exact: true }).click()
  await expect(openRules).toContainText('Включено 1')
  const paid = await snapshot()
  expect(paid).toMatchObject({ cashBalance: stocked.cashBalance, stock: stocked.stock,
    second: { cashBalance: second.cashBalance - 2 * milk.basePurchasePrice } })
  expect(paid.second!.stock.find(item => item.id === 'milk')!.quantity).toBe(milk.quantity + 2)
  expect(paid.automationRules!.find(rule => rule.id === first.id)).toEqual(first)
  await click('Магазин № 1')
  const notices = page.getByRole('region', { name: 'Решения автозакупок' })
  await expect(notices).toContainText('Магазин № 2 · Молоко')
  await notices.getByRole('button', { name: 'Расчёт' }).click()
  await expect(page.getByRole('dialog', { name: /^Настройка автозакупки/ })).toContainText('Точка № 2')
  await page.keyboard.press('Escape')
  await notices.getByRole('button', { name: 'Поставка' }).click()
  const supply = page.getByRole('dialog', { name: /^Закупка ·/ })
  await expect(supply).toContainText('Точка № 2')
  await expect(supply).toContainText('Молоко')
  await page.keyboard.press('Escape')
  await click('Сеть')
  await expect(openRules).toContainText('Включено 1')
  await page.reload()
  await expect(openRules).toContainText('Включено 1')
  expect(await snapshot()).toEqual(paid)
})

test('18.3. П102–П106, П108, П331–П334. Распределение, откат, повторная загрузка и первая закупка', async ({ page }) => {
  const { click, run, snapshot } = await reachNetwork(page)
  await click('Магазин № 1')
  await expect(page.getByRole('heading', { name: 'Магазин № 1' })).toBeVisible()
  await expect(button(page, 'Начать торговлю в сети')).toBeInViewport({ ratio: 1 })
  await expect(button(page, 'Автозакупки')).toBeInViewport({ ratio: 1 })
  await click('Начать торговлю в сети')
  await expect(button(page, 'Пауза')).toBeVisible()
  await run('finish_trading', {}, 'both')
  await expect(page.getByRole('heading', { name: 'Итоги дня' })).toBeVisible()
  const evening = await snapshot()
  expect(evening.accrued).toBe(140000)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Итоги дня' })).toBeVisible()
  expect(await snapshot()).toEqual(evening)
  expect(await ask(page, 'get_reconciliation')).toMatchObject({ payload: { ok: true } })
})

test('18.4. П110–П112. Корзины, четыре очереди, общий день, пауза и восстановление режима', async ({ page }) => {
  const { click, snapshot, stocked } = await reachNetwork(page)
  const view = () => page.evaluate(() => (window as unknown as {
    currentView: import('../../src/contracts/save').SaveView
  }).currentView)
  await click('Закупить товары')
  await click('Городской склад · Молоко')
  await page.locator('#qty-milk').fill('3')
  await expect.poll(async () => (await snapshot()).second?.cart[0]?.quantity).toBe(3)
  await click('Магазин № 1')
  await expect(page.locator('#qty-milk')).toHaveValue('')
  await click('Городской склад · Молоко')
  await page.locator('#qty-milk').fill('7')
  await expect.poll(async () => (await snapshot()).cart[0]?.quantity).toBe(7)
  await click('Магазин № 2')
  await expect(page.locator('#qty-milk')).toHaveValue('3')
  await click('Цены')
  await click('Магазин № 1')
  await expect(page.getByRole('heading', { name: 'Розничные цены' })).toBeVisible()
  await click('Закупка')
  await expect(page.locator('#qty-milk')).toHaveValue('7')
  await click('Сеть')
  await click('Разделы · Магазин № 2')
  await screen(page, 'sections18-4')
  await click('Журнал магазина →')
  await expect(page.getByLabel('Точка журнала')).toHaveValue('store_002')
  await page.keyboard.press('Escape')
  if (await page.getByRole('dialog').count()) await page.keyboard.press('Escape')
  expect((await snapshot()).second!.cashBalance).toBe(stocked.second!.cashBalance)
  await click('Начать торговлю в сети')
  await expect.poll(async () => (await snapshot()).gameTimeMs, { timeout: 16000 }).toBeGreaterThan(9500)
  await click('Пауза')
  await expect(button(page, 'Продолжить')).toBeVisible()
  const paused = await view()
  const state = await snapshot()
  expect(paused.total).toBeGreaterThanOrEqual(200)
  expect(paused.total).toBeLessThanOrEqual(280)
  expect(paused.network!.activity[1].purchased).toBe(398000)
  expect(paused.network!.activity.reduce((sum, a) => sum + a.revenue, 0)).toBe(state.revenue)
  await screen(page, 'network18-4')
  await page.getByRole('article', { name: 'Магазин № 2' }).getByRole('button', { name: /ещё|Принято поставок/ }).click()
  const alerts = page.getByRole('dialog', { name: 'Магазин № 2' })
  await expect(alerts).toContainText('На закупки сегодня потрачено')
  await screen(page, 'messages18-4')
  await click('Финансы магазина')
  await expect(alerts).toContainText('Себестоимость продаж')
  await click('Остатки и дефицит')
  await expect(alerts).toContainText('Напитки')
  await page.keyboard.press('Escape')
  for (const [i, floor] of [paused.street, paused.network!.secondFloor].entries()) {
    await click('Магазин № ' + (i + 1))
    for (const [lane, line] of [floor.queue, floor.secondLane].entries()) {
      const expected = 'Касса ' + (lane + 1) + ' · Визит № ' + line[0]!.number + ' '
      await expect(page.getByRole('button', { name: new RegExp('^' + expected) })).toBeVisible()
    }
  }
  await expect.poll(async () => (await view()).network?.mode).toBe('store_002')
  await expect(button(page, 'История визитов')).toBeInViewport({ ratio: 1 })
  await screen(page, 'hall18-4')
  await click('История визитов')
  const history = page.getByRole('dialog', { name: 'История визитов' })
  const sale = paused.street.history.find(v => v.storeId === 'store_002' && v.revenue > 0)
  if (sale) {
    await history.getByRole('button', { name: new RegExp('№ ' + sale.number + ' ·') }).click()
    await history.getByRole('button', { name: /Чек на/ }).click()
    const receipt = page.getByRole('dialog', { name: 'Поставки и визиты' })
    await expect(receipt).toContainText('Магазин № 2')
    await expect(receipt).toContainText('Чек №')
    await page.keyboard.press('Escape')
  }
  await page.keyboard.press('Escape')
  expect(await snapshot()).toEqual(state)
  await page.reload()
  await click('Посмотреть состояние')
  await expect(button(page, 'Магазин № 2')).toHaveAttribute('aria-pressed', 'true')
  expect(await snapshot()).toEqual(state)
  const restored = await view()
  expect(restored.network!.secondFloor).toEqual(paused.network!.secondFloor)
  expect(restored.network!.activity).toEqual(paused.network!.activity)
  expect(restored.street.queue).toEqual(paused.street.queue)
  expect(restored.street.secondLane).toEqual(paused.street.secondLane)
  await click('×5')
  await click('Продолжить')
  await click('Магазин № 1')
  await click('Сеть')
  await expect.poll(async () => (await view()).processed).toBeGreaterThan(paused.processed + 10)
  await click('Завершить день')
  await click('Подтвердить завершение')
  await expect(page.getByRole('heading', { name: 'Итоги дня' })).toBeVisible()
  const end = await view()
  expect(end.processed).toBe(paused.total)
  expect(end.network!.activity.reduce((sum, a) => sum + a.gross, 0)).toBe((await snapshot()).grossProfit)
  expect(await ask(page, 'get_reconciliation')).toMatchObject({ payload: { ok: true } })
})

test('18.5. Перевод, откат, журнал, сравнение за период и сверка обеих касс', async ({ page }) => {
  const { click, run, snapshot } = await reachNetwork(page, true)
  const esc = () => page.keyboard.press('Escape')
  const launch = () => click('Перевод между магазинами')
  const dialog = page.getByRole('dialog', { name: 'Перевод между магазинами' })
  const field = page.getByLabel('Сумма перевода, ₽')
  await click('Финансы')
  await launch()
  await expect(dialog.getByRole('alert')).toContainText('уже была закупка')
  await expect(field).toBeDisabled()
  await esc()
  await esc()
  await run('start_trading', {}, 't_start')
  await run('finish_trading', {}, 't_end')
  const evening = page.getByRole('heading', { name: 'Итоги дня' })
  await expect(evening).toBeVisible()
  const before = await snapshot()
  const period = { start: before.day, end: before.day }
  const action = { fromStoreId: 'store_001', toStoreId: 'store_002', expectedRevision: before.revision, amount: 200000 }
  await page.workers()[0]!.evaluate(() => {
    const add = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'transfers') throw new DOMException('Test quota', 'QuotaExceededError')
      return add.apply(this, args)
    }
  })
  expect(await ask(page, 'transfer_money', action, 'cmd_failed_transfer')).toMatchObject({ type: 'error' })
  await page.reload()
  await expect(evening).toBeVisible()
  expect(await snapshot()).toEqual(before)
  await launch()
  await field.fill(String(before.cashBalance / 100 + 1))
  await expect(dialog.getByRole('alert')).toContainText('Не хватает')
  await field.fill('2000')
  await click('Поменять направление')
  await expect(dialog).toContainText('Из магазина № 2')
  await click('Поменять направление')
  const send = dialog.getByRole('button', { name: /^Перевести .*из № 1 в № 2/ })
  await expect(send).toBeEnabled()
  await screen(page, 'transfer18-5')
  await click('Отмена')
  expect(await snapshot()).toEqual(before)
  await launch()
  await field.fill('2000')
  await send.click()
  await expect(dialog).toContainText('Переведено')
  const after = await snapshot()
  expect(after).toMatchObject({ cashBalance: before.cashBalance - 200000,
    second: { cashBalance: before.second!.cashBalance + 200000 }, personalBalance: before.personalBalance,
    withdrawalLimit: before.withdrawalLimit, operatingProfit: before.operatingProfit,
    lastOperationSequence: before.lastOperationSequence + 2 })
  await click('Обе стороны перевода →')
  const card = page.getByRole('dialog', { name: /^Списание по переводу/ })
  await expect(card).toContainText('Получатель № 2')
  await screen(page, 'pair18-5')
  await card.getByRole('button', { name: /Зачисление по переводу/ }).click()
  await expect(page.getByRole('dialog', { name: /^Зачисление по переводу/ })).toContainText('Отправитель № 1')
  await esc()
  await esc()
  await click('Готово')
  await page.reload()
  await expect(evening).toBeVisible()
  expect(await snapshot()).toEqual(after)
  const transferId = 'transfer_' + String(before.lastOperationSequence + 1).padStart(3, '0')
  expect(await ask(page, 'journal_card', { id: transferId, through: after.lastEventSequence }))
    .toMatchObject({ payload: { card: { group: [{ delta: -200000 }, { delta: 200000 }] } } })
  await click('К отчёту сети')
  await click('Сравнить магазины')
  const compare = page.getByRole('region', { name: 'Сравнение магазинов' })
  await expect(compare).toContainText('Конверсия')
  const select = page.getByLabel('Период отчёта')
  await select.selectOption('yesterday')
  await expect(compare).toContainText('нет торговых дней')
  await select.selectOption('network')
  await expect(compare).not.toContainText('нет торговых дней')
  await compare.evaluate(element => element.scrollIntoView({ block: 'start' }))
  await screen(page, 'compare18-5')
  await click('Конверсия +')
  await expect(compare).toContainText('× 100%')
  await click('Конверсия −')
  await compare.getByRole('button', { name: /^Выручка · Магазин № 2/ }).click()
  await expect(page.getByLabel('Точка журнала')).toHaveValue('store_002')
  await esc()
  await select.selectOption('all')
  await expect(compare.getByRole('heading', { name: /Сравнение · дни 1–/ })).toBeVisible()
  await compare.locator('summary').click()
  await compare.locator('details').evaluate(element => element.scrollIntoView({ block: 'start' }))
  await screen(page, 'tenure18-5')
  await click('Сверить точки и сеть')
  const audit = page.getByRole('dialog', { name: 'Проверка баланса' })
  await expect(audit).toContainText('Обе точки и сеть сверены')
  await expect(audit.getByRole('alert')).toHaveCount(0)
  await screen(page, 'audit18-5')
  await esc()
  expect(await ask(page, 'audit_period', { ...period, through: after.lastEventSequence }))
    .toMatchObject({ payload: { status: 'verified', differentDays: [] } })
  await click('Следующее утро')
  await click('Финансы')
  await launch()
  await field.fill('0,01')
  await send.click()
  await expect(dialog).toContainText('Переведено')
  expect((await snapshot()).cashBalance).toBe(after.cashBalance - 1)
  await click('Готово')
  await launch()
  await click('Поменять направление')
  await click('Всё')
  await dialog.getByRole('button', { name: /^Перевести .*из № 2 в № 1/ }).click()
  await expect(dialog).toContainText('Переведено')
  expect((await snapshot()).second!.cashBalance).toBe(0)
  await click('Готово')
  await esc()
  await run('start_trading', {}, 't_debt_start')
  await run('finish_trading', {}, 't_debt_end')
  await expect(evening).toBeVisible()
  const debt = await snapshot()
  expect(debt.second!.maintenanceDebt).toBe(70000)
  await launch()
  await click('Поменять направление')
  await expect(dialog.getByRole('alert')).toContainText('долг')
  await expect(field).toBeDisabled()
  await screen(page, 'debt18-5')
  await click('Поменять направление')
  await field.fill('700')
  await send.click()
  await expect(dialog).toContainText('Переведено')
  expect((await snapshot()).second).toMatchObject({ cashBalance: 70000, maintenanceDebt: 70000 })
})

type Snapshot = import('../../src/contracts/economy').GameSnapshot

// Расходуем запас и оплачиваем содержание в обычной игре, без правки IndexedDB.
async function reachBankruptcy(page: Page, snapshot: () => Promise<Snapshot>) {
  let state = await snapshot()
  for (let d = 0; d < 36 && !state.bankrupt; d++) {
    const commands = state.phase === 'evening' ? ['next_morning', 'start_trading', 'finish_trading'] :
      ['start_trading', 'finish_trading']
    for (const name of commands) {
      expect(await ask(page, name, {}, 'cmd_stop_' + d + '_' + name)).toMatchObject({
        type: 'commit_batch', payload: { commandResult: { status: 'accepted' } },
      })
    }
    state = await snapshot()
  }
  expect(state.bankrupt).toBe(true)
  await expect(page.getByRole('heading', { name: 'Банкротство' })).toBeVisible()
  await expect(button(page, 'Следующее утро')).toHaveCount(0)
  await page.reload()
  await expect(button(page, 'Товар под реализацию')).toBeVisible()
  expect(await snapshot()).toEqual(state)
  return state
}

test('19.6. П125. Приостановка в двух магазинах и выборочное включение после загрузки', async ({ page }) => {
  const { click, run, snapshot, stocked } = await reachNetwork(page, true)
  test.setTimeout(240000)
  for (const storeId of [stocked.storeId, stocked.second!.storeId]) {
    await run('enable_automation_rule', { storeId, expectedRevision: (await snapshot()).revision,
      settings: { productId: 'milk', supplierId: 'city_warehouse', threshold: 10, initialTarget: 30,
        cashReserve: 5000000, wholesaleFallback: 'skip' } }, 'rule_' + storeId)
  }
  await reachBankruptcy(page, snapshot)
  await click('Товар под реализацию')
  const dialog = page.getByRole('dialog', { name: 'Товар под реализацию' })
  await expect(dialog).toContainText('До приёмки приостановим')
  await dialog.getByRole('radio').last().check()
  await click('Принять 180 шт. в магазин № 2')
  await click('Следующее утро')
  const paused = page.getByRole('region', { name: 'Приостановленные автозакупки' })
  await expect(paused).toBeVisible()
  const before = await snapshot()
  expect(before.automationRules!.filter(r => r.pausedByRecovery === before.recovery!.id)).toHaveLength(2)
  await page.reload()
  await expect(paused).toContainText('Магазин № 1 · Приостановлено 1')
  await paused.locator('summary').filter({ hasText: 'Магазин № 2' }).click()
  await screen(page, 'recovery19-7')
  await click('Проверить · Молоко · № 2')
  const rules = page.getByRole('dialog', { name: 'Автозакупки' })
  await expect(rules).toContainText('После получения помощи')
  await click('Перейти к включению')
  await expect(rules).toContainText('27 шт.')
  expect(await snapshot()).toEqual(before)
  await click('Включить · Без закупки')
  await expect(rules.getByRole('status')).toContainText('Правило включено')
  await rules.getByRole('button', { name: 'Закрыть', exact: true }).click()
  await expect(paused).toContainText('Магазин № 2 · Приостановлено 0')
  const after = await snapshot()
  expect(after.automationRules!.filter(r => r.enabled)).toMatchObject([{ storeId: stocked.second!.storeId }])
  expect(after.automationRules!.filter(r => r.pausedByRecovery)).toMatchObject([{ storeId: stocked.storeId }])
  expect(after).toMatchObject({ cashBalance: before.cashBalance, second: before.second, recovery: before.recovery })
  await page.reload()
  await expect(paused).toContainText('Магазин № 1 · Приостановлено 1')
  expect(await snapshot()).toEqual(after)
})

test('18.7. П119, П319–П322. Магазин, возврат, ожидание и повторная партия', async ({ page }) => {
  const { game, snapshot } = await reachStore(page)
  test.setTimeout(180000)
  const click = (name: string) => button(page, name).click()
  await ask(page, 'upgrade_to_store', { expectedRevision: game.revision }, 'cmd_shop_stop')
  const stopped = await reachBankruptcy(page, snapshot)
  await click('Новая игра')
  await click('Отмена')
  expect(await snapshot()).toEqual(stopped)
  await click('Товар под реализацию')
  const offer = page.getByRole('dialog', { name: 'Товар под реализацию' })
  await expect(offer).toContainText('8 085')
  await expect(offer).toContainText('5 445')
  await expect(offer).toContainText('2 640')
  await screen(page, 'shop18-7')
  await click('Принять 100 шт. в магазин')
  await click('Следующее утро')
  await expect(button(page, 'Вернуть остаток')).toBeVisible()
  const first = await snapshot()
  expect(first.recovery!.items.reduce((sum, i) => sum + i.quantity, 0)).toBe(100)
  await click('Вернуть остаток')
  await click('Подтвердить возврат')
  await expect(button(page, 'Дождаться следующего утра')).toBeVisible()
  await screen(page, 'waiting18-7')
  await click('Дождаться следующего утра')
  await click('Подтвердить ожидание')
  await expect(button(page, 'Товар под реализацию')).toBeVisible()
  expect(await snapshot()).toMatchObject({ day: first.day + 1, accrued: 0, cashBalance: first.cashBalance,
    maintenanceDebt: first.maintenanceDebt, recovery: { grace: 2 }, bankrupt: true })
  await click('Товар под реализацию')
  await click('Принять 100 шт. в магазин')
  await expect(button(page, 'Вернуть остаток')).toBeVisible()
  await page.reload()
  await expect(button(page, 'Вернуть остаток')).toBeVisible()
  expect((await snapshot()).recovery!.batchId).not.toBe(first.recovery!.batchId)
  expect(await ask(page, 'get_reconciliation')).toMatchObject({ payload: { ok: true } })
})

test('18.7. П69, П71, П120. Банкротство сети, выбор второй точки, цены и расчёты после загрузки', async ({ page }) => {
  const { click, run, snapshot } = await reachNetwork(page, true)
  test.setTimeout(240000)
  const stopped = await reachBankruptcy(page, snapshot)
  await expect(page.getByText('Сеть остановлена')).toBeVisible()
  await screen(page, 'stop18-7')
  await click('Товар под реализацию')
  const dialog = page.getByRole('dialog', { name: 'Товар под реализацию' })
  await expect(dialog).toContainText('14 685')
  await expect(dialog).toContainText('9 900')
  await expect(dialog).toContainText('4 785')
  const radios = dialog.getByRole('radio')
  await expect(radios).toHaveCount(2)
  await expect(radios.nth(stopped.maintenanceDebt <= stopped.second!.maintenanceDebt ? 0 : 1)).toBeChecked()
  await radios.first().check()
  await expect(button(page, 'Принять 180 шт. в магазин № 1')).toBeVisible()
  await radios.last().check()
  await expect(dialog).not.toContainText('Пока нет данных')
  await screen(page, 'recipient18-7')
  await click('Отмена')
  expect(await snapshot()).toEqual(stopped)
  await click('Товар под реализацию')
  await radios.last().check()
  const confirm = button(page, 'Принять 180 шт. в магазин № 2')
  await confirm.scrollIntoViewIfNeeded()
  await expect(confirm).toBeInViewport({ ratio: 1 })
  await screen(page, 'confirm18-7')
  await confirm.click()
  await expect(button(page, 'Следующее утро')).toBeVisible()
  const accepted = await snapshot()
  expect(accepted).toMatchObject({ cashBalance: stopped.cashBalance, second: stopped.second,
    personalBalance: stopped.personalBalance, maintenanceDebt: stopped.maintenanceDebt, achievements: stopped.achievements,
    recovery: { storeId: 'store_002', grace: 2 }, bankrupt: false })
  expect(accepted.recovery!.items.reduce((sum, i) => sum + i.quantity, 0)).toBe(180)
  await click('Следующее утро')
  await page.locator('summary').filter({ hasText: 'Остатки партии и цены' }).click()
  const price = page.getByLabel('Цена · Молоко', { exact: true })
  await price.fill('80,99')
  await expect(button(page, 'Сохранить · Молоко')).toBeDisabled()
  await price.fill('81')
  await click('Сохранить · Молоко')
  await expect.poll(async () => (await snapshot()).recovery!.items.find(i => i.productId === 'milk')?.price).toBe(8100)
  await page.reload()
  await expect(button(page, 'Вернуть остаток')).toBeVisible()
  const saved = await snapshot()
  expect(saved.recovery!.items.find(i => i.productId === 'milk')?.price).toBe(8100)
  await run('start_trading', {}, 'aid_start')
  await run('finish_trading', {}, 'aid_close')
  await expect(page.getByText('Льготный день · начислено 0 ₽')).toBeVisible()
  const result = await snapshot()
  expect(result).toMatchObject({ accrued: 0, recovery: { storeId: 'store_002', grace: 1 } })
  expect(result.revenue).toBeGreaterThan(0)
  const report = (await ask(page, 'get_period_report', { start: result.day, end: result.day })).payload
  expect(report).toMatchObject({ verified: true, stores: [{ revenue: 0, supplierPayments: 0 },
    { revenue: result.revenue, supplierPayments: result.costOfGoodsSold }] })
  await page.reload()
  await expect(page.getByText('Льготный день · начислено 0 ₽')).toBeVisible()
  expect(await snapshot()).toEqual(result)
  expect(await ask(page, 'get_reconciliation')).toMatchObject({ payload: { ok: true } })
  await screen(page, 'grace18-7')
})



