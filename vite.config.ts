import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import tsconfig from './tsconfig.json' with { type: 'json' }

const alias = Object.fromEntries(
  Object.entries(tsconfig.compilerOptions.paths).map(([key, targets]) => [
    key.replace('/*', ''),
    fileURLToPath(new URL(targets[0]!.replace('/*', ''), import.meta.url)),
  ]),
)

export default defineConfig({
  base: '/From_a_kiosk_to_a_shop/',
  plugins: [react()],
  resolve: { alias },
  worker: { format: 'es' },
})
