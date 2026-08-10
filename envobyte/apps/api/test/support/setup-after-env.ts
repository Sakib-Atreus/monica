import 'reflect-metadata';

process.env.NODE_ENV = 'test';

// Importing a large CSV against a real database is slower than a unit test but
// far more meaningful; the default 5s timeout is not enough for the fixtures
// these specs build.
jest.setTimeout(60_000);
