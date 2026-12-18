import { expect, test } from '@playwright/test'
import { button, observe, seed } from './driver'

test('Оформление игры и переходы между панелями', async ({ page }, info) => {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  const click = (name: string) => button(page, name).click()
  const capture = async (label: string) => {
    await page.screenshot({ path: info.outputPath(label + '.png') })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), label).toBe(true)
    for (const dialog of await page.locator('dialog[open]').all()) {
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), label).toBe(true)
    }
  }
  await observe(page)
  await page.goto('/')
  await expect(button(page, 'Начать игру')).toBeInViewport({ ratio: 1 })
  await expect(page.locator('canvas')).toBeVisible()
  await seed(page)
  await capture('start')
  await click('Начать игру')
  await expect(page.getByRole('heading', { name: 'На полках' })).toBeVisible()
  await page.getByRole('button', { name: /Первая продажа/ }).click()
  await expect(page.getByRole('dialog')).toContainText('Оплаченные чеки')
  await capture('level')
  await page.keyboard.press('Escape')
  await click('Ларёк')
  await expect(page.getByRole('dialog', { name: 'Остатки' })).toContainText('Вода')
  await capture('stock')
  await click('Закрыть')
  await click('Настройки')
  await capture('settings')
  await page.getByRole('button', { name: /Сведения о сохранении/ }).click()
  await expect(page.getByRole('heading', { name: 'Сохранение' })).toBeVisible()
  await capture('save')
  await click('К игре')
  for (const [name, label] of [['Автозакупки', 'rules'], ['Финансы', 'finance']] as const) {
    await click(name)
    await expect(page.getByRole('dialog', { name })).toBeVisible()
    await expect(button(page, 'Закрыть')).toBeInViewport({ ratio: 1 })
    await capture(label)
    await click('Закрыть')
  }
  await click('Цены')
  await expect(page.getByLabel('Цена · Вода', { exact: true })).toBeVisible()
  await page.getByLabel('Цена · Вода', { exact: true }).fill('33')
  await expect(button(page, 'Сохранить · Вода')).toBeEnabled()
  await capture('prices')
  await click('Закупка')
  await expect(page.getByRole('heading', { name: 'Закупка товаров' })).toBeVisible()
  await capture('buy')
  await click('История')
  await expect(page.getByLabel('Представление журнала')).toBeVisible()
  await capture('journal')
  await click('← Назад')
  await click('← Обзор')
  await expect(button(page, 'Закупки')).toBeInViewport({ ratio: 1 })
  expect(errors).toEqual([])
})
