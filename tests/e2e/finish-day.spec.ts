import { expect, test, type Page } from '@playwright/test'
import { ask, button, observe, seed } from './driver'

// Снимаем и промежуточные кадры паузы и сохранения, а не только открытый диалог.
async function watchLayout(page: Page) {
  return button(page, 'Завершить день').evaluateHandle(finish => {
    const canvas = document.querySelector('canvas')!
    const header = document.querySelector('header')!
    const controls = Array.from(finish.closest('footer')!.querySelectorAll('button'))
    const samples: number[][] = []
    let frame = 0
    function bounds(element: Element) {
      const { x, y, width, height } = element.getBoundingClientRect()
      return [x, y, width, height]
    }
    function measure() {
      if (!finish.isConnected) return
      const values = [scrollX, scrollY, header.offsetHeight, ...bounds(canvas), ...controls.flatMap(bounds)]
      const last = samples.at(-1)
      if (!last || values.some((value, i) => value !== last[i])) samples.push(values)
      frame = requestAnimationFrame(measure)
    }
    measure()
    return () => {
      cancelAnimationFrame(frame)
      return samples
    }
  })
}

for (const viewport of [{ width: 360, height: 640 }, { width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test('Р1. Завершить день без смещения фона и повторного списания · ' + viewport.width, { tag: '@22.1' }, async ({ page }) => {
    await page.setViewportSize(viewport)
    await observe(page)
    await page.goto('/')
    const click = (name: string) => button(page, name).click()
    await expect(button(page, 'Начать игру')).toBeVisible()
    await seed(page)
    await click('Начать игру')
    await expect(button(page, 'Закупить товары')).toBeVisible()
    await ask(page, 'purchase_products', { items: [
      { productId: 'bread', quantity: 20, supplierId: 'city_warehouse', expectedUnitPrice: 3000 },
    ] }, 'cmd_finish_stock')
    await click('Начать торговлю')
    await expect(page.locator('canvas')).toBeVisible()
    await click('×5')
    await expect(button(page, '×5')).toHaveAttribute('aria-pressed', 'true')

    const finish = button(page, 'Завершить день')
    const dialog = page.getByRole('dialog', { name: 'Завершить день?' })
    for (const step of ['running', 'paused', 'confirm']) {
      if (step === 'paused') await click('Пауза')
      if (step === 'confirm') {
        await click('Продолжить')
        await expect(button(page, 'Пауза')).toBeEnabled()
      }
      // Открываем подтверждение и в момент показа результата визита.
      if (step === 'running') {
        await expect(page.getByRole('group', { name: 'Уведомления' }).getByRole('button')).toBeVisible({ timeout: 10000 })
      }
      await expect(finish).toBeEnabled()
      await expect(finish).toBeInViewport({ ratio: 1 })
      if (step === 'running') await page.screenshot({ path: test.info().outputPath('trading.png') })
      const layout = await watchLayout(page)
      await finish.click()
      await expect(dialog).toBeVisible()
      if (step === 'running') await page.screenshot({ path: test.info().outputPath('dialog.png') })
      if (step === 'confirm') {
        await click('Подтвердить завершение')
        await expect(page.getByRole('heading', { name: 'Итоги дня' })).toBeVisible()
        await expect(button(page, 'Следующее утро')).toBeVisible()
      } else {
        await click(step === 'paused' ? 'Остаться на паузе' : 'Вернуться к торговле')
        await expect(button(page, step === 'paused' ? 'Продолжить' : 'Пауза')).toBeEnabled()
        await expect(finish).toBeFocused()
        await expect(button(page, '×5')).toHaveAttribute('aria-pressed', 'true')
      }
      const samples = await layout.evaluate(stop => stop())
      expect.soft(samples, step + ' · прокрутка, шапка, сцена и кнопки').toHaveLength(1)
      await layout.dispose()
    }
    const { payload } = await ask(page, 'get_game_snapshot')
    expect(payload).toMatchObject({ day: 1, phase: 'evening', accrued: 25000 })
  })
}
