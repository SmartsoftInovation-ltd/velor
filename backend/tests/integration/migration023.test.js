const { useIntegrationApp } = require("../setup/integration");
const { tenantFactory } = require("../factories");
const Permission = require("../../src/models/permisson.model");
const Role = require("../../src/models/role.model");
const User = require("../../src/models/user.model");
const migration = require("../../src/migrations/023-courier-permission-grants");
const { runForTenant } = require("../../src/tenancy/context");

describe("migration 023-courier-permission-grants", () => {
  useIntegrationApp();
  let tenant;
  let delivery;
  let ret;
  let other;
  const inT = (fn) => runForTenant(tenant._id, fn);

  beforeEach(async () => {
    tenant = await tenantFactory.create({ slug: "grantshop" });
    [delivery, ret, other] = await Promise.all(
      ["courier-delivery", "courier-return", "product"].map((slug) =>
        Permission.findOneAndUpdate({ slug }, { $setOnInsert: { permissionName: slug, slug, isActive: true } }, { upsert: true, new: true })),
    );
  });

  const roleWith = (name, ...grants) =>
    inT(() => Role.create({ name, permissions: grants.map(([p, actions]) => ({ permission: p._id, actions })) }));
  const actionsOf = async (Model, id, perm) =>
    (await inT(() => Model.findById(id).lean())).permissions.find((p) => String(p.permission) === String(perm._id)).actions;

  it("6. gives add to every holder of edit, leaves view-only alone, lists the additions, and re-runs clean", async () => {
    const editor = await roleWith("editor", [delivery, ["view", "edit"]], [ret, ["view", "edit"]]);
    const viewer = await roleWith("viewer", [delivery, ["view"]], [ret, ["view"]]);
    const partial = await roleWith("partial", [delivery, ["view", "edit", "add"]], [ret, ["edit"]], [other, ["edit"]]);
    const user = await inT(() => User.create({
      name: "Direct", email: "direct@x.com", password: "Staff-Pass1", phone: "01700000999", roles: [],
      permissions: [{ permission: delivery._id, actions: ["edit"] }],
    }));

    const result = await migration.up({ tenant });
    expect(await actionsOf(Role, editor._id, delivery)).toEqual(["view", "edit", "add"]);
    expect(await actionsOf(Role, editor._id, ret)).toEqual(["view", "edit", "add"]);
    expect(await actionsOf(Role, viewer._id, delivery)).toEqual(["view"]);
    expect(await actionsOf(Role, viewer._id, ret)).toEqual(["view"]);
    expect(await actionsOf(Role, partial._id, delivery)).toEqual(["view", "edit", "add"]);
    expect(await actionsOf(Role, partial._id, ret)).toEqual(["edit", "add"]);
    expect(await actionsOf(Role, partial._id, other)).toEqual(["edit"]);
    expect(await actionsOf(User, user._id, delivery)).toEqual(["edit", "add"]);

    const byId = Object.fromEntries(result.roles.map((r) => [r.id, r]));
    expect(byId[String(editor._id)]).toEqual({ id: String(editor._id), slug: "editor", added: ["courier-delivery:add", "courier-return:add"] });
    expect(byId[String(partial._id)].added).toEqual(["courier-return:add"]);
    expect(byId[String(viewer._id)]).toBeUndefined();
    expect(result.users).toEqual([{ id: String(user._id), added: ["courier-delivery:add"] }]);
    expect(typeof result.down).toBe("string");

    const again = await migration.up({ tenant });
    expect(again.roles).toEqual([]);
    expect(again.users).toEqual([]);
    expect(await actionsOf(Role, editor._id, delivery)).toEqual(["view", "edit", "add"]);
  });
});
