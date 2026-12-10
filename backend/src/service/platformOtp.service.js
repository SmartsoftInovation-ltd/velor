const crypto = require("crypto");
const { cache } = require("../config/redis.config");
const { sendPlatformSms } = require("./platformSms.service");

// Second factor for the Platform Console. The password alone is not enough: a
// one-time code goes to the signing-in operator's own phone, and only that code exchanges
// for a session. Codes live in Redis so they expire on their own and survive a
// restart no longer than their TTL.

const TTL_SECONDS = 5 * 60;
const MAX_ATTEMPTS = 5;
// A new code cannot be requested until the previous one is this old
const RESEND_AFTER_SECONDS = 60;

const key = (challengeId) => `platform:otp:${challengeId}`;

// What a code is for. A sign-in code never resets a password, nor the other way round.
const PURPOSES = {
  login: (code) => `Your Platform Console code is ${code}. It expires in 5 minutes. Do not share it with anyone.`,
  reset: (code) =>
    `Your Platform Console password reset code is ${code}. It expires in 5 minutes. If you did not ask for it, ignore this message.`,
};

// The operator's own phone. PLATFORM_ADMIN_PHONE only covers accounts saved
// before operators had a phone, so they can still sign in and add one.
const operatorPhone = (user) => user?.phone?.trim() || process.env.PLATFORM_ADMIN_PHONE?.trim() || null;

// Only a hash of the code is stored: Redis never holds a usable code
const hashCode = (challengeId, code) =>
  crypto.createHmac("sha256", process.env.PLATFORM_ACCESS_TOKEN_SECRET || "platform-otp").update(`${challengeId}:${code}`).digest("hex");

// Last 2 digits shown, so the operator can tell which SMS to read: 01******62
const maskPhone = (phone) => `${phone.slice(0, 2)}${"*".repeat(Math.max(0, phone.length - 4))}${phone.slice(-2)}`;

/**
 * Creates a challenge, texts the code to the operator's phone and returns what the
 * client needs to show the code screen. Throws when there is no phone to send to
 * or the SMS provider rejects the message.
 */
const startChallenge = async (user, { purpose = "login" } = {}) => {
  const phone = operatorPhone(user);
  if (!phone) throw new Error("The operator has no phone and PLATFORM_ADMIN_PHONE is not configured");

  const challengeId = crypto.randomUUID();
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");

  await cache.set(
    key(challengeId),
    JSON.stringify({ sub: user._id.toString(), purpose, hash: hashCode(challengeId, code), attempts: 0, createdAt: Date.now() }),
    "EX",
    TTL_SECONDS,
  );

  try {
    await sendPlatformSms(phone, PURPOSES[purpose](code));
  } catch (error) {
    await cache.del(key(challengeId));
    throw error;
  }

  return { challengeId, phone: maskPhone(phone), expiresInSeconds: TTL_SECONDS };
};

const VERIFY_FAILED = { ok: false };

/**
 * Checks a code against a challenge. A correct code is consumed, so it works
 * once. Too many wrong guesses burn the challenge and a new code is needed.
 *
 * @returns {Promise<{ ok: true, sub: string } | { ok: false }>}
 */
const verifyChallenge = async (challengeId, code, purpose = "login") => {
  if (!challengeId || !/^\d{6}$/.test(String(code || ""))) return VERIFY_FAILED;

  const raw = await cache.get(key(challengeId));
  if (!raw) return VERIFY_FAILED;

  const challenge = JSON.parse(raw);
  // Challenges saved before purposes existed were all sign-ins
  if ((challenge.purpose || "login") !== purpose) return VERIFY_FAILED;
  const expected = Buffer.from(challenge.hash, "hex");
  const given = Buffer.from(hashCode(challengeId, code), "hex");

  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
    const attempts = (challenge.attempts || 0) + 1;
    if (attempts >= MAX_ATTEMPTS) {
      await cache.del(key(challengeId));
    } else {
      // Keep whatever life the challenge has left; a wrong guess does not extend it
      const ttl = await cache.ttl(key(challengeId));
      await cache.set(key(challengeId), JSON.stringify({ ...challenge, attempts }), "EX", Math.max(1, ttl));
    }
    return VERIFY_FAILED;
  }

  await cache.del(key(challengeId));
  return { ok: true, sub: challenge.sub };
};

/**
 * True when the challenge exists and is young enough that a resend would just be
 * spamming the operator's phone.
 */
const isTooSoonToResend = async (challengeId) => {
  const raw = challengeId && (await cache.get(key(challengeId)));
  if (!raw) return false;
  const { createdAt } = JSON.parse(raw);
  return Date.now() - createdAt < RESEND_AFTER_SECONDS * 1000;
};

/**
 * What a reset request answers for a phone no operator has: the same shape as
 * a real challenge, so the answer never tells whether the number is on file.
 * Nothing is stored, so no code can ever match it.
 */
const decoyChallenge = (phone) => ({ challengeId: crypto.randomUUID(), phone: maskPhone(phone), expiresInSeconds: TTL_SECONDS });

/**
 * One password reset text per phone per RESEND_AFTER_SECONDS, whether or not
 * the phone is on file. False when one went out too recently.
 */
const claimResetSlot = async (phone) =>
  (await cache.set(`platform:reset-cooldown:${phone}`, "1", "EX", RESEND_AFTER_SECONDS, "NX")) === "OK";

const discardChallenge = (challengeId) => (challengeId ? cache.del(key(challengeId)) : Promise.resolve(0));

module.exports = {
  startChallenge,
  verifyChallenge,
  isTooSoonToResend,
  discardChallenge,
  decoyChallenge,
  claimResetSlot,
  operatorPhone,
  TTL_SECONDS,
  RESEND_AFTER_SECONDS,
};
