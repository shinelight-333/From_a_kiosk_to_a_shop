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

async function morning(page: Page) {
  await expect(page.getByRole('heading', { name: 'На полках' })).toBeVisible()
}

async function screen(page: Page, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath(name + '.png'), fullPage: true })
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
  await page.getByRole('textbox', { name: 'Вода' }).fill('999')
  await expect(button(page, 'Купить')).toBeDisabled()
  await click('По 20 шт. со склада')
  await expect(button(page, 'Купить')).toBeEnabled()
  await page.reload()
  await morning(page)
  await click('Закупить товары')
  await expect(page.getByRole('textbox', { name: 'Вода' })).toHaveValue('20')
  await click('Купить')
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
  await button(page, 'Купить').click()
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
