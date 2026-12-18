import { expect, test } from '@playwright/test'
import { button, growKiosk, observe, seed } from './driver'
import { prepareChain } from './chain-driver'

for (const count of [2, 5]) {
  test('Карта сети и запуск торговли без прокрутки · ' + count, async ({ page }, info) => {
    test.setTimeout(90000)
    await observe(page)
    await page.goto('/')
    await expect(button(page, 'Начать игру')).toBeVisible()
    await seed(page)
    await button(page, 'Начать игру').click()
    await expect(button(page, 'Автозакупки')).toBeEnabled()
    const { game } = await growKiosk(page)
    await prepareChain(page, game.gameId, count === 5)
    await button(page, 'Следующее утро').click()
    if (count === 5) await button(page, 'Продолжить игру').click()
    await expect(page.getByRole('status').filter({ hasText: 'Цель выполнена' })).toBeHidden()
    const select = page.getByLabel('Выбрать магазин')
    await select.selectOption('network')
    const map = page.getByRole('group', { name: 'Карта сети' })
    const stores = map.getByRole('button')
    await expect(stores).toHaveCount(count)
    const launch = button(page, 'Начать торговлю в сети')
    const sizes = info.project.use.isMobile ? [[360,640], [640,360], [390,844]] as const :
      [[1366,768], [1440,900], [768,1024]] as const
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height })
      await expect(map).toBeInViewport({ ratio: 1 })
      await expect(launch).toBeInViewport({ ratio: 1 })
      await expect(launch).toBeEnabled()
      expect(await page.evaluate(() => scrollY === 0 && document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath('map-' + width + '.png') })
    }
    await stores.last().click()
    await expect(select).toHaveValue('store_00' + count)
    if (count === 5) await button(page, 'Осмотреть зал').click()
    const simulation = page.locator('header').getByRole('button', { name: 'Симуляция' })
    await expect(simulation).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: info.outputPath('store.png') })
    await simulation.click()
    await expect(page.getByLabel('Свой срок', { exact: true })).toHaveValue('30')
    await button(page, 'Отмена').click()
    await expect(select).toHaveValue('store_00' + count)
    await select.selectOption('network')
    await launch.click()
    await expect(button(page, 'Пауза')).toBeVisible()
    await expect(button(page, 'Симуляция')).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: info.outputPath('trading.png') })
    await button(page, 'Симуляция').click()
    await expect(page.getByRole('heading', { name: 'Запуск с дневной паузы' })).toBeVisible()
    await button(page, 'Отмена').click()
    await expect(button(page, 'Продолжить')).toBeEnabled()
  })
}
