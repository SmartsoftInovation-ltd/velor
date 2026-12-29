"use strict";

require("dotenv").config();
require("module-alias/register");
require("../config/timezone");

const { Worker } = require("bullmq");
const { tenantJob } = require("@/tenancy/queue");
const { startSettingsInvalidationListener } = require("@/settings/settings.service");
const { AUDIT_QUEUE_NAME } = require("@/queues/audit.queue");
const { connection } = require("@/config/redis.config");
const { queuePrefix } = require("@/queues/prefix");
const { auditLogModel } = require("@/models/auditLog.model");
const { dbConnect } = require("@/database/db");
const { onShutdown } = require("@/lib/gracefulShutdown");

// Only when run as a process (npm run worker:audit); tests require the module
// for its processor without connecting or starting a worker.
if (require.main === module) {
  dbConnect()
    .then(() => {
      startSettingsInvalidationListener().catch((err) =>
        console.error("Settings invalidation listener failed:", err.message),
      );
      console.log("✅ Audit worker DB connected");
      const worker = startAuditWorker();
      // close() waits for the jobs already running before the process exits
      onShutdown("audit-worker", () => worker.close());
    })
    .catch((err) => {
      console.error("❌ Audit worker DB connection failed:", err.message);
      process.exit(1);
    });
}

const processAuditJob = async (job) => {
      // insert via native driver — bypasses the immutability pre-hooks
      // and skips schema re-validation on a payload the service already shaped
      // tenantId is stamped explicitly: the native driver skips the tenant plugin
      const { tenantId, ...entry } = job.data;

      // A row written without a tenantId belongs to no store: every scoped read
      // ANDs `{ tenantId }`, so it would silently vanish from the audit trail
      // instead of failing. tenantJob already rejects such a job in strict mode;
      // this refuses it in every mode, because the native driver has no plugin
      // behind it to catch the mistake.
      if (!tenantId) throw new Error(`Audit job ${job.id} has no tenantId`);

      const doc = {
        ...entry,
        tenantId: toObjectId(tenantId),
        createdAt: entry.createdAt ? new Date(entry.createdAt) : new Date(),
        ...(entry.user?.id && {
          user: { ...entry.user, id: toObjectId(entry.user.id) },
        }),
        ...(entry.entity?.id && {
          entity: { ...entry.entity, id: toObjectId(entry.entity.id) },
        }),
      };

      // Keyed by the job: a job that runs twice (a retry after the write but
      // before the ack, a stalled job re-run) finds its entry and writes nothing
      if (job.id === undefined || job.id === null) {
        await auditLogModel.collection.insertOne(doc);
        return { logged: true };
      }
      const jobId = String(job.id);
      const result = await auditLogModel.collection.updateOne(
        { tenantId: doc.tenantId, jobId },
        { $setOnInsert: { ...doc, jobId } },
        { upsert: true },
      );
      return { logged: result.upsertedCount === 1 };
};

function startAuditWorker(options = {}) {
  const worker = new Worker(
    AUDIT_QUEUE_NAME,
    tenantJob(processAuditJob),
    { connection, prefix: queuePrefix(), concurrency: 25, ...options },
  );

  worker.on("failed", (job, err) => {
    console.error(`[audit.worker] job ${job?.id} failed:`, err.message);
  });

  worker.on("ready", () => {
    console.log("🚀 Audit worker is ready and listening for jobs...");
  });

  // Without a listener, a Redis "Connection is closed" during close() or a
  // network drop is an unhandled 'error' event and takes the process down.
  worker.on("error", (err) => console.error("🔥 Audit Worker error:", err?.message));

  return worker;
}

function toObjectId(id) {
  const mongoose = require("mongoose");
  return mongoose.Types.ObjectId.isValid(id)
    ? new mongoose.Types.ObjectId(id)
    : id;
}

module.exports = { startAuditWorker, processAuditJob };
