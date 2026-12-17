import js from '@eslint/js'
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript'
import { importX } from 'eslint-plugin-import-x'
import hooks from 'eslint-plugin-react-hooks'
import ts from 'typescript-eslint'

const allowed = {
  shared: [],
  domain: ['shared'],
  contracts: ['shared'],
  application: ['domain', 'shared'],
  infrastructure: ['application/ports', 'domain', 'shared'],
  worker: ['application', 'infrastructure', 'contracts', 'shared'],
  ui: ['contracts', 'shared'],
  world: ['contracts', 'shared'],
  app: ['ui', 'world', 'contracts', 'shared'],
}

const zones = Object.entries(allowed).map(([area, dependencies]) => ({
  target: './src/' + area,
  from: './src',
  except: [area, ...dependencies],
  message: 'Сверьте направление зависимости с разделом 08.2 PLAN.md.',
}))

export default [
  { ignores: ['dist/**', 'coverage/**', 'playwright-report/**', 'test-results/**'] },
  js.configs.recommended,
  ...ts.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { 'import-x': importX },
    settings: {
      'import-x/resolver-next': [createTypeScriptImportResolver({ project: './tsconfig.json' })],
      'import-x/parsers': { '@typescript-eslint/parser': ['.ts', '.tsx'] },
      'import-x/extensions': ['.ts', '.tsx', '.js'],
    },
    rules: {
      'import-x/no-cycle': ['error', { ignoreExternal: true }],
      'import-x/no-restricted-paths': ['error', { zones: [
        ...zones,
        { target: './src', from: './tests' },
        { target: './src', from: './src/**/*.{test,spec}.{ts,tsx}' },
      ] }],
    },
  },
  {
    files: ['src/{domain,application,contracts,shared}/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [
        { group: ['react', 'react-dom', 'zustand', 'pixi.js', 'dexie'].flatMap(
          name => [name, name + '/*'],
        ) },
      ] }],
      'no-restricted-globals': ['error', 'document', 'window', 'localStorage',
        'sessionStorage', 'indexedDB', 'Worker', 'self', 'postMessage'],
    },
  },
  {
    files: ['src/{app,ui}/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': hooks },
    rules: hooks.configs.recommended.rules,
  },
]
