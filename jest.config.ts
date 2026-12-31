import type { Config } from 'jest'
import nextJest from 'next/jest.js'
 
const createJestConfig = nextJest({
  // Provide the path to your Next.js app to load next.config.js and .env files in your test environment
  dir: './',
})
 
// Add any custom config to be passed to Jest
const config: Config = {
  coverageProvider: 'v8',
  testEnvironment: 'jsdom',
  globalSetup: '<rootDir>/jest.global-setup.ts',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  testPathIgnorePatterns: ['<rootDir>/e2e/', '<rootDir>/e2e-extension/'],
  // Applied when run with --coverage (as CI does). A floor just under today's
  // numbers: coverage may only go up. Raise it as tests are added.
  collectCoverageFrom: ['src/**/*.{ts,tsx}', '!src/**/*.d.ts', '!src/**/__tests__/**', '!src/test-utils/**'],
  coverageThreshold: {
    // "global" covers only the files outside the folders below (pages, UI,
    // routes): ~27% statements today. Whole project: ~52%.
    global: { statements: 25, branches: 70, functions: 50, lines: 25 },
    // Business rules and shared server code carry stricter floors (aggregate
    // per folder). Today: modules ~91%, lib ~78% statements.
    './src/modules/': { statements: 85, branches: 75, functions: 85, lines: 85 },
    './src/lib/': { statements: 70, branches: 70, functions: 80, lines: 70 },
  },
}
 
// createJestConfig is exported this way to ensure that next/jest can load the Next.js config which is async
export default createJestConfig(config)
