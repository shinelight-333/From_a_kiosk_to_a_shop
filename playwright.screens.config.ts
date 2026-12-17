import { defineConfig } from '@playwright/test'
import base from './playwright.config.ts'

// Отдельный прогон шага 22.1 без расширения обычного набора на все размеры.
export default defineConfig({
  ...base,
  grep: /@22\.1\b/,
  outputDir: './test-results/screens-22-1',
  workers: 2,
  use: { ...base.use, channel: 'chrome', screenshot: 'only-on-failure' },
  projects: [
    { name: 'compact', use: { viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true } },
    { name: 'tablet', use: { viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true } },
    { name: 'laptop', use: { viewport: { width: 1366, height: 768 } } },
    ...base.projects!,
  ],
})
