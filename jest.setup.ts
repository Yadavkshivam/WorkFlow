import '@testing-library/jest-dom';
process.env.BACKGROUND_JOB_ATTEMPTS = '1';

// Tests must never touch the development or production database. next/jest
// loads .env (DATABASE_URL = your dev database), and integration suites
// TRUNCATE tables, so DATABASE_URL is always replaced here: by
// TEST_DATABASE_URL when it points at a local server, otherwise by an address
// that cannot connect (integration suites skip themselves in that case).
const testUrl = process.env.TEST_DATABASE_URL ?? '';
const isLocalTestDb = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(testUrl);
process.env.DATABASE_URL = isLocalTestDb ? testUrl : 'postgresql://no-test-database@127.0.0.1:1/none?sslmode=disable';
