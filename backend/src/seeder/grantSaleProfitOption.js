const mongoose = require("mongoose");
const dotenv = require("dotenv");
dotenv.config();

const Role = require("../models/role.model");
const Tenant = require("../models/platform/tenant.model");
const { runForTenant } = require("../tenancy/context");
const { PERMISSION_OPTIONS } = require("../middleware/checkPermission.middleware");

// Ticks "Allow to Profit" (Additional Options) on the admin role of every
// store, so admins see the Profit figure in the dashboard's Total Sale box.
// The owner sees it without the option. Re-running changes nothing.
//
//   npm run seed:admin-sale-profit           apply
//   npm run seed:admin-sale-profit -- --dry  show what would change
const OPTION = PERMISSION_OPTIONS.SALE_PROFIT;
const TARGET_ROLE_SLUGS = ["admin"];

async function grantSaleProfitOption({ dryRun = false, log = console.log } = {}) {
  let rolesTouched = 0;
  const tenants = await Tenant.find().select("_id slug").lean();
  for (const tenant of tenants) {
    rolesTouched += await runForTenant(tenant._id, async () => {
      let touched = 0;
      for (const slug of TARGET_ROLE_SLUGS) {
        const role = await Role.findOne({ slug }).select("Options").lean();
        if (!role) {
          log(`  [${tenant.slug}] role not found: ${slug} — skipping`);
          continue;
        }
        if ((role.Options || []).includes(OPTION)) {
          log(`  [${tenant.slug}] ${slug}: already has "${OPTION}"`);
          continue;
        }
        if (!dryRun) await Role.updateOne({ _id: role._id }, { $addToSet: { Options: OPTION } });
        log(`  [${tenant.slug}] ${slug}: ${dryRun ? "would add" : "added"} "${OPTION}"`);
        touched += 1;
      }
      return touched;
    });
  }
  return { tenants: tenants.length, rolesTouched };
}

module.exports = { grantSaleProfitOption };

if (require.main === module) {
  (async () => {
    const dryRun = process.argv.includes("--dry");
    try {
      await mongoose.connect(process.env.DATABASE_URL);
      console.log(`Connected.${dryRun ? " DRY RUN — no writes." : ""}\n`);
      const { tenants, rolesTouched } = await grantSaleProfitOption({ dryRun });
      console.log(`\n${dryRun ? "Dry run done" : "Done"}. tenants=${tenants} rolesUpdated=${rolesTouched}`);
    } catch (err) {
      console.error("Grant failed:", err.message);
      process.exitCode = 1;
    } finally {
      await mongoose.disconnect();
    }
  })();
}
