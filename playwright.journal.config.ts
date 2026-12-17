import { defineConfig } from '@playwright/test'
import screens from './playwright.screens.config.ts'

export default defineConfig({
  ...screens,
  grep: /@22\.4\b/,
  outputDir: './test-results/screens-22-4',
  metadata: { screenStep: '22.4' },
})
