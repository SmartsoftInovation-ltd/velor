import { describe, expect, it } from "vitest";
import { ACTION_HINTS, MODULE_GROUPS, MODULE_LABELS, actionsForModule, moduleLabel } from "./permissionCatalog";
import { PERMISSIONS } from "../config/permissions";

// The slug the backend gives a permission name (slugify, lower + strict)
const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/[\s-]+/g, "-");

const group = (label: string) => MODULE_GROUPS.find((g) => g.label === label)?.modules ?? [];

describe("permission catalog", () => {
  it("orders Product, Variant and Purchase as the sidebar does", () => {
    expect(group("Product")).toEqual(["Product", "Barcode Print", "Category", "Sub Category", "Brand"]);
    expect(group("Variant")).toEqual(["Variant"]);
    expect(group("Purchase")).toEqual(["Purchase", "Purchase Return"]);
    const salesPurchase = MODULE_GROUPS.filter((g) => g.section === "Sales Purchase").map((g) => g.label);
    expect(salesPurchase.slice(0, 3)).toEqual(["Product", "Variant", "Purchase"]);
  });

  it("orders Sales, Discount & Coupon and Stock as the sidebar does", () => {
    expect(group("Sales")).toEqual([
      "Retail Sales", "Wholesale Sales", "Sales History", "Retail Sale Order", "Whole Sale Order", "Draft Order", "Sales Return",
    ]);
    expect(group("Discount & Coupon")).toEqual(["Discount", "Coupon"]);
    expect(group("Coupon")).toEqual([]);
    expect(group("Stock")).toEqual([
      "View All Stock", "Category Stock Details", "Size & Color Wise Stock", "Size Wise Stock", "Low Stock", "Stock Adjustment",
    ]);
  });

  it("orders Profile and All Accounts as the sidebar does", () => {
    expect(MODULE_GROUPS.filter((g) => g.section === "Profile").map((g) => g.label)).toEqual(["Customer", "Supplier", "Employee"]);
    expect(group("Customer")).toEqual(["Customer", "Customer Payment", "Advance Payment", "Customer Type"]);
    expect(group("Supplier")).toEqual(["Supplier", "Supplier Payment"]);
    expect(group("Employee")).toEqual(["Employee", "Designation", "Department", "Section"]);
    expect(group("All Accounts")).toEqual(["Add Transaction", "Money Transfer", "Money Handover", "Transaction Category", "Add Account"]);
  });

  it("offers only View on the stock pages, which change nothing", () => {
    for (const name of ["View All Stock", "Category Stock Details", "Size & Color Wise Stock", "Size Wise Stock", "Low Stock"]) {
      expect(actionsForModule(name)).toEqual(["view"]);
    }
  });

  it("keeps add, edit and delete on Stock Adjustment, which does change stock", () => {
    expect(actionsForModule("Stock Adjustment")).toEqual(["view", "add", "edit", "delete"]);
  });

  it("lists the screens that used to borrow another module's permission", () => {
    expect(group("Sales")).toEqual(expect.arrayContaining(["Sales Return", "Draft Order"]));
    expect(group("SMS Notifications")).toEqual(["Send SMS", "Due SMS", "Send Bulk SMS", "SMS Info"]);
    expect(group("User Role & Permission")).toEqual(
      expect.arrayContaining(["Create User", "Create Role", "Create Permission", "Assign Role", "Audit Log"]),
    );
  });

  it("has a Settings module with every settings screen", () => {
    expect(group("Settings")).toEqual(["Store Information"]);
    expect(group("Website Settings")).toEqual([
      "Site Information", "Outlet Information", "Create Banner", "Discount Banner", "Limited Offer", "Size Chart", "Delivery Charge",
    ]);
  });

  it("gives Supplier Payment, Add Transaction and Money Transfer a Print action", () => {
    for (const name of ["Supplier Payment", "Add Transaction", "Money Transfer"]) {
      expect(actionsForModule(name)).toEqual(["view", "add", "edit", "delete", "print"]);
    }
    expect(actionsForModule("Due SMS")).toEqual(["view", "add", "edit", "delete"]);
  });

  it("puts every module in exactly one group", () => {
    const all = MODULE_GROUPS.flatMap((g) => g.modules);
    const repeated = all.filter((m, i) => all.indexOf(m) !== i);
    expect(repeated).toEqual([]);
  });

  // Every permission the sidebar and the routes check (config/permissions.ts)
  // must be grantable on the Role & Permission pages
  it("covers every permission the app checks", () => {
    const onPage = new Set(MODULE_GROUPS.flatMap((g) => g.modules).map(slugOf));
    const missing = Object.values(PERMISSIONS).filter((slug) => !onPage.has(slug));
    expect(missing).toEqual([]);
  });

  it("lists every report on the All Reports hub", () => {
    for (const report of ["Top Salesman Report", "Invoice Profit Report", "Supplier Dues Report", "Top Customer Report"]) {
      expect(MODULE_GROUPS.some((g) => g.modules.includes(report))).toBe(true);
    }
  });

  // Same sections, in the same order, as the sidebar
  it("follows the sidebar's sections and order", () => {
    const sections = MODULE_GROUPS.map((g) => g.section).filter((x, i, all) => all.indexOf(x) === i);
    expect(sections).toEqual([
      "Menu", "Sales Purchase", "Discount Management", "Stock Management", "Website Management",
      "Profile", "Accounts Management", "Analytics & Users", "General Settings",
    ]);
    // a section's groups sit together, never split
    const runs = MODULE_GROUPS.map((g) => g.section).filter((x, i, all) => i === 0 || all[i - 1] !== x);
    expect(runs).toEqual(sections);
    const website = MODULE_GROUPS.filter((g) => g.section === "Website Management").map((g) => g.label);
    expect(website).toEqual(["Web Order", "Courier", "Website Settings", "Flash Sale"]);
  });

  // Report groups list their reports in the All Reports hub's order
  it("orders the Customer and Accounts reports as the hub does", () => {
    expect(group("Customer Report")).toEqual([
      "Customer Sales Invoice Report", "Customer Invoice Profit Report", "Top Customer Report",
      "Customer Sales Product Report", "Customer Sales Summary Report", "Customer Payment Report",
      "Customer Balance Summary Report", "Customer Ledger Report", "Customer Due List Report",
    ]);
    expect(group("Accounts Report").slice(0, 8)).toEqual([
      "Transaction Report", "Transaction Summary", "All Transaction Summary", "Accounts Ledger", "Account Day Transaction",
      "Account Transaction Summary", "Account Balance", "Fund Handover",
    ]);
  });

  // Dashboard widgets in the order the boxes sit on the page
  it("orders the dashboard widgets as the dashboard page does", () => {
    expect(group("Dashboard").slice(0, 8)).toEqual([
      "Dashboard", "Dashboard Total Invoices", "Dashboard Total Sale", "Dashboard Total Transaction",
      "Dashboard Accounts Balance", "Dashboard Inventory Items", "Dashboard Employee", "Dashboard Supplier",
    ]);
    expect(group("Dashboard").slice(-3)).toEqual([
      "Dashboard Accounts Balance List", "Dashboard Low Stock Alert", "Dashboard Payment Status",
    ]);
  });

  describe("courier labels and hints", () => {
    it("shows Courier Merchant as Courier Settings and leaves other names alone", () => {
      expect(moduleLabel("Courier Merchant")).toBe("Courier Settings");
      expect(moduleLabel("Courier Delivery")).toBe("Courier Delivery");
      expect(MODULE_LABELS).toEqual({ "Courier Merchant": "Courier Settings" });
    });

    it("names the group Courier and keeps the modules and their actions", () => {
      expect(group("Courier")).toEqual(["Courier Merchant", "Courier Delivery", "Courier Return"]);
      expect(group("Courier & Merchant")).toEqual([]);
      expect(actionsForModule("Courier Merchant")).toEqual(["view", "edit"]);
      expect(actionsForModule("Courier Delivery")).toEqual(["view", "add", "edit"]);
      expect(actionsForModule("Courier Return")).toEqual(["view", "add", "edit"]);
    });

    it("gives every hinted module a place in the group, and only actions it offers", () => {
      for (const [mod, hints] of Object.entries(ACTION_HINTS)) {
        expect(group("Courier")).toContain(mod);
        for (const action of Object.keys(hints)) expect(actionsForModule(mod)).toContain(action);
      }
    });

    it("words the hints in plain language", () => {
      expect(ACTION_HINTS["Courier Merchant"]).toEqual({
        view: "See courier settings and logs",
        edit: "Save keys, test, make a webhook token",
      });
      expect(ACTION_HINTS["Courier Delivery"]?.add).toBe("Book parcels");
      expect(ACTION_HINTS["Courier Return"]?.edit).toBe("Confirm returned items (adds stock)");
    });
  });
});
