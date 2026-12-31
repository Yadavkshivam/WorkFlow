// Database suites skip themselves without a local test database; a green run would hide that.
export default function globalSetup() {
  if (/^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(process.env.TEST_DATABASE_URL ?? '')) return;
  console.warn('\nTEST_DATABASE_URL is not set to a local database: all *.integration.test.ts suites that need one are SKIPPED.\n');
}
