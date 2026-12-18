import { test, expect, type Locator } from '@playwright/test'
import { ask, button, growKiosk, observe, seed } from './driver'
import { prepareChain } from './chain-driver'

for (const [width, height] of [[360,640], [390,844], [768,1024], [1366,768], [1440,900]] as const) {
  test.describe('Р10 · ' + width, () => {
    const touch = width <= 768
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch })
    test('Карта, журнал и подтверждение симуляции', async ({ page }) => {
      test.setTimeout(120000)
      page.setDefaultTimeout(15000)
      const errors: string[] = []
      page.on('pageerror', e => errors.push(e.message))
      await observe(page)
      await page.addInitScript(() => sessionStorage.setItem('kiosk.tab', 'r10-fixture'))
      await page.goto('/')
      async function activate(control: Locator) {
        await expect(control).toBeEnabled()
        if (touch) await control.tap()
        else {
          await control.focus()
          await expect(control).toBeFocused()
          await page.keyboard.press('Enter')
        }
      }
      const press = (name: string) => activate(button(page, name))
      async function capture(label: string) {
        await page.evaluate(() => document.fonts.ready)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
          [...document.querySelectorAll('dialog[open], main')].every(el => el.scrollWidth <= el.clientWidth + 1))).toBe(true)
        await page.screenshot({ path: test.info().outputPath(width + '-' + label + '.png') })
      }
      await expect(button(page, 'Начать игру')).toBeVisible()
      await capture('start')
      await seed(page)
      await press('Начать игру')
      await expect(button(page, 'Автозакупки')).toBeEnabled()
      const { game, snapshot } = await growKiosk(page)
      await prepareChain(page, game.gameId, true)
      await press('Следующее утро')
      await press('Продолжить игру')
      const board = page.getByRole('region', { name: 'Обзор сети' })
      await expect(board.getByRole('button', { name: /^Карта ·/ })).toHaveCount(5)
      const before = await snapshot()
      expect(before.earnedOn).toHaveLength(12)
      await capture('map')
      await activate(page.locator('header').getByRole('button', { name: 'Финансы', exact: true }))
      const finance = page.getByRole('dialog', { name: 'Финансы', exact: true })
      await activate(finance.getByRole('button', { name: 'Журнал', exact: true }))
      const journal = page.getByRole('dialog', { name: 'Журнал', exact: true })
      await press('Фильтры')
      await journal.getByLabel('Точка журнала').selectOption('store_005')
      await expect(journal.getByLabel('Итоги всех страниц')).toBeVisible()
      await capture('filter')
      await activate(journal.getByRole('button', { name: '← Назад' }))
      await expect(finance).toBeVisible()
      await page.keyboard.press('Escape')
      await press('Симуляция')
      await press('7')
      await press('Проверить условия запуска')
      await expect(page.getByText(/Пустых позиций на полках/)).toBeVisible()
      await capture('warning')
      await press('Изменить срок')
      await press('Отмена')
      await expect(board).toBeVisible()
      expect(await snapshot()).toEqual(before)
      expect(errors).toEqual([])
      // В Preview переносим только новую тестовую партию, без данных пользователя.
      if (width === 1440 && test.info().project.name === 'desktop') {
        await page.context().storageState({ indexedDB: true, path: 'test-results/r10-network.json' })
      }
      await press('Симуляция')
      await press('7')
      await press('Проверить условия запуска')
      await press('Запустить на 7 дней')
      await press('Остановить симуляцию')
      await expect(button(page, 'Продолжить симуляцию')).toBeVisible()
      await capture('pause')
      expect((await ask(page, 'get_reconciliation')).payload).toMatchObject({ ok: true })
      expect(errors).toEqual([])
    })
  })
}
