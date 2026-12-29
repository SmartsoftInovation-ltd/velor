// Every test file starts with real network calls blocked; only loopback stays open.
// `nock` is the mapped wrapper (tests/mocks/nock.js), which restores itself per file.
// A file that calls nock.enableNetConnect() itself keeps working.
const nock = require("nock");

// Loading nock patches `http`/`https` at once, and only the wrapper's afterAll takes the patch down.
// Jest runs no hooks in a file whose tests are all skipped, so its patch would stay for the next file
// in the worker (two stacked copies break that file's blocked requests). Patch only once tests run.
nock.restore();

beforeAll(() => {
  if (!nock.isActive()) nock.activate();
  nock.disableNetConnect();
  nock.enableNetConnect(/127\.0\.0\.1|localhost|\[::1\]/);
});
