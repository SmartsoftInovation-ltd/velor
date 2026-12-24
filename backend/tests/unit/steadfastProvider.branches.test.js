// Branch coverage for the Steadfast provider's Sprint 5 reads and the recall: odd and missing
// fields, failed and not-found answers, and the paging rules. The client is a stub, so no HTTP.
const { SteadfastProvider } = require("../../src/service/couriers/providers/steadfast/steadfastProvider");

const ctx = { baseUrl: "https://x.test", credentials: {} };
const ok = (data) => ({ ok: true, data });
const fail = (code, extra = {}) => ({ ok: false, error: { code, message: "m" }, ...extra });
const providerWith = (client) => new SteadfastProvider({ clientFactory: () => client });
const reject = async (p) => p.then(() => { throw new Error("expected a rejection"); }, (e) => e);

describe("requestReturn", () => {
  it("passes a numeric consignment id as a number and a textual one as is; an empty status is pending", async () => {
    const createReturnRequest = jest.fn().mockResolvedValue(ok({ id: 5, status: "" }));
    const p = providerWith({ createReturnRequest });
    await expect(p.requestReturn(ctx, { consignmentId: "100" }, "why")).resolves.toEqual({ outcome: "requested", externalId: "5", status: "pending" });
    expect(createReturnRequest).toHaveBeenCalledWith({ consignmentId: 100, reason: "why" });
    await p.requestReturn(ctx, { consignmentId: "abc-1" });
    expect(createReturnRequest).toHaveBeenLastCalledWith({ consignmentId: "abc-1", reason: undefined });
    await p.requestReturn(ctx);
  });

  it("keeps the status Steadfast gave, says unknown for an uncertain failure and refused with a bounded reason", async () => {
    const createReturnRequest = jest.fn()
      .mockResolvedValueOnce(ok({ id: 6, status: "approved" }))
      .mockResolvedValueOnce(fail("COURIER_UNAVAILABLE", { uncertain: true }))
      .mockResolvedValueOnce({ ok: false, error: { message: "x".repeat(900) } })
      .mockResolvedValueOnce({ ok: false, error: {} });
    const p = providerWith({ createReturnRequest });
    await expect(p.requestReturn(ctx, { consignmentId: 1 })).resolves.toMatchObject({ status: "approved" });
    await expect(p.requestReturn(ctx, { consignmentId: 1 })).resolves.toEqual({ outcome: "unknown" });
    expect((await p.requestReturn(ctx, { consignmentId: 1 })).reason).toHaveLength(500);
    expect((await p.requestReturn(ctx, { consignmentId: 1 })).reason).toBe("Steadfast refused the request");
  });
});

describe("listCancelRequests", () => {
  it("reads rows from items or data, skips junk, and reads the last page from the meta", async () => {
    const getParcelStates = jest.fn()
      .mockResolvedValueOnce(ok({ items: [null, { id: 1 }, { request_id: 2, consignment: { consignment_id: 9 }, reason_id: "4", reason: " r ", note: "n", requested_at: "2026-06-01 10:00:00" }, { foo: 1 }], meta: { last_page: 3 } }))
      .mockResolvedValueOnce(ok({ data: [{ id: 3, consignment_id: 7 }] }))
      .mockResolvedValueOnce(ok("junk"));
    const p = providerWith({ getParcelStates });
    const first = await p.listCancelRequests(ctx);
    expect(first.items.map((i) => i.externalId)).toEqual(["1", "2"]);
    expect(first.items[1]).toMatchObject({ consignmentId: "9", reasonId: 4, reason: "r", note: "n" });
    expect(first.lastPage).toBe(3);
    expect(await p.listCancelRequests(ctx, { page: 2, perPage: 1 })).toMatchObject({ lastPage: 3 });
    expect(await p.listCancelRequests(ctx, { page: 2 })).toEqual({ items: [], lastPage: 2 });
  });

  it("answers an empty last page for a 404 and throws for any other failure", async () => {
    const p = providerWith({ getParcelStates: jest.fn().mockResolvedValueOnce(fail("COURIER_NOT_FOUND")).mockResolvedValueOnce(fail("OTHER")).mockResolvedValueOnce({ ok: false }) });
    await expect(p.listCancelRequests(ctx, { page: 4 })).resolves.toEqual({ items: [], lastPage: 4 });
    expect(await reject(p.listCancelRequests(ctx))).toMatchObject({ statusCode: 502 });
    expect(await reject(p.listCancelRequests(ctx))).toMatchObject({ statusCode: 502 });
  });
});

