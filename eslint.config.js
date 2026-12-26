import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/', 'coverage/', 'node_modules/', '*.tgz'] },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      complexity: ['error', 8],
      'max-depth': ['error', 3],
      'max-params': ['error', 4],
      'max-lines': ['error', { max: 290, skipBlankLines: true, skipComments: true }],
      'max-lines-per-function': ['error', { max: 42, skipBlankLines: true, skipComments: true }],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  {
    files: ['src/core/money.ts', 'src/domain/trust.ts', 'src/domain/trust-fees.ts', 'src/domain/trust-checks.ts', 'src/domain/trust-engagement.ts', 'src/domain/gl-sync.ts', 'src/domain/invoicing.ts', 'src/domain/invoice-split.ts', 'src/domain/wip.ts', 'src/domain/retainers.ts', 'src/domain/evergreen.ts', 'src/domain/progress-billing.ts', 'src/domain/analytics.ts', 'src/domain/trust-recon.ts', 'src/domain/invoice-practice.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: 'CallExpression[callee.name="parseFloat"]', message: 'No parseFloat in money code.' },
        { selector: 'MemberExpression[property.name="toFixed"]', message: 'No toFixed in money code.' },
      ],
    },
  },
  {
    files: ['test/**/*.ts'],
    rules: {
      'max-lines': 'off',
      'max-lines-per-function': 'off',
      'max-params': 'off',
      complexity: 'off',
      '@typescript-eslint/no-floating-promises': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-confusing-void-expression': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unnecessary-condition': 'off',
    },
  },
  { files: ['**/*.mjs', '**/*.js'], ...tseslint.configs.disableTypeChecked },
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: { globals: { process: 'readonly', console: 'readonly', URL: 'readonly', performance: 'readonly', fetch: 'readonly' } },
  },
);
