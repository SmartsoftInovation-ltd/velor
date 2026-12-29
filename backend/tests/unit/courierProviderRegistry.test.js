/** Courier provider contract + registry. Each case loads fresh modules so the registry starts empty. */

function load(fn) {
  jest.isolateModules(() => {
    const registry = require("../../src/service/couriers/providers");
    const contract = require("../../src/service/couriers/providers/CourierProvider");
    class Fake extends contract.CourierProvider {
      get name() {
        return "fake";
      }
    }
    fn({ ...registry, ...contract, Fake });
  });
}

describe("courier provider registry", () => {
  it("registers and resolves case-insensitively", () => {
    load(({ registerProvider, getProvider, hasProvider, listProviders, Fake }) => {
      registerProvider(new Fake());
      expect(getProvider("FAKE").name).toBe("fake");
      expect(hasProvider("fake")).toBe(true);
      expect(listProviders()).toContain("fake");
    });
  });

  it("rejects a duplicate name", () => {
    load(({ registerProvider, Fake }) => {
      registerProvider(new Fake());
      expect(() => registerProvider(new Fake())).toThrow(/already registered/);
    });
  });

  it("rejects a non-instance", () => {
    load(({ registerProvider }) => {
      expect(() => registerProvider({ name: "x" })).toThrow();
    });
  });

  it("throws synchronously for an unknown provider", () => {
    load(({ getProvider, hasProvider }) => {
      let err;
      try {
        getProvider("dhl");
      } catch (e) {
        err = e;
      }
      expect(err.code).toBe("COURIER_UNKNOWN_PROVIDER");
      expect(err.statusCode).toBe(422);
      expect(hasProvider("dhl")).toBe(false);
    });
  });
});

describe("built-in providers", () => {
  it("getProvider(\"Pathao\") resolves the Pathao provider, once, without Redis", () => {
    load(({ getProvider, hasProvider, listProviders, CourierProvider }) => {
      const pathao = getProvider("Pathao");
      expect(pathao).toBeInstanceOf(CourierProvider);
      expect(pathao.name).toBe("pathao");
      expect(pathao.capabilities()).toMatchObject({ bulk: "queued", statusSource: "webhook", locations: true, stores: true });
      expect(getProvider(" pathao ")).toBe(pathao);
      expect(hasProvider("PATHAO")).toBe(true);
      expect(listProviders()).toEqual(expect.arrayContaining(["pathao", "steadfast"]));
    });
  });

  it("optional settings hooks default to non-throwing values (Steadfast inherits them)", async () => {
    let sf;
    let base;
    load(({ getProvider, CourierProvider }) => {
      sf = getProvider("steadfast");
      base = CourierProvider;
    });
    expect(base).toBeDefined();
    const ctx = { tenantId: "t1", credentials: { apiKey: "k", secretKey: "s" } };
    expect(sf.accountKey(ctx)).toBeNull();
    await expect(sf.forgetCredentials(ctx)).resolves.toBeUndefined();
    await expect(sf.tokenExpiresAt(ctx)).resolves.toBeNull();
  });

  it("a custom provider cannot take the pathao name", () => {
    load(({ registerProvider, CourierProvider }) => {
      class Imposter extends CourierProvider {
        get name() {
          return "Pathao";
        }
      }
      expect(() => registerProvider(new Imposter())).toThrow(/already registered/);
    });
  });
});

describe("CourierProvider defaults", () => {
  it.each([
    ["book", [{}, {}]],
    ["getTracking", [{}, {}]],
    ["listPayouts", [{}, 1]],
    ["getBalance", [{}]],
  ])("%s rejects with ACTION_NOT_SUPPORTED", async (method, args) => {
    let fake;
    load(({ Fake }) => {
      fake = new Fake();
    });
    await expect(fake[method](...args)).rejects.toMatchObject({
      code: "ACTION_NOT_SUPPORTED",
      statusCode: 422,
      message: `${method} is not supported by fake`,
    });
  });

  it("verifyWebhook throws ACTION_NOT_SUPPORTED", () => {
    load(({ Fake }) => {
      expect(() => new Fake().verifyWebhook({}, Buffer.from(""), {})).toThrow(
        expect.objectContaining({ code: "ACTION_NOT_SUPPORTED" })
      );
    });
  });

  it("mapStatus falls back to exception", () => {
    load(({ Fake }) => {
      expect(new Fake().mapStatus("anything")).toEqual({
        status: "exception",
        bucket: "exception",
        final: false,
        confirmed: false,
        recognised: false,
      });
    });
  });

  it("capabilities returns a fresh copy of the defaults", () => {
    load(({ Fake, DEFAULT_CAPABILITIES }) => {
      const caps = new Fake().capabilities();
      expect(caps).toEqual(DEFAULT_CAPABILITIES);
      expect(caps).not.toBe(DEFAULT_CAPABILITIES);
    });
  });

  it("validate passes by default", () => {
    load(({ Fake }) => {
      expect(new Fake().validate({})).toEqual({ ok: true, fields: {} });
    });
  });

  it("name must be defined by subclasses", () => {
    load(({ CourierProvider }) => {
      expect(() => new CourierProvider().name).toThrow(
        "CourierProvider subclasses must define name"
      );
    });
  });

  it("exposes exact status and bucket lists", () => {
    load(({ SHIPMENT_STATUSES, SHIPMENT_BUCKETS }) => {
      expect(SHIPMENT_STATUSES).toEqual([
        "booking", "booked", "unknown_booking", "failed", "in_transit", "on_hold",
        "awaiting_approval", "delivered", "partially_delivered", "cancelled", "exception",
      ]);
      expect(SHIPMENT_BUCKETS).toEqual([
        "booked", "in_transit", "awaiting_approval", "final", "returning", "returned", "exception",
      ]);
    });
  });
});

