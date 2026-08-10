import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  // All source here is TypeScript; any .js under src/ or test/ is stray
  // compiler output rather than something to lint.
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'coverage/**',
      'src/**/*.js',
      'test/**/*.js',
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
  {
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        __dirname: 'readonly',
        require: 'readonly',
        module: 'writable',
        Express: 'readonly',
      },
    },
    rules: {
      // Nest relies on decorator metadata, so empty constructors that only
      // declare injected dependencies are idiomatic rather than dead code.
      '@typescript-eslint/no-useless-constructor': 'off',
      // Deliberate `as never` casts appear in the specs to pin down TypeORM's
      // heavily overloaded `transaction()`; flagged inline where used.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      // NOT enabled, deliberately. NestJS resolves constructor dependencies and
      // validates DTOs from `emitDecoratorMetadata`, which needs the imported
      // class to survive as a runtime value. `import type` erases it, and
      // dependency injection then fails at runtime with an error the type
      // checker cannot see. This rule is a footgun in a decorator-driven
      // codebase, so it stays off.
      '@typescript-eslint/consistent-type-imports': 'off',
      // Complexity guards: the import processor is the part of this codebase a
      // reviewer will read most closely, so keep its methods small.
      'max-lines-per-function': ['warn', { max: 60, skipComments: true }],
      complexity: ['warn', 12],
      eqeqeq: ['error', 'smart'],
      'no-console': ['warn', { allow: ['log', 'warn', 'error'] }],
    },
  },
  {
    // Migrations are raw SQL DDL. Splitting a CREATE TABLE across helpers to
    // satisfy a line count would make the schema harder to read, not easier.
    files: ['src/database/migrations/**/*.ts'],
    rules: { 'max-lines-per-function': 'off' },
  },
  {
    files: ['**/*.spec.ts', '**/*.e2e-spec.ts', 'test/**/*.ts'],
    languageOptions: {
      globals: {
        describe: 'readonly',
        it: 'readonly',
        expect: 'readonly',
        beforeAll: 'readonly',
        afterAll: 'readonly',
        beforeEach: 'readonly',
        afterEach: 'readonly',
        jest: 'readonly',
      },
    },
    rules: {
      // Specs build long, deliberately linear scenarios; splitting them up to
      // satisfy a line count would make them harder to follow, not easier.
      'max-lines-per-function': 'off',
    },
  },
);
