/**
 * One config covers unit specs (`src/**\/*.spec.ts`) and integration specs
 * (`test/**\/*.e2e-spec.ts`), so the whole suite runs from a single command:
 *
 *     pnpm test
 *
 * Specs share one MySQL schema, so they run serially (`--runInBand` in the
 * npm script) and each spec truncates the tables it touches.
 */
module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  moduleFileExtensions: ['js', 'json', 'ts'],
  testRegex: '.*\\.(spec|e2e-spec)\\.ts$',
  transform: {
    '^.+\\.ts$': [
      'ts-jest',
      { tsconfig: '<rootDir>/tsconfig.json' },
    ],
  },
  moduleNameMapper: {
    '^@envobyte/shared$': '<rootDir>/../../packages/shared/src',
  },
  globalSetup: '<rootDir>/test/support/global-setup.ts',
  setupFilesAfterEnv: ['<rootDir>/test/support/setup-after-env.ts'],
  testTimeout: 60000,
  collectCoverageFrom: ['src/**/*.ts', '!src/**/*.module.ts', '!src/main.ts'],
};
