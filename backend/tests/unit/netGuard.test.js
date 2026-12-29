const http = require("http");
const https = require("https");
const axios = require("axios");

// nock's mock socket emits its error twice for one blocked request. The second one can arrive
// after the request has failed; with nobody listening, Jest blames whichever test runs then.
// So this keeps a listener on the socket and settles only once the socket has closed.
const blockedRequestError = (url) =>
  new Promise((resolve, reject) => {
    let error;
    const req = https.get(url, (res) => {
      res.resume();
      reject(new Error(`the request reached the network: ${res.statusCode}`));
    });
    req.on("error", (err) => { error = err; });
    req.on("socket", (socket) => {
      socket.on("error", () => {});
      socket.on("close", () => resolve(error));
    });
  });

describe("global network guard", () => {
  it("rejects a real Pathao host without any per-file nock call", async () => {
    expect(await blockedRequestError("https://api-hermes.pathao.com/x")).toMatchObject({ code: "ENETUNREACH" });
  });

  it("still reaches a server on 127.0.0.1", async () => {
    const server = http.createServer((req, res) => res.end("ok"));
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    try {
      const res = await axios.get(`http://127.0.0.1:${server.address().port}/`);
      expect(res.data).toBe("ok");
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
