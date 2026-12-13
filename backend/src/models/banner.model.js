const mongoose = require("mongoose");
const { tenantPlugin } = require("../tenancy/tenantPlugin");
const { default: slugify } = require("slugify");
const { customError } = require("../lib/CustomError");
const { statusCodes } = require("../constant/constant");

const imageSchema = new mongoose.Schema(
  {
    url: { type: String, default: "" },
    publicId: { type: String, default: "" },
    // Cloudinary account the asset lives in (tenants can change accounts)
    cloudName: { type: String, default: "" },
    status: {
      type: String,
      enum: ["pending", "processing", "uploaded", "failed"],
      default: "pending",
    },
    localPath: { type: String, default: "" },
    tries: { type: Number, default: 0 },
    lastError: { type: String, default: "" },
  },
  { _id: false },
);

const bannerSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      trim: true,
    },
    slug: {
      type: String,
      unique: true,
      lowercase: true,
      trim: true,
    },
    image: {
      type: imageSchema,
      default: () => ({}),
    },
    link: {
      type: String,
      trim: true,
    },
    headLine: {
      type: String,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    priority: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true,
  },
);

//  Generate slug before saving

bannerSchema.pre("save", function (next) {
  // Title is optional: an untitled banner still needs a slug, since the
  // dashboard views, edits and deletes banners by slug.
  if (!this.slug || this.isModified("title")) {
    this.slug =
      slugify(this.title || "", { lower: true, strict: true }) ||
      `banner-${this._id}`;
  }
  next();
});

// Check duplicate slug

bannerSchema.pre("save", async function (next) {
  try {
    const existingBanner = await this.constructor.findOne({ slug: this.slug });
    if (
      existingBanner &&
      existingBanner._id.toString() !== this._id.toString()
    ) {
      return next(
        new customError(
          `Banner with slug "${this.slug}" or title "${this.title}" already exists`,
          statusCodes.BAD_REQUEST,
        ),
      );
    }
    next();
  } catch (error) {
    next(error);
  }
});

//
// Update slug when findOneAndUpdate
//
bannerSchema.pre("findOneAndUpdate", async function (next) {
  const update = this.getUpdate();
  if (update.title) {
    update.slug = slugify(update.title, { lower: true, strict: true });
  }
  next();
});

bannerSchema.plugin(tenantPlugin);
module.exports =
  mongoose.models.Banner || mongoose.model("Banner", bannerSchema);
