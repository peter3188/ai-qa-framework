import js from '@eslint/js'
import prettier from 'eslint-config-prettier/flat'
import pluginVue from 'eslint-plugin-vue'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/.nuxt/**',
      '**/.output/**',
      '**/coverage/**',
      '**/playwright-report/**',
      '**/test-results/**',
      '**/reports/**',
      '**/dist/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/recommended'],
  {
    files: ['**/*.vue'],
    languageOptions: {
      parserOptions: { parser: tseslint.parser },
    },
  },
  // Formatting is owned by Prettier; disable stylistic rules that conflict with it.
  prettier,
  {
    rules: {
      // Nuxt auto-imports (ref, computed, useState ...) are resolved by TypeScript, not ESLint.
      'no-undef': 'off',
      'vue/multi-word-component-names': 'off',
      '@typescript-eslint/no-explicit-any': 'error',
      // Quality Gate G4: focused tests must never be committed.
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[object.name=/^(it|test|describe)$/][property.name='only']",
          message: '.only 는 커밋할 수 없습니다 (CLAUDE.md §5 테스트 규칙).',
        },
      ],
    },
  },
  // Package boundaries (docs/architecture.md §3.2): cli → feature packages → core.
  {
    files: ['packages/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['@aqf/*'], message: '@aqf/core must not depend on other packages.' },
          ],
        },
      ],
    },
  },
  {
    files: [
      'packages/browser/**/*.ts',
      'packages/explore/**/*.ts',
      'packages/oracle/**/*.ts',
      'packages/gate/**/*.ts',
      'packages/impact/**/*.ts',
      'packages/incidents/**/*.ts',
      'packages/requirements/**/*.ts',
      'packages/runner/**/*.ts',
      'packages/testgen/**/*.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@aqf/*', '!@aqf/core'],
              message: 'Feature packages may only import @aqf/core.',
            },
            {
              group: ['../../*/src/*', '../../../packages/*'],
              message: 'Import other packages by name.',
            },
          ],
        },
      ],
    },
  },
)
