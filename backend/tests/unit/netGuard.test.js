const http = require("http");
const axios = require("axios");

describe("global network guard", () => {
  it("rejects a real Pathao host without any per-file nock call", async () => {
    await expect(axios.get("https://api-hermes.pathao.com/x")).rejects.toMatchObject({ code: "ENETUNREACH" });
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
