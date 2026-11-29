import prettier from 'eslint-config-prettier';
import js from '@eslint/js';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import ts from 'typescript-eslint';
import svelteConfig from './svelte.config.js';

export default ts.config(
  {
    ignores: [
      '.svelte-kit/',
      'build/',
      'dist/',
      'coverage/',
      'playwright-report/',
      'test-results/',
      '.beads/'
    ]
  },
  js.configs.recommended,
  ...ts.configs.recommended,
  ...svelte.configs.recommended,
  prettier,
  ...svelte.configs.prettier,
  {
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node
      }
    },
    rules: {
      'no-undef': 'off'
    }
  },
  {
    files: ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        extraFileExtensions: ['.svelte'],
        parser: ts.parser,
        svelteConfig
      }
    }
  },
  {
    files: ['src/routes/**/*.{js,ts,svelte}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.name='Date']",
          message:
            'Route code must not construct Date directly. Use the Family service and its injected clock.'
        },
        {
          selector: "NewExpression[callee.property.name='Date']",
          message:
            'Route code must not construct Date via global objects. Use the Family service and its injected clock.'
        },
        {
          selector: "CallExpression[callee.name='Date']",
          message:
            'Route code must not call Date() directly. Use the Family service and its injected clock.'
        },
        {
          selector: "CallExpression[callee.property.name='Date']",
          message:
            'Route code must not call Date() via global objects. Use the Family service and its injected clock.'
        },
        {
          selector: "MemberExpression[object.name='Date'][property.name='now']",
          message:
            'Route code must not call Date.now() directly. Use the Family service and its injected clock.'
        },
        {
          selector: "MemberExpression[object.property.name='Date'][property.name='now']",
          message:
            'Route code must not call Date.now() via global objects. Use the Family service and its injected clock.'
        }
      ]
    }
  },
  {
    files: ['src/**/*.{js,ts,svelte}'],
    ignores: ['src/lib/server/store/**', 'src/lib/server/testing/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'firebase-admin',
              message:
                'Do not import the root firebase-admin module outside store/ or testing/; use modular firebase-admin/* entry points in their dedicated server modules (SPEC §5, ADR 0002).'
            },
            {
              name: 'firebase-admin/firestore',
              message:
                'Only src/lib/server/store/ may access Firestore directly (SPEC §5, ADR 0002).'
            }
          ]
        }
      ]
    }
  },
  {
    files: ['src/lib/server/domain/**/*.{js,ts}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'firebase-admin',
                'firebase-admin/*',
                '../store',
                '../store/*',
                '$lib/server/store*'
              ],
              message: 'src/lib/server/domain/ must remain pure with zero I/O or Firestore access.'
            }
          ]
        }
      ]
    }
  }
);