describe("listParcels", () => {
  it("keeps rows with a consignment id, trims text, and pages by the meta, a full page, or the same page", async () => {
    const full = Array.from({ length: 2 }, (_, i) => ({ consignment_id: i + 1 }));
    const getParcelStates = jest.fn()
      .mockResolvedValueOnce(ok({ data: [null, { consignment_id: "5", invoice: " I ", tracking_code: "T" }, { invoice: "no id" }], meta: { last_page: 0 } }))
      .mockResolvedValueOnce(ok({ data: full }))
      .mockResolvedValueOnce(ok({ data: full, meta: { last_page: 7 } }));
    const p = providerWith({ getParcelStates });
    const a = await p.listParcels(ctx, "in_review");
    expect(a.items).toEqual([{ consignmentId: "5", invoice: "I", trackingCode: "T" }]);
    expect(a.lastPage).toBe(1);
    expect((await p.listParcels(ctx, "in_review", { page: 1, perPage: 2 })).lastPage).toBe(2);
    expect((await p.listParcels(ctx, "in_review", { page: 1, perPage: 2 })).lastPage).toBe(7);
  });

  it("is empty for a 404 and throws otherwise", async () => {
    const p = providerWith({ getParcelStates: jest.fn().mockResolvedValueOnce(fail("COURIER_NOT_FOUND")).mockResolvedValueOnce(fail("OTHER")) });
    await expect(p.listParcels(ctx, "in_review", { page: 3 })).resolves.toEqual({ items: [], lastPage: 3 });
    expect(await reject(p.listParcels(ctx, "in_review"))).toMatchObject({ statusCode: 502 });
  });
});

describe("listReturns", () => {
  it("maps rows by id or by consignment, lowercases the status, and says there is more on a full page", async () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, status: " Approved ", consignment: { consignment_id: 50 + i, invoice: "I" }, reason: "r", updated_at: "2026-06-01 10:00:00" }));
    const getReturnRequests = jest.fn()
      .mockResolvedValueOnce(ok({ data: rows }))
      .mockResolvedValueOnce(ok({ items: [null, { request_id: 4 }, { consignment: { consignment_id: 8 }, invoice: "J" }, { status: "x" }, { id: 1, consignment_id: 2, invoice: "K" }] }));
    const p = providerWith({ getReturnRequests });
    const a = await p.listReturns(ctx);
    expect(a.hasMore).toBe(true);
    expect(a.items[0]).toMatchObject({ externalId: "1", consignmentId: "50", invoice: "I", status: "approved" });
    const b = await p.listReturns(ctx, { page: 2 });
    expect(b.hasMore).toBe(false);
    expect(b.items).toHaveLength(3);
    expect(b.items[0]).toMatchObject({ externalId: "4", consignmentId: null, status: null });
    expect(b.items[1]).toMatchObject({ externalId: null, consignmentId: "8", invoice: "J" });
    expect(b.items[2]).toMatchObject({ invoice: "K" });
  });

  it("is empty for a 404 and throws otherwise", async () => {
    const p = providerWith({ getReturnRequests: jest.fn().mockResolvedValueOnce(fail("COURIER_NOT_FOUND")).mockResolvedValueOnce(fail("OTHER")) });
    await expect(p.listReturns(ctx)).resolves.toEqual({ items: [], hasMore: false });
    expect(await reject(p.listReturns(ctx))).toMatchObject({ statusCode: 502 });
  });
});

