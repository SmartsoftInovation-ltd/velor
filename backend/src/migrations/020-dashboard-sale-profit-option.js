const Role = require("../models/role.model");
const User = require("../models/user.model");
const { runForTenant } = require("../tenancy/context");
const { PERMISSION_OPTIONS } = require("../middleware/checkPermission.middleware");

// The Profit figure in the dashboard's Total Sale box now needs the "Allow to
// Total Sale Profit" option (Additional Options on the user and role permission
// pages). Until now everyone who saw the box saw its profit, so every role and
// user that can view "Dashboard Total Sale" is given the option: nobody loses
// the figure. An admin then unticks it where it should not be seen.
const OPTION = PERMISSION_OPTIONS.SALE_PROFIT;
const FROM = "dashboard-total-sale";

// Holders of view on the Total Sale box who do not hold the option yet
const extendAll = async (Model, filter) => {
  let changed = 0;
  for (const doc of await Model.find({ ...filter, Options: { $ne: OPTION } }).populate("permissions.permission").lean()) {
    const canSeeBox = (doc.permissions || []).some(
      (g) => g.permission?.slug === FROM && (g.actions || []).includes("view"),
    );
    if (!canSeeBox) continue;
    await Model.updateOne({ _id: doc._id }, { $addToSet: { Options: OPTION } });
    changed += 1;
  }
  return changed;
};

module.exports = {
  name: "020-dashboard-sale-profit-option",
  up: async ({ tenant }) =>
    runForTenant(tenant._id, async () => ({
      roles: await extendAll(Role, {}),
      users: await extendAll(User, { "permissions.0": { $exists: true } }),
    })),
};
