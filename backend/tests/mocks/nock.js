// `require("nock")` in a test resolves here (moduleNameMapper in jest.config.js).
//
// Jest runs several test files one after another in the same worker. Each file gets
// its own copy of nock, but every copy patches the same Node `http`/`https` modules,
// and nothing takes a copy down when its file ends. The next file's requests then go
// through the stale copy first:
//   - a stale copy left with `disableNetConnect()` rejects them (ENETUNREACH, "Nock:
//     Disallowed net connect") although the new file registered a matching mock;
//   - a stale copy left with `enableNetConnect()` makes `replyWithError` emit an
//     unhandled socket error that kills the worker.
// Which file fails depended on how files were packed into workers, so it looked random.
//
// Restoring the copy when its file ends leaves the next file a clean `http` module.
const nock = require("nock/index.js");

if (typeof afterAll === "function") {
  try {
    afterAll(() => {
      nock.cleanAll();
      nock.enableNetConnect();
      nock.restore();
    });
  } catch {
    // Loaded inside a test (e.g. jest.isolateModules), where hooks cannot be added;
    // the file's top-level copy carries the hook.
  }
}

module.exports = nock;
