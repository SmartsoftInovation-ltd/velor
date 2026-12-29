// Argument parsing for `npm run migrate`, kept apart from cli.js so it can be tested without a
// database. A flag whose value is missing is an error, never a default: `--tenant $SLUG` with
// SLUG unset used to reach Tenant.findOne({ slug: undefined }), which Mongoose casts to {} and
// so picks the first store (final review I2), and `--only` last used to run every migration.

const usageError = (message) => {
  const error = new Error(message);
  error.name = "UsageError";
  return error;
};

const isName = (v) => typeof v === "string" && v.trim() !== "";

// Throws unless the options name one store, and `only` (when given) names one migration
const assertMigrateOptions = ({ tenantSlug, only } = {}) => {
  if (!isName(tenantSlug)) throw usageError("tenantSlug must be a non-empty store slug");
  if (only !== null && only !== undefined && !isName(only)) {
    throw usageError("only must be a migration name when given");
  }
};

const parseMigrateArgs = (args) => {
  const flag = (name) => args.includes(`--${name}`);
  // The argument after the flag, or null when it is missing, empty or another flag
  const value = (name) => {
    const at = args.indexOf(`--${name}`);
    if (at === -1) return null;
    const next = args[at + 1];
    if (!isName(next) || next.startsWith("--")) return null;
    return next.trim();
  };

  const audit = flag("audit");
  const cutover = flag("cutover");
  const options = {
    audit,
    cutover,
    tenantSlug: value("tenant"),
    force: flag("force"),
    only: flag("only") ? value("only") : null,
    confirmIrreversible: flag("confirm-irreversible"),
    dryRun: flag("dry-run"),
  };
  if (audit || cutover) return options;

  if (!options.tenantSlug) throw usageError("--tenant needs a store slug, e.g. --tenant velor");
  if (flag("only") && !options.only) throw usageError("--only needs a migration name, e.g. --only 021-courier-indexes");
  if (options.dryRun && !options.only) throw usageError("--dry-run needs --only <migration>, e.g. --only 028-backfill-pathao-shipments");
  return options;
};

module.exports = { parseMigrateArgs, assertMigrateOptions };
