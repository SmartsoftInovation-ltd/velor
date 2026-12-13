const mongoose = require("mongoose");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { sessionFor } = require("../helpers/auth");
const { tenantFactory } = require("../factories");
const { runForTenant, runAsPlatform } = require("../../src/tenancy/context");
const Permission = require("../../src/models/permisson.model");
const Role = require("../../src/models/role.model");
const User = require("../../src/models/user.model");
const migration = require("../../src/migrations/020-dashboard-sale-profit-option");
const { grantSaleProfitOption } = require("../../src/seeder/grantSaleProfitOption");

const OPTION = "Allow to Total Sale Profit";
const BOX = { "dashboard-total-sale": ["view"] };

// The Profit figure in the dashboard's Total Sale box needs the "Allow to
// Total Sale Profit" option: without it the box still loads, minus profit.
describe("dashboard Total Sale profit option", () => {
  const ctx = useIntegrationApp();

  const summary = async (tenant, options) => {
    const { token } = await sessionFor(tenant, options);
    return api(ctx.server, { token, tenant: tenant.slug }).get("/dashboard/sales-summary").expect(200);
  };

  it("sends profit to a user holding the option", async () => {
    const tenant = await tenantFactory.create();
    const res = await summary(tenant, { grants: BOX, Options: [OPTION] });
    expect(res.body.data.sales).toHaveProperty("profit");
  });

  it("sends profit when the option comes from the user's role", async () => {
    const tenant = await tenantFactory.create();
    const { user, token } = await sessionFor(tenant, { grants: BOX });
    await runForTenant(tenant._id, () => Role.updateOne({ _id: user.roles[0] }, { $set: { Options: [OPTION] } }));
    const res = await api(ctx.server, { token, tenant: tenant.slug }).get("/dashboard/sales-summary").expect(200);
    expect(res.body.data.sales).toHaveProperty("profit");
  });

  it("leaves profit out for a user without the option", async () => {
    const tenant = await tenantFactory.create();
    const res = await summary(tenant, { grants: BOX });
    expect(res.body.data.sales).not.toHaveProperty("profit");
    expect(res.body.data.sales).toMatchObject({ total: 0, received: 0, due: 0 });
  });

  it("leaves profit out of a cached response filled by a user who could see it", async () => {
    const tenant = await tenantFactory.create();
    await summary(tenant, { owner: true });
    const res = await summary(tenant, { grants: BOX });
    expect(res.body.data.fromCache).toBe(true);
    expect(res.body.data.sales).not.toHaveProperty("profit");
  });

  it("always sends profit to the owner", async () => {
    const tenant = await tenantFactory.create();
    const res = await summary(tenant, { owner: true });
    expect(res.body.data.sales).toHaveProperty("profit");
  });

  // Everyone who could see the Total Sale box saw its profit before the
  // option existed; the migration keeps it that way.
  describe("migration 020-dashboard-sale-profit-option", () => {
    const tenant = { _id: new mongoose.Types.ObjectId(), slug: "profitshop" };
    let perms;

    beforeEach(async () => {
      perms = {};
      await runAsPlatform(async () => {
        for (const name of ["Dashboard Total Sale", "Product"]) {
          perms[name] =
            (await Permission.findOne({ permissionName: name })) ||
            (await new Permission({ permissionName: name }).save());
        }
      });
    });

    const role = (name, grants) =>
      runForTenant(tenant._id, () =>
        Role.collection.insertOne({
          tenantId: tenant._id,
          name,
          slug: name.toLowerCase(),
          permissions: grants.map(([p, actions]) => ({ permission: perms[p]._id, actions })),
        }),
      );

    const optionsOf = async (roleName) =>
      (await runForTenant(tenant._id, () => Role.findOne({ name: roleName }).lean())).Options || [];

    it("gives the option to roles and users that can view the Total Sale box, once", async () => {
      await role("Manager", [["Dashboard Total Sale", ["view"]]]);
      await role("Stock", [["Product", ["view"]]]);
      await runForTenant(tenant._id, () =>
        User.collection.insertOne({
          tenantId: tenant._id,
          name: "Direct",
          email: "direct@shop.test",
          permissions: [{ permission: perms["Dashboard Total Sale"]._id, actions: ["view"] }],
        }),
      );

      expect(await migration.up({ tenant })).toEqual({ roles: 1, users: 1 });
      expect(await migration.up({ tenant })).toEqual({ roles: 0, users: 0 });

      expect(await optionsOf("Manager")).toEqual([OPTION]);
      expect(await optionsOf("Stock")).toEqual([]);
      const direct = await runForTenant(tenant._id, () => User.findOne({ email: "direct@shop.test" }).lean());
      expect(direct.Options).toEqual([OPTION]);
    });
  });

  // npm run seed:admin-sale-profit
  describe("admin seeder", () => {
    const roleIn = (tenant, slug) =>
      runForTenant(tenant._id, () =>
        Role.collection.insertOne({ tenantId: tenant._id, name: slug, slug, isActive: true, permissions: [] }),
      );
    const optionsIn = async (tenant, slug) =>
      (await runForTenant(tenant._id, () => Role.findOne({ slug }).lean())).Options || [];

    it("ticks the option on every store's admin role only, once", async () => {
      const a = await tenantFactory.create();
      const b = await tenantFactory.create();
      await roleIn(a, "admin");
      await roleIn(a, "manager");
      await roleIn(b, "admin");
      const log = () => {};

      expect(await grantSaleProfitOption({ dryRun: true, log })).toMatchObject({ rolesTouched: 2 });
      expect(await optionsIn(a, "admin")).toEqual([]);

      expect(await grantSaleProfitOption({ log })).toMatchObject({ rolesTouched: 2 });
      expect(await grantSaleProfitOption({ log })).toMatchObject({ rolesTouched: 0 });

      expect(await optionsIn(a, "admin")).toEqual([OPTION]);
      expect(await optionsIn(b, "admin")).toEqual([OPTION]);
      expect(await optionsIn(a, "manager")).toEqual([]);
    });
  });
});
