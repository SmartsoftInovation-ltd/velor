"use strict";

// One shared guard for cron jobs that run on every API replica (ADR-013): the first replica to
// set the key runs the job, the rest skip. The key expires by itself, so a crashed replica
// never blocks the next slot. Fails closed: with Redis down, no replica runs the job.
async function acquireCronLock(
  key,
  ttlSeconds,
  { redis = require("../config/redis.config").cache } = {},
) {
  try {
    return (await redis.set(key, "1", "EX", ttlSeconds, "NX")) === "OK";
  } catch {
    // Fixed text only: the error could echo a connection string.
    console.warn("[Cron:lock] redis unavailable");
    return false;
  }
}

module.exports = { acquireCronLock };
