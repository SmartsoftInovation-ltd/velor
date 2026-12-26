// Regression guard (sprint 00 task 1): the legacy Pathao courier logs fixed strings only. No bearer
// token, recipient detail or response body may reach the console, and a failure must stay a
// customError instead of a TypeError from the error handler.
jest.mock("../../src/models/order.model", () => ({
  findById: jest.fn(),
  findOneAndUpdate: jest.fn(),
  updateOne: jest.fn(),
  find: jest.fn(),
}));

const nock = require("nock");
const mongoose = require("mongoose");
const Order = require("../../src/models/order.model");
const PathaoCourier = require("../../src/service/couriers/PathaoCourier");
const { customError } = require("../../src/lib/CustomError");
const { useLogScan } = require("../helpers/pathaoLogScan");

// Fails a test whose console output holds a Pathao secret, token or full phone number
useLogScan();

const BASE = "https://pathao.hotfix.test";
const TOKEN = "tok-SECRET-123";
const PHONE = "01712345678";

describe("legacy Pathao logging hotfix", () => {
  let courier;
  let logged;

  const makeRes = () => {
    const res = {};
    res.status = jest.fn(() => res);
    res.json = jest.fn(() => res);
    res.setHeader = jest.fn();
    return res;
  };
  const dump = () => logged.map((args) => args.map(String).join(" ")).join("\n");

  beforeAll(() => nock.disableNetConnect());
  afterAll(() => {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    nock.cleanAll();
    logged = [];
    for (const m of ["log", "info", "warn", "error", "debug"]) {
      jest.spyOn(console, m).mockImplementation((...args) => logged.push(args));
    }
    courier = new PathaoCourier({ merchantID: "id", merchantSecret: "sec", baseURL: BASE, store_id: "77" });
    courier.authService.getValidToken = jest.fn().mockResolvedValue(TOKEN);
  });
  afterEach(() => jest.restoreAllMocks());

  it("getOrderInfo never logs the bearer token", async () => {
    nock(BASE).get("/aladdin/api/v1/orders/DL1/info").reply(200, { code: 200, data: { consignment_id: "DL1" } });

    await expect(courier.getOrderInfo("DL1")).resolves.toMatchObject({ code: 200 });

    expect(dump()).not.toContain(TOKEN);
  });

  // createOrder no longer saves the order document; the equivalent late failure is the write that
  // stores the booking after Pathao accepted the parcel.
  it("createOrder fails with a fixed customError, not a TypeError, when the booking write rejects", async () => {
    const order = {
      _id: new mongoose.Types.ObjectId(),
      orderStatus: "Pending",
      shippingInfo: { fullName: "Rahim Uddin", phone: PHONE, address: "House 1, Road 2, Dhaka" },
      totalQuantity: 1,
      finalAmount: 500,
    };
    Order.findById.mockResolvedValue(order);
    Order.findOneAndUpdate.mockResolvedValue({ _id: order._id });
    Order.updateOne.mockRejectedValue(new Error(`validation failed for ${PHONE}`));
    nock(BASE)
      .post("/aladdin/api/v1/orders")
      .reply(200, { code: 200, data: { consignment_id: "DL9", order_status: "Pending" } });

    const err = await courier.createOrder(order._id).catch((e) => e);

    expect(err).toBeInstanceOf(customError);
    expect(err.message).not.toMatch(/Cannot read properties/);
    expect(err.message).toBe("Failed to create Pathao order");
    expect(dump()).not.toContain(TOKEN);
    expect(dump()).not.toContain(PHONE);
    expect(dump()).not.toContain("Rahim");
  });

  it("getOrderInfo on a network error throws a customError, not a TypeError", async () => {
    nock(BASE).get("/aladdin/api/v1/orders/DL1/info").replyWithError("socket hang up");

    const err = await courier.getOrderInfo("DL1").catch((e) => e);

    expect(err).toBeInstanceOf(customError);
    expect(err).not.toBeInstanceOf(TypeError);
    expect(err.message).toBe("Failed to get Pathao order info");
    expect(dump()).not.toContain(TOKEN);
  });

  it("the webhook never logs the recipient phone, on success or failure", async () => {
    const body = { event: "order.delivered", consignment_id: "DL1", order_status: "Delivered", recipient_phone: PHONE };
    Order.findOneAndUpdate.mockResolvedValue({});

    const res = makeRes();
    await courier.handlePathaoWebhook({ headers: { "x-pathao-signature": "s3cret" }, body }, res, "s3cret");
    expect(res.status).toHaveBeenCalledWith(202);

    Order.findOneAndUpdate.mockRejectedValue(new Error(`cast failed ${PHONE}`));
    await courier.handlePathaoWebhook({ headers: { "x-pathao-signature": "s3cret" }, body }, makeRes(), "s3cret");

    expect(Order.findOneAndUpdate).toHaveBeenCalledTimes(2);
    expect(dump()).not.toContain(PHONE);
  });

  it("every console argument written by these paths is a string", async () => {
    nock(BASE).get("/aladdin/api/v1/orders/DL1/info").reply(200, { ok: true });
    nock(BASE).get("/aladdin/api/v1/orders/DL2/info").replyWithError("boom");
    await courier.getOrderInfo("DL1");
    await courier.getOrderInfo("DL2").catch(() => {});
    Order.findOneAndUpdate.mockRejectedValue(new Error("db down"));
    await courier.handlePathaoWebhook(
      { headers: { "x-pathao-signature": "s" }, body: { consignment_id: "DL1", order_status: "Delivered", recipient_phone: PHONE } },
      makeRes(),
      "s",
    );
    Order.find.mockRejectedValue(new Error("db down"));
    await courier.bulkOrderByIds([new mongoose.Types.ObjectId()]).catch(() => {});

    expect(logged.length).toBeGreaterThan(0);
    for (const args of logged) for (const a of args) expect(typeof a).toBe("string");
  });
});
