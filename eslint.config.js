import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import eslintConfigPrettier from 'eslint-config-prettier';

export default tseslint.config(
  {
    // `scripts/**` are token-using ops helpers run via tsx — outside the strict pipeline.
    ignores: ['dist/**', 'coverage/**', 'reports/**', '.stryker-tmp/**', 'node_modules/**', 'scripts/**'],
  },
  eslint.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    // Allow intentionally-unused names when prefixed with `_` (e.g. stubs).
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },
  {
    // Test infra is held to the same type rigor but may use `!` for known-present lookups.
    files: ['tests/**/*.ts'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
  {
    // Architectural guardrail: the engine/domain/operate/ai-audit core stays pure — no discord.js runtime.
    files: ['src/engine/**/*.ts', 'src/domain/**/*.ts', 'src/operate/**/*.ts', 'src/ai-audit/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'discord.js',
              message: 'engine/domain must stay pure — use discord-api-types for constants, keep discord.js in adapters/scripts.',
            },
          ],
        },
      ],
    },
  },
  {
    // Config / plain-JS files: no type-aware linting (they are outside tsconfig).
    files: ['**/*.js', '**/*.cjs', '**/*.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
  },
  eslintConfigPrettier,
);
