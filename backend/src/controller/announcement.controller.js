const { asynchandeler } = require("../lib/asyncHandeler");
const { apiResponse } = require("../utils/apiResponse");
const { customError } = require("../lib/CustomError");
const { statusCodes } = require("../constant/constant");
const { getTenantId } = require("../tenancy/context");
const settings = require("../settings/settings.service");

// The website's announcement bar, the strip above the header. It lives in the
// store's general settings (the storefront reads it from there) but is the
// seller's to write, under Website Settings, not the Platform Console's.
const MAX_LENGTH = 120;

const barOf = (general) => ({
  enabled: general.announcementEnabled === "on",
  text: general.announcementText || "",
});

// @desc  The announcement bar, for the dashboard form
exports.getAnnouncement = asynchandeler(async (_req, res) => {
  const { general } = await settings.getSettings(getTenantId());
  return apiResponse.sendSuccess(res, statusCodes.OK, "Announcement bar", barOf(general));
});

// @desc  Save the announcement bar. Turning it on needs some text.
exports.saveAnnouncement = asynchandeler(async (req, res) => {
  const { enabled, text } = req.body || {};
  if (typeof enabled !== "boolean") throw new customError("enabled must be true or false", statusCodes.BAD_REQUEST);
  if (typeof text !== "string") throw new customError("Announcement text is required", statusCodes.BAD_REQUEST);
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length > MAX_LENGTH) {
    throw new customError(`Announcement text can be at most ${MAX_LENGTH} characters`, statusCodes.BAD_REQUEST);
  }
  if (enabled && !clean) throw new customError("Write the announcement before turning it on", statusCodes.BAD_REQUEST);

  await settings.updateSection(
    getTenantId(),
    "general",
    { announcementEnabled: enabled ? "on" : "off", announcementText: clean },
    { allowedFields: ["announcementEnabled", "announcementText"], updatedBy: req.user?._id || null },
  );
  const { general } = await settings.getSettings(getTenantId());
  return apiResponse.sendSuccess(res, statusCodes.OK, "Announcement bar saved", barOf(general));
});
