const { waitFor } = require("./waitFor");

// Polls fn until it stops throwing (alias kept for the brief's naming)
const eventually = (fn, options) => waitFor(fn, options);

/**
 * Resolves when the BullMQ job reaches a final state.
 * Returns { state, job } — state is "completed" or "failed" (after every retry).
 *
 * The job is read again once its state is final: `getJob` copies the hash when it is called, so a
 * job read just before the worker finished still has `returnvalue: null` (the flake that hit
 * `job.returnvalue` assertions under load).
 */
const waitForJob = async (queue, jobId, { timeout = 25000, states = ["completed", "failed"] } = {}) =>
  waitFor(
    async () => {
      const first = await queue.getJob(jobId);
      if (!first) throw new Error(`job ${jobId} not found`);
      const state = await first.getState();
      if (!states.includes(state)) throw new Error(`job ${jobId} is ${state}`);
      const job = (await queue.getJob(jobId)) || first;
      return { state, job };
    },
    { timeout, interval: 25 },
  );

module.exports = { eventually, waitForJob, waitFor };
