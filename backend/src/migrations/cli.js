// Usage:
//   npm run migrate -- --tenant velor          move legacy data into a tenant
//   npm run migrate -- --tenant velor --force  re-run every step
//   npm run migrate -- --tenant velor --only 024-purge-merchant-secrets --confirm-irreversible
//                                              opt-in, irreversible: take a backup first
//   npm run migrate -- --tenant velor --only 028-backfill-pathao-shipments --dry-run
//                                              counts only, writes and records nothing
//   npm run migrate:cutover                    drop global unique indexes (after migrate)
//   npm run migrate:audit                      read-only: is this database ready for strict mode?
require("module-alias/register");
const mongoose = require("mongoose");
const dotenv = require("dotenv");
dotenv.config();
const { runMigrations, runCutover } = require("./runner");
const { auditTenancy, formatAudit } = require("./audit");
const { parseMigrateArgs } = require("./cliArgs");

(async () => {
  // Parsed before connecting: a missing --tenant or --only value stops here
  const opts = parseMigrateArgs(process.argv.slice(2));
  await mongoose.connect(process.env.DATABASE_URL, { autoIndex: false });
  try {
    if (opts.audit) {
      const report = await auditTenancy();
      console.log(formatAudit(report));
      console.log("", JSON.stringify(report, null, 2));
      if (!report.ready) process.exitCode = 1;
    } else {
      const result = opts.cutover
        ? await runCutover()
        : await runMigrations({
          tenantSlug: opts.tenantSlug,
          force: opts.force,
          only: opts.only,
          confirmIrreversible: opts.confirmIrreversible,
          dryRun: opts.dryRun,
        });
      console.log(JSON.stringify(result, null, 2));
    }
  } finally {
    await mongoose.disconnect();
    try {
      const { connection, cache } = require("../config/redis.config");
      await Promise.allSettled([connection.quit(), cache.quit()]);
    } catch {
      // Redis was never used
    }
  }
})().catch((error) => {
  console.error("Migration failed:", error.message);
  process.exit(1);
});
