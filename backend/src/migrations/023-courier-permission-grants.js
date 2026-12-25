const Permission = require("../models/permisson.model");
const Role = require("../models/role.model");
const User = require("../models/user.model");
const { runForTenant } = require("../tenancy/context");

// Booking and retrying a courier shipment, and recalling a return, now need "add". Whoever could
// "edit" these screens before keeps working: every role and per-user grant of `edit` gains `add`.
// [permission slug, held action, action granted]
const GRANTS = [
  ["courier-delivery", "edit", "add"],
  ["courier-return", "edit", "add"],
];
const DOWN = "Remove the added courier-delivery:add and courier-return:add entries listed in this result from those roles and users";

// The grants one role or user gains: [{ permissionId, label }]
const additionsFor = (doc) => {
  const out = [];
  for (const entry of doc.permissions || []) {
    const slug = entry.permission?.slug;
    for (const [grantSlug, held, added] of GRANTS) {
      if (slug === grantSlug && (entry.actions || []).includes(held) && !entry.actions.includes(added)) {
        out.push({ permissionId: entry.permission._id, action: added, label: `${slug}:${added}` });
      }
    }
  }
  return out;
};

const extendAll = async (Model, filter, extra = () => ({})) => {
  const changed = [];
  for (const doc of await Model.find(filter).populate("permissions.permission").lean()) {
    const additions = additionsFor(doc);
    if (!additions.length) continue;
    for (const { permissionId, action } of additions) {
      await Model.updateOne(
        { _id: doc._id },
        { $addToSet: { "permissions.$[entry].actions": action } },
        { arrayFilters: [{ "entry.permission": permissionId }], timestamps: false },
      );
    }
    changed.push({ id: String(doc._id), ...extra(doc), added: [...new Set(additions.map((a) => a.label))] });
  }
  return changed;
};

// Takes back exactly what `up` recorded ("slug:action" labels per role and user), nothing else.
// A role or user that is gone is skipped. Returns how many roles and users were changed.
const removeAll = async (Model, rows, permissionIds) => {
  let changed = 0;
  for (const row of rows || []) {
    let touched = false;
    for (const label of row.added || []) {
      const [slug, action] = label.split(":");
      const permissionId = permissionIds.get(slug);
      if (!permissionId || !action) continue;
      const res = await Model.updateOne(
        { _id: row.id },
        { $pull: { "permissions.$[entry].actions": action } },
        { arrayFilters: [{ "entry.permission": permissionId }], timestamps: false },
      );
      if (res.modifiedCount) touched = true;
    }
    if (touched) changed += 1;
  }
  return changed;
};

const down = async ({ tenant, result }) => {
  const permissionIds = new Map();
  for (const slug of new Set(GRANTS.map((g) => g[0]))) {
    const permission = await Permission.findOne({ slug }).select("_id").lean();
    if (permission) permissionIds.set(slug, permission._id);
  }
  return runForTenant(tenant._id, async () => ({
    roles: await removeAll(Role, result?.roles, permissionIds),
    users: await removeAll(User, result?.users, permissionIds),
  }));
};

module.exports = {
  name: "023-courier-permission-grants",
  GRANTS,
  down,
  up: async ({ tenant }) =>
    runForTenant(tenant._id, async () => ({
      roles: await extendAll(Role, {}, (role) => ({ slug: role.slug })),
      users: await extendAll(User, { "permissions.0": { $exists: true } }),
      down: DOWN,
    })),
};
