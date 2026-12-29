const { parseMigrateArgs, assertMigrateOptions } = require("../../src/migrations/cliArgs");

describe("migrate CLI arguments (final review I2, T12)", () => {
  it("reads --tenant, --only, --force and --confirm-irreversible", () => {
    expect(parseMigrateArgs(["--tenant", "velor", "--only", "024-purge-merchant-secrets", "--confirm-irreversible"])).toEqual({
      audit: false,
      cutover: false,
      tenantSlug: "velor",
      force: false,
      only: "024-purge-merchant-secrets",
      confirmIrreversible: true,
      dryRun: false,
    });
    expect(parseMigrateArgs(["--force", "--tenant", "velor"])).toMatchObject({ tenantSlug: "velor", force: true, only: null });
  });

  it("--tenant as the last argument (an unset $SLUG) is an error, never the first tenant", () => {
    expect(() => parseMigrateArgs(["--only", "024-purge-merchant-secrets", "--confirm-irreversible", "--tenant"])).toThrow(
      /--tenant needs a store slug/,
    );
  });

  it("--tenant followed by another flag or an empty value is an error", () => {
    expect(() => parseMigrateArgs(["--tenant", "--force"])).toThrow(/--tenant needs a store slug/);
    expect(() => parseMigrateArgs(["--tenant", ""])).toThrow(/--tenant needs a store slug/);
    expect(() => parseMigrateArgs(["--tenant", "   "])).toThrow(/--tenant needs a store slug/);
  });

  it("no --tenant at all is an error for a migrate run", () => {
    expect(() => parseMigrateArgs(["--force"])).toThrow(/--tenant needs a store slug/);
    expect(() => parseMigrateArgs([])).toThrow(/--tenant needs a store slug/);
  });

  it("--only with no name (also as the last argument) is an error, not run-all", () => {
    expect(() => parseMigrateArgs(["--tenant", "velor", "--force", "--only"])).toThrow(/--only needs a migration name/);
    expect(() => parseMigrateArgs(["--only", "--tenant", "velor"])).toThrow(/--only needs a migration name/);
    expect(() => parseMigrateArgs(["--tenant", "velor", "--only", ""])).toThrow(/--only needs a migration name/);
  });

  it("--dry-run reads with --only and is an error without it", () => {
    expect(parseMigrateArgs(["--tenant", "velor", "--only", "028-backfill-pathao-shipments", "--dry-run"])).toMatchObject({
      tenantSlug: "velor",
      only: "028-backfill-pathao-shipments",
      dryRun: true,
    });
    expect(() => parseMigrateArgs(["--tenant", "velor", "--dry-run"])).toThrow(/--dry-run needs --only/);
  });

  it("--audit and --cutover need no tenant", () => {
    expect(parseMigrateArgs(["--audit"])).toMatchObject({ audit: true });
    expect(parseMigrateArgs(["--cutover"])).toMatchObject({ cutover: true });
  });

  it("assertMigrateOptions rejects a missing or empty tenantSlug and an empty only", () => {
    expect(() => assertMigrateOptions({ tenantSlug: undefined })).toThrow(/tenantSlug/);
    expect(() => assertMigrateOptions({ tenantSlug: null })).toThrow(/tenantSlug/);
    expect(() => assertMigrateOptions({ tenantSlug: "" })).toThrow(/tenantSlug/);
    expect(() => assertMigrateOptions({ tenantSlug: 42 })).toThrow(/tenantSlug/);
    expect(() => assertMigrateOptions({ tenantSlug: "velor", only: "" })).toThrow(/only/);
    expect(() => assertMigrateOptions({ tenantSlug: "velor", only: undefined })).not.toThrow();
    expect(() => assertMigrateOptions({ tenantSlug: "velor", only: null })).not.toThrow();
    expect(() => assertMigrateOptions({ tenantSlug: "velor", only: "021-courier-indexes" })).not.toThrow();
  });
});
