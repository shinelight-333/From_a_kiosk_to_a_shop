import { expect, test } from '@playwright/test'
import { ask, button, growKiosk, growStore, observe, seed } from './driver'

test('Новые полки, поставка и переключение магазинов в шапке', async ({ page }) => {
  test.setTimeout(155000)
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await observe(page)
  await page.goto('/')
  const click = (name: string) => button(page, name).click()
  const capture = async (label: string) => {
    await expect(page.locator('canvas')).toBeVisible()
    const size = (await page.locator('canvas').boundingBox())!
    expect(size.width / size.height).toBeCloseTo(94/60, 2)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: test.info().outputPath(label + '.png') })
  }
  await expect(button(page, 'Начать игру')).toBeVisible()
  await seed(page)
  await click('Начать игру')
  await expect(button(page, 'Автозакупки')).toBeEnabled()
  const { game, snapshot } = await growKiosk(page, async n => {
    if (n !== 1) return
    const state = (await ask(page, 'get_game_snapshot')).payload as typeof game
    await ask(page, 'edit_automation_rules', { expectedRevision: state.revision, edit: {
      stores: [state.storeId], products: state.stock.map(item => item.id),
      action: 'enable', scope: 'common', patch: { threshold: 1, initialTarget: 2 },
    } }, 'cmd_initial_rules')
  })
  expect(game.automationRules?.filter(r => r.enabled)).toHaveLength(6)
  await ask(page, 'upgrade_to_store', { expectedRevision: game.revision }, 'cmd_upgrade')
  await click('Следующее утро')
  await click('Настроить автозакупки')
  await expect(page.getByLabel('Действие')).toHaveValue('enable')
  await page.getByLabel('Действие').selectOption('save')
  await click('Включить остальные товары')
  await expect(page.getByRole('heading', { name: 'Проверка правил' })).toBeVisible()
  expect((await snapshot()).automationRules?.filter(r => r.enabled)).toHaveLength(6)
  await expect(page.getByRole('dialog')).toContainText('Изменится · 4 из 4')
  await click('Включить и купить')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const store = await snapshot()
  expect(store.automationRules?.filter(r => r.enabled)).toHaveLength(10)
  expect(store.stock.slice(6).map(row => row.quantity)).toEqual([2,2,2,2])
  await expect(button(page, 'Пропустить показ')).toBeVisible()
  // Дождаться разгрузки первой машины в цикле показа.
  await page.waitForTimeout(1700)
  await capture('delivery')
  await click('Пропустить показ')
  await click('Отдел · Молочные')
  await expect(page.getByRole('heading', { name: 'Молочные' })).toBeVisible()
  await click('Закрыть отдел')
  const { run } = await growStore(page, { game: store, snapshot })
  await run('open_second_store', { expectedRevision: (await snapshot()).revision, amount: 500000,
    copyPrices: false, copyRules: false }, 'second')
  await click('Следующее утро')
  await click('Осмотреть зал')
  const select = page.getByRole('combobox', { name: 'Выбрать магазин' })
  if (await select.evaluate(el => !el.closest('header'))) await select.selectOption('store_002')
  const picker = page.locator('header').getByRole('combobox', { name: 'Выбрать магазин' })
  await expect(picker).toBeInViewport({ ratio: 1 })
  await picker.click({ trial: true })
  await picker.selectOption('store_001')
  await expect(picker).toHaveValue('store_001')
  await capture('morning')
  await click('Начать торговлю в сети')
  await click('×10')
  await expect(button(page,'×10')).toHaveAttribute('aria-pressed','true')
  await picker.selectOption('store_002')
  await expect(picker).toHaveValue('store_002')
  await picker.selectOption('store_001')
  await expect(page.getByRole('button', { name: /^Касса 1/ })).toBeEnabled()
  await click('Пауза')
  await capture('trading')
  await picker.selectOption('network')
  await expect(page.getByRole('region', { name: 'Обзор сети' })).toBeVisible()
  expect(errors).toEqual([])
})
