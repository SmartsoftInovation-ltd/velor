// Every test file starts with real network calls blocked; only loopback stays open.
// `nock` is the mapped wrapper (tests/mocks/nock.js), which restores itself per file.
// A file that calls nock.enableNetConnect() itself keeps working.
const nock = require("nock");

beforeAll(() => {
  nock.disableNetConnect();
  nock.enableNetConnect(/127\.0\.0\.1|localhost|\[::1\]/);
});
