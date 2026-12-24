import { globalIgnores } from 'eslint/config'
import neostandard, { plugins } from 'neostandard'
import react from '@eslint-react/eslint-plugin'

export default [
  globalIgnores(['dist/', 'public/', '.remember/', 'coverage/', 'tmp/']),
  ...neostandard({ ts: true }),
  // A rejected promise nobody handles takes the whole Signal K server down, so
  // every promise in shipped code is awaited, handled, or marked `void` by hand.
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: {
        project: ['tsconfig.json', 'tsconfig.panel.json'],
        tsconfigRootDir: import.meta.dirname
      }
    },
    plugins: { '@typescript-eslint': plugins['typescript-eslint'].plugin },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
      'no-void': ['error', { allowAsStatement: true }]
    }
  },
  // Extend typed promise checks across unit tests, browser tests, and the
  // browser fixture so unhandled rejections cannot hide behind test helpers.
  {
    files: ['test/**/*.ts', 'tests/**/*.ts', 'fixtures/browser/**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: {
        project: ['tsconfig.test.json', 'tsconfig.browser.json'],
        tsconfigRootDir: import.meta.dirname
      }
    },
    plugins: { '@typescript-eslint': plugins['typescript-eslint'].plugin },
    rules: {
      '@typescript-eslint/no-floating-promises': ['error', {
        allowForKnownSafeCalls: [
          { from: 'package', name: ['describe', 'it', 'suite', 'test'], package: 'node:test' }
        ]
      }],
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
      'no-void': ['error', { allowAsStatement: true }]
    }
  },
  // The configurator panel is React. Scope the React rule set to it so the
  // Node plugin sources are unaffected. neostandard carries no React rules for
  // ESLint 10, because eslint-plugin-react does not support it.
  {
    ...react.configs['recommended-typescript'],
    files: ['src/panel/**/*.{ts,tsx}']
  },
  {
    files: ['src/panel/**/*.{ts,tsx}'],
    rules: {
      // A taste rule: the panel names a ref for what it holds.
      '@eslint-react/naming-convention-ref-name': 'off'
    }
  }
]
