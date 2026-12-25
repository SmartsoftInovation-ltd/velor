"use strict";
/**
 * Courier rollout CLI (Sprint 6 Task 20).
 *
 *   npm run courier:check -- --tenant <slug> | --all        read-only reconciliation JSON per store; exit 1 if any is not ok
 *   npm run courier:flag  -- --tenant <slug> --on | --off   switches courierV2 for one store; prints { tenant, courierV2 }
 *   npm run courier:rehearse                                rollback rehearsal on a LOCAL copy (REHEARSAL_MONGO_URI, REHEARSAL_REDIS_URL)
 *
 * Output is JSON and fixed words; no key, token or connection string is ever printed.
 */
const path = require("path");
const { parseMongoUri, isLocalHost } = require("../../perf/lib/guard");

const refuse = (why) => new Error(`[courier:rehearse] REFUSING TO RUN: ${why}`);

/**
 * The rehearsal writes and deletes data, so it runs only against a local Mongo whose database
 * name holds "rehearsal" or "test", and a local Redis. Returns { dbName, hosts }; throws otherwise.
 */
const assertRehearsalTarget = ({ mongoUri, redisUrl }) => {
  if (!mongoUri) throw refuse("REHEARSAL_MONGO_URI is not set");
  if (!redisUrl) throw refuse("REHEARSAL_REDIS_URL is not set");
  let parsed;
  try {
    parsed = parseMongoUri(mongoUri);
  } catch {
    throw refuse("the Mongo URI is not a plain mongodb:// URI");
  }
  if (parsed.hosts.some((h) => !isLocalHost(h))) throw refuse("the Mongo host is not local");
  if (!/rehearsal|test/i.test(parsed.dbName)) throw refuse("the database name must contain \"rehearsal\" or \"test\"");
  let redisHost;
  try {
    redisHost = new URL(redisUrl).hostname;
  } catch {
    throw refuse("the Redis URL cannot be read");
  }
  if (!isLocalHost(redisHost)) throw refuse("the Redis host is not local");
  return { dbName: parsed.dbName, hosts: parsed.hosts };
};

const parseArgs = (argv) => {
  const out = { tenant: null, all: false, on: false, off: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--tenant") {
      if (out.tenant !== null || !argv[i + 1] || argv[i + 1].startsWith("--")) throw new Error("Give exactly one --tenant <slug>");
      out.tenant = argv[i + 1];
      i += 1;
    } else if (flag === "--all") out.all = true;
    else if (flag === "--on") out.on = true;
    else if (flag === "--off") out.off = true;
    else throw new Error(`Unknown argument ${flag}`);
  }
  return out;
};

// courier:flag changes one store at a time: never --all, always one slug and one direction
const validateFlagArgs = (args) => {
  if (args.all) throw new Error("Usage: courier:flag takes one --tenant <slug>, never --all");
  if (!args.tenant) throw new Error("Give --tenant <slug>");
  if (args.on === args.off) throw new Error("Give exactly one of --on or --off");
  return args;
};

const loadModels = () => {
  const fs = require("fs");
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".js")) require(full);
    }
  };
  walk(path.join(__dirname, "..", "models"));
};

const closeRedis = async () => {
  try {
    const { connection, cache } = require("../config/redis.config");
    const queues = ["audit", "courier"].map((n) => {
      try {
        return require(`../queues/${n}.queue`)[`${n}Queue`].close();
      } catch {
        return null;
      }
    });
    await Promise.allSettled([...queues, connection.quit(), cache.quit()]);
  } catch {
    // Redis was never used
  }
};