describe("listPayouts and getPayout", () => {
  it("is empty for a 404, throws otherwise, and keeps only rows that carry an id", async () => {
    const listPayments = jest.fn()
      .mockResolvedValueOnce(fail("COURIER_NOT_FOUND"))
      .mockResolvedValueOnce(fail("OTHER"))
      .mockResolvedValueOnce(ok({ payments: [null, { id: 4, amount: "10" }, { payment_id: "p5" }, { x: 1 }] }))
      .mockResolvedValueOnce(ok({ payments: "none" }));
    const p = providerWith({ listPayments });
    await expect(p.listPayouts(ctx)).resolves.toEqual({ items: [], hasMore: false });
    expect(await reject(p.listPayouts(ctx))).toMatchObject({ statusCode: 502 });
    const out = await p.listPayouts(ctx, { page: 2 });
    expect(out.items.map((i) => i.paymentId)).toEqual(["4", "p5"]);
    expect(out.items[0].amount).toBe(10);
    await expect(p.listPayouts(ctx)).resolves.toEqual({ items: [], hasMore: false });
  });

  it("reads parcels from any known place, counts what it cannot place, and treats a 404 as nothing", async () => {
    const getPayment = jest.fn()
      .mockResolvedValueOnce(ok({ data: { consignments: [null, { invoice: "I", cod: "5", charge: 1 }, { consignment_id: 3, cod_amount: 7, delivery_charge: 2 }, {}] } }))
      .mockResolvedValueOnce(ok({ parcels: [{ invoice: "J" }] }))
      .mockResolvedValueOnce(ok({ foo: 1 }))
      .mockResolvedValueOnce(fail("COURIER_NOT_FOUND"))
      .mockResolvedValueOnce(fail("OTHER"));
    const p = providerWith({ getPayment });
    const a = await p.getPayout(ctx, 9);
    expect(a).toMatchObject({ paymentId: "9", dropped: 2 });
    expect(a.parcels).toEqual([{ consignmentId: null, invoice: "I", codAmount: 5, charge: 1 }, { consignmentId: "3", invoice: null, codAmount: 7, charge: 2 }]);
    expect((await p.getPayout(ctx, 9)).parcels).toHaveLength(1);
    expect((await p.getPayout(ctx, 9)).parcels).toEqual([]);
    expect(await p.getPayout(ctx, 9)).toBeNull();
    expect(await reject(p.getPayout(ctx, 9))).toMatchObject({ statusCode: 502 });
  });
});

describe("getBalance, getTracking and status reads", () => {
  it("reads the balance and throws when the read fails", async () => {
    const p = providerWith({ getBalance: jest.fn().mockResolvedValueOnce(ok({ current_balance: "12.5" })).mockResolvedValueOnce(fail("OTHER")) });
    await expect(p.getBalance(ctx)).resolves.toEqual({ balance: 12.5 });
    expect(await reject(p.getBalance(ctx))).toMatchObject({ statusCode: 502 });
  });

  it("tracking: not found is empty, other failures throw, bad dates are skipped, missing text is empty", async () => {
    const trackingsByInvoice = jest.fn()
      .mockResolvedValueOnce(fail("COURIER_NOT_FOUND"))
      .mockResolvedValueOnce(fail("OTHER"))
      .mockResolvedValueOnce(ok({ tracking: [{ created_at: "nope", text: "x" }, { created_at: "2026-06-01T10:00:00Z", consignment_id: 4 }] }))
      .mockResolvedValueOnce(ok({ tracking: "none" }));
    const p = providerWith({ trackingsByInvoice });
    await expect(p.getTracking(ctx, { invoice: "I" })).resolves.toEqual([]);
    expect(await reject(p.getTracking(ctx, { invoice: "I" }))).toMatchObject({ statusCode: 502 });
    const rows = await p.getTracking(ctx, { invoice: "I" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ text: "", consignmentId: "4" });
    await expect(p.getTracking(ctx)).resolves.toEqual([]);
  });

  it("return progress reads Steadfast's status with the return stage and throws when it fails", async () => {
    const p = providerWith({ statusWithReturnByCid: jest.fn().mockResolvedValueOnce(ok({ delivery_status: "cancelled_return_received" })).mockResolvedValueOnce(fail("OTHER")) });
    await expect(p.getReturnProgress(ctx, { consignmentId: "1" })).resolves.toMatchObject({ providerStatus: "cancelled_return_received" });
    expect(await reject(p.getReturnProgress(ctx))).toMatchObject({ statusCode: 502 });
  });
});