describe("CourierProvider base class defaults", () => {
  const OPS = [
    ["book", [{}, {}]], ["bookMany", [{}, []]], ["getStatus", [{}, {}]], ["getTracking", [{}, {}]],
    ["findByInvoice", [{}, "INV"]], ["getReturnProgress", [{}, {}]], ["requestReturn", [{}, {}, "why"]],
    ["listCancelRequests", [{}, 1]], ["listReturns", [{}, 1]], ["listPayouts", [{}, 1]],
    ["getPayout", [{}, "p1"]], ["getBalance", [{}]],
    ["testConnection", [{}]], ["listStores", [{}]], ["createStore", [{}, {}]],
    ["lookupLocations", [{}, "city", null]], ["quoteCharge", [{}, {}]],
  ];

  it.each(OPS)("%s rejects with ACTION_NOT_SUPPORTED", async (op, args) => {
    await new Promise((resolve, reject) => {
      load(async ({ Fake }) => {
        try {
          await expect(new Fake()[op](...args)).rejects.toMatchObject({ code: "ACTION_NOT_SUPPORTED", statusCode: 422 });
          resolve();
        } catch (e) { reject(e); }
      });
    });
  });

  it("webhook helpers throw ACTION_NOT_SUPPORTED synchronously", () => {
    load(({ Fake }) => {
      const p = new Fake();
      expect(() => p.verifyWebhook({}, "", {})).toThrow(expect.objectContaining({ code: "ACTION_NOT_SUPPORTED" }));
      expect(() => p.parseWebhook({}, {})).toThrow(expect.objectContaining({ code: "ACTION_NOT_SUPPORTED" }));
    });
  });

  it("extended defaults: capabilities, webhook headers, poll delay", () => {
    load(({ Fake, DEFAULT_CAPABILITIES }) => {
      const p = new Fake();
      expect(DEFAULT_CAPABILITIES).toMatchObject({ statusSource: "poll", locations: false, stores: false });
      expect(p.capabilities()).toMatchObject({ statusSource: "poll", locations: false, stores: false });
      expect(p.webhookResponseHeaders({})).toEqual({});
      expect(p.nextPollDelay({}, {})).toBeNull();
    });
  });

  it("an unnamed subclass throws, validate passes, mapStatus lands in exception, capabilities are copies", () => {
    load(({ CourierProvider, Fake }) => {
      class Bare extends CourierProvider {}
      expect(() => new Bare().name).toThrow("must define name");
      const p = new Fake();
      expect(p.validate({})).toEqual({ ok: true, fields: {} });
      expect(p.mapStatus("whatever")).toMatchObject({ status: "exception", bucket: "exception", recognised: false });
      const c = p.capabilities();
      c.cancel = "mutated";
      expect(p.capabilities().cancel).not.toBe("mutated");
    });
  });
});

describe("Sprint 3 contract defaults", () => {
  it("a bare subclass inherits label, suggestCity, toPayload, snapshot and accountMessages defaults", async () => {
    let fake;
    let caps;
    load(({ Fake, DEFAULT_CAPABILITIES }) => {
      fake = new Fake();
      caps = DEFAULT_CAPABILITIES;
    });
    expect(fake.label).toBe("fake");
    await expect(fake.suggestCity({}, "Dhaka")).resolves.toBeNull();
    expect(() => fake.toPayload({}, {})).toThrow(expect.objectContaining({ code: "ACTION_NOT_SUPPORTED", statusCode: 422 }));
    expect(() => fake.snapshot({}, {})).toThrow(expect.objectContaining({ code: "ACTION_NOT_SUPPORTED", statusCode: 422 }));
    expect(fake.accountMessages()).toEqual({
      auth_failed: "The courier refused the login. Check Courier Settings.",
      restricted: "The courier account is restricted.",
      lockout: "The courier paused this account after too many requests. Try again later.",
    });
    expect(caps.invoiceLookup).toBe(false);
    expect(fake.capabilities().invoiceLookup).toBe(false);
  });
});
