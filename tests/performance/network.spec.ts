import { test, expect } from '@playwright/test'
import type { GameSnapshot } from '@contracts/economy'
import type { SaveView } from '@contracts/save'
import type { JournalReplies } from '@shared/journal'
import { ask, button, observe } from '../e2e/driver'

// Снимок создан в acceptance.spec.ts на Vite. В Preview нет доступа к исходным модулям.
test.use({ storageState: 'test-results/r10-network.json' })

test('Р10. Пять магазинов, 50 правил, неделя с остановкой и загрузкой', async ({ page, baseURL }) => {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  const context = page.context()
  const state = await context.storageState({ indexedDB: true })
  expect(state.origins).toHaveLength(1)
  await context.setStorageState({ cookies: [], origins: [{ ...state.origins[0]!, origin: new URL(baseURL!).origin }] })
  await observe(page)
  await page.addInitScript(() => sessionStorage.setItem('kiosk.tab', 'r10-fixture'))
  await page.goto('/')
  const board = page.getByRole('region', { name: 'Обзор сети' })
  await expect(board.getByRole('button', { name: /^Карта ·/ })).toHaveCount(5)
  const snapshot = async () => (await ask(page, 'get_game_snapshot')).payload as GameSnapshot
  const position = () => page.evaluate(() => (window as unknown as { currentView: SaveView }).currentView.simulation!)
  const stores = [1,2,3,4,5].map(i => 'store_00' + i)
  for (const toStoreId of stores.slice(1)) {
    const transfer = await ask(page, 'transfer_money', { fromStoreId: stores[0], toStoreId, amount: 2000000,
      expectedRevision: (await snapshot()).revision }, 'cmd_transfer_' + toStoreId)
    expect(transfer.payload).toMatchObject({ commandResult: { status: 'accepted' } })
  }
  const game = await snapshot()
  const begin = performance.now()
  const edit = await ask(page, 'edit_automation_rules', { expectedRevision: game.revision,
    edit: { action: 'enable', scope: 'common', stores, products: game.stock.map(i => i.id),
      patch: { threshold: 5, initialTarget: 20, cashReserve: 100000, supplierId: 'city_warehouse' } } }, 'cmd_rules')
  console.log('Массовое включение, мс', Math.round(performance.now() - begin))
  expect(edit.payload).toMatchObject({ commandResult: { status: 'accepted' } })
  const ready = await snapshot()
  expect(ready.automationRules?.filter(r => r.enabled)).toHaveLength(50)
  await page.evaluate(() => {
    const worker = (window as unknown as { gameWorker: Worker }).gameWorker
    worker.addEventListener('message', ({ data }) => {
      if (data.type === 'simulation_progress' && data.payload.processedVisits > 0) performance.mark('served')
    })
  })
  const start = performance.now()
  const running = ask(page, 'start_simulation', { days: 7, confirmed: true, expectedRevision: ready.revision }, 'cmd_week')
  await page.waitForFunction(() => performance.getEntriesByName('served').length > 0, undefined, { timeout: 60000 })
  const stop = performance.now()
  await button(page, 'Остановить симуляцию').click()
  await running
  const resume = button(page, 'Продолжить симуляцию')
  await expect(resume).toBeVisible()
  const paused = performance.now()
  const saved = await snapshot()
  const progress = await position()
  expect(progress.lastConfirmedSequence).toBe(saved.lastEventSequence)
  expect(progress.processedVisits).toBeGreaterThan(0)
  const reload = performance.now()
  await page.reload()
  await expect(resume).toBeVisible()
  console.log('Пауза и загрузка', progress.processedVisits, saved.lastEventSequence,
    Math.round(paused - stop), Math.round(performance.now() - reload))
  expect(await position()).toEqual(progress)
  expect(await snapshot()).toEqual(saved)
  const again = performance.now()
  await resume.click()
  await expect(page.getByRole('heading', { name: 'Итог симуляции' })).toBeVisible({ timeout: 600000 })
  await expect(page.getByText(/Сверка 5 из 5/)).toBeVisible()
  console.log('До отчёта без перерыва, с', (performance.now() - again + paused - start) / 1000)
  const end = await position()
  const final = await snapshot()
  expect(end).toMatchObject({ id: progress.id, status: 'completed', completedDays: 7,
    lastConfirmedSequence: final.lastEventSequence })
  expect(final.automationRules?.filter(r => r.enabled)).toHaveLength(50)
  expect(final.victory).toEqual(game.victory)
  const through = final.lastEventSequence
  const result = await ask(page, 'simulation_report', { simulationId: end.id, through })
  const report = (result.payload as JournalReplies['simulation_report']).report!
  console.log('Итог', end, report.stores, report.rules, report.operatingProfit)
  expect(report).toMatchObject({ issues: [], differentDays: [], operations: end.processedOperations,
    visits: end.processedVisits, entries: through - end.firstSequence + 1 })
  expect(report.stores.map(p => p.storeId)).toEqual(stores)
  expect(report.stores.every(p => p.receipts > 0)).toBe(true)
  expect(report.checks.map(c => c.difference)).toEqual([0, 0, 0, 0, 0])
  for (const group of report.checks) for (const row of group.rows) expect(row.actual).toBe(row.expected)
  const audit = await ask(page, 'audit_period', { start: 1, end: final.day, through })
  expect(audit.payload).toMatchObject({ status: 'verified', issues: [], differentDays: [] })
  await page.screenshot({ path: test.info().outputPath('week.png') })
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Итог симуляции' })).toBeVisible()
  await expect(page.getByText(/Сверка 5 из 5/)).toBeVisible()
  expect(await snapshot()).toEqual(final)
  expect(errors).toEqual([])
})
