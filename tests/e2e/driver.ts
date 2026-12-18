import { expect, type Page } from '@playwright/test'

// Используем настоящий Worker приложения без отладочного API в рабочей сборке.
export async function observe(page: Page) {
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

export async function ask(page: Page, name: string, fields = {}, commandId?: string) {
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

export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

export async function seed(page: Page) {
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

export async function growKiosk(page: Page, onMorning?: (level: number) => Promise<void>) {
  const snapshot = async () => (await ask(page, 'get_game_snapshot')).payload as import('../../src/contracts/economy').GameSnapshot
  let game = await snapshot()
  for (let day = 1; day <= 14 && !game.upgrade.eligible; day++) {
    if (day > 1) await ask(page, 'next_morning', {}, 'cmd_next_' + day)
    if (onMorning) await onMorning(game.earnedOn.length)
    const items = game.stock.filter(i => i.quantity < 19).map(i => ({
      productId: i.id, supplierId: 'city_warehouse', quantity: 19 - i.quantity, expectedUnitPrice: i.basePurchasePrice,
    }))
    if (items.length) await ask(page, 'purchase_products', { items }, 'cmd_buy_' + day)
    await ask(page, 'start_trading', {}, 'cmd_start_' + day)
    await ask(page, 'finish_trading', {}, 'cmd_finish_' + day)
    game = await snapshot()
  }
  expect(game.upgrade.eligible).toBe(true)
  return { game, snapshot }
}

export async function growStore(page: Page, kiosk: Awaited<ReturnType<typeof growKiosk>>, copyRule = false) {
  const { game, snapshot } = kiosk
  const run = async (name: string, fields: object, id: string) => {
    expect(await ask(page, name, fields, 'cmd_net_' + id)).toMatchObject({
      type: 'commit_batch', payload: { commandResult: { status: 'accepted' } },
    })
  }
  if (!game.storeOpeningDay) await run('upgrade_to_store', { expectedRevision: game.revision }, 'store')
  let state = await snapshot()
  for (let d = 0; d < 22 && (state.upgrade.profit < 3000000 || state.cashBalance < 3500000); d++) {
    if (state.phase === 'evening') await run('next_morning', {}, 'day' + d)
    if (copyRule && d === 0) await run('save_automation_rule', { storeId: state.storeId, settings: {
      productId: 'milk', supplierId: 'city_warehouse', threshold: 3, initialTarget: 5,
      cashReserve: 0, wholesaleFallback: 'skip',
    } }, 'rule')
    state = await snapshot()
    const targets = [22, 30, 18, 19, 28, 16, 16, 16, 13, 11]
    let remaining: number = state.cashBalance
    const items = state.stock.flatMap((row, i) => {
      const price = state.offers.find(o => o.productId === row.id && o.supplierId === 'city_warehouse')!.unitPrice
      const quantity = Math.min(Math.floor(remaining / price), targets[i]! - row.quantity)
      if (quantity <= 0) return []
      remaining -= quantity * price
      return [{ productId: row.id, supplierId: 'city_warehouse', quantity, expectedUnitPrice: price }]
    })
    if (items.length) await run('purchase_products', { items }, 'buy' + d)
    await run('start_trading', {}, 'start' + d)
    await run('finish_trading', {}, 'finish' + d)
    state = await snapshot()
  }
  expect(state.upgrade.profit).toBeGreaterThanOrEqual(3000000)
  expect(state.cashBalance).toBeGreaterThanOrEqual(3500000)
  if (state.cashBalance > 3500000) await run('withdraw_money', { amount: state.cashBalance - 3500000 }, 'cash')
  return { run, snapshot }
}