async function runCheckOrFlag(command, args) {
  require("dotenv").config();
  require("module-alias/register");
  const mongoose = require("mongoose");
  await mongoose.connect(process.env.DATABASE_URL, { autoIndex: false });
  try {
    const Tenant = require("../models/platform/tenant.model");
    const { runAsPlatform, runForTenant } = require("../tenancy/context");
    const { reconcileCheck, setCourierV2 } = require("../service/couriers/courierRollout.service");
    const tenants = await runAsPlatform(() => (args.all ? Tenant.find({}).sort({ slug: 1 }).lean() : Tenant.find({ slug: args.tenant }).lean()));
    if (!tenants.length) throw new Error(args.all ? "No tenants found" : `Tenant "${args.tenant}" not found`);
    let allOk = true;
    for (const tenant of tenants) {
      if (command === "check") {
        const report = await runForTenant(tenant._id, () => reconcileCheck());
        console.log(JSON.stringify({ tenant: tenant.slug, ...report }));
        if (!report.ok) allOk = false;
      } else {
        const done = await setCourierV2(tenant._id, args.on);
        console.log(JSON.stringify({ tenant: tenant.slug, courierV2: done.courierV2 }));
      }
    }
    return allOk ? 0 : 1;
  } finally {
    await mongoose.disconnect();
    await closeRedis();
  }
}

async function runRehearsal() {
  const mongoUri = process.env.REHEARSAL_MONGO_URI;
  const redisUrl = process.env.REHEARSAL_REDIS_URL;
  const target = assertRehearsalTarget({ mongoUri, redisUrl });
  // Point the app's own config at the rehearsal targets before any src/ module is required
  process.env.DATABASE_URL = mongoUri;
  process.env.REDIS_URL = redisUrl;
  process.env.TENANCY_MODE = "strict";
  process.env.COURIER_ALERT_EMAIL = "off";
  if (!process.env.SETTINGS_ENCRYPTION_KEYS) {
    // The rehearsal store's fake keys are encrypted under a key made for this run only
    process.env.SETTINGS_ENCRYPTION_KEYS = `v1:${require("crypto").randomBytes(32).toString("base64")}`;
  }
  require("dotenv").config();
  require("module-alias/register");
  const mongoose = require("mongoose");
  loadModels();
  // A single local node of a replica set (the perf stack) advertises member names this machine
  // cannot resolve, so talk to the one host directly unless the URI says otherwise
  const direct = target.hosts.length === 1 && !/[?&](directConnection|replicaSet)=/i.test(mongoUri);
  await mongoose.connect(mongoUri, { autoIndex: true, ...(direct ? { directConnection: true } : {}) });
  // Re-check the database the driver really uses
  if (!/rehearsal|test/i.test(mongoose.connection.name)) throw refuse("the connected database name is not a rehearsal one");
  const say = (line) => console.log(`[courier:rehearse] ${line}`);
  say(`target db=${target.dbName} hosts=${target.hosts.join(",")}`);
  let stub;
  try {
    require("../settings/settings.service").setSettingsPublisher(async () => {});
    await Promise.all(mongoose.modelNames().map((n) => mongoose.model(n).init().catch(() => {})));
    const { createStub } = require("../../scripts/steadfastStub");
    const { rehearse } = require("../service/couriers/courierRollout.service");
    stub = createStub();
    const server = await stub.listen(0);
    const stubUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
    let n = 0;
    const result = await rehearse({
      stubUrl,
      onStep: (step) => {
        n += 1;
        say(`step ${n} ${step.name} ${step.ok ? "OK" : "FAILED"} ${step.detail}`);
      },
    });
    say(result.ok ? "REHEARSAL PASSED" : `REHEARSAL FAILED at ${result.failedAt}`);
    return result.ok ? 0 : 1;
  } finally {
    if (stub) await stub.close();
    await mongoose.disconnect();
    await closeRedis();
  }
}

async function main(argv) {
  const [command, ...rest] = argv;
  if (command === "rehearse") return runRehearsal();
  const args = parseArgs(rest);
  if (command === "check") {
    if (!args.all && !args.tenant) throw new Error("Give --tenant <slug> or --all");
    return runCheckOrFlag("check", args);
  }
  if (command === "flag") {
    validateFlagArgs(args);
    return runCheckOrFlag("flag", args);
  }
  throw new Error("Usage: courierRollout.js check|flag|rehearse");
}

module.exports = { assertRehearsalTarget, parseArgs, validateFlagArgs, main };

if (require.main === module) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error) => {
      // The message is ours (fixed words); a driver error is replaced
      console.error(error && /^(\[courier:rehearse\]|Give|Unknown|Usage|Tenant|No tenants)/.test(error.message) ? error.message : "Courier rollout command failed");
      process.exit(1);
    });
}
