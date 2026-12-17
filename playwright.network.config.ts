import { defineConfig } from '@playwright/test'
import screens from './playwright.screens.config.ts'

// Те же пять размеров, отдельные результаты для открытия и управления сетью.
export default defineConfig({
  ...screens,
  grep: /@22\.2\b/,
  outputDir: './test-results/screens-22-2',
  metadata: { screenStep: '22.2' },
})
