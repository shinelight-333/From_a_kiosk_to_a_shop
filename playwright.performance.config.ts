import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:4173'

// Отдельный запуск после npm run build. Сценарии последовательно используют одну историю.
export default defineConfig({
  testDir: './tests/performance',
  outputDir: './test-results/performance',
  tsconfig: './tsconfig.app.json',
  timeout: 900_000,
  expect: { timeout: 15000 },
  workers: 1,
  use: { baseURL, channel: 'chrome', locale: 'ru-RU', viewport: { width: 1440, height: 900 } },
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
    url: baseURL,
    reuseExistingServer: process.env.REUSE_PREVIEW === '1',
  },
})
