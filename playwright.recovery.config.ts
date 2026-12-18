import { defineConfig } from '@playwright/test'
import screens from './playwright.screens.config.ts'

export default defineConfig({
  ...screens,
  grep: /@22\.5\b/,
  outputDir: './test-results/screens-22-5',
  metadata: { screenStep: '22.5' },
})
