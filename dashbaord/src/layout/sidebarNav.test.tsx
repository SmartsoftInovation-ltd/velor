import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook as baseRenderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useSidebarSections } from "./sidebarNav";

const counts = vi.hoisted(() => vi.fn());
vi.mock("../components/courier/api", () => ({ courierApi: { counts: (...a: unknown[]) => counts(...a) } }));

// The Courier badge reads the shipment counts, so the hook needs a query client
const renderHook = <T,>(fn: () => T) =>
  baseRenderHook(fn, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
    ),
  });

const auth = vi.hoisted(() => ({
  value: {} as Record<string, unknown>,
}));
const ownerAuth = { isSuperAdmin: true, isOwner: true, isLoading: false, can: () => true, features: {}, tenant: "shop" };
vi.mock("../context/AuthContext", () => ({ useAuth: () => auth.value }));
beforeEach(() => {
  auth.value = ownerAuth;
  counts.mockReset();
  counts.mockResolvedValue({ all: 0, byStatus: {}, attention: 0, attentionByReason: {} });
});
vi.mock("../platform/PlatformAuthContext", () => ({ usePlatformAuth: () => ({ operator: null }) }));

const links = (group: string) => {
  const { result } = renderHook(() => useSidebarSections());
  const item = result.current.flatMap((s) => s.items).find((i) => i.name === group);
  return item?.subItems?.map((s) => s.name);
};

describe("sidebar order", () => {
  it("lists Product links starting from the product itself", () => {
    expect(links("Product")).toEqual([
      "Create Product",
      "Product List",
      "Barcode Print",
      "Create Category",
      "Category List",
      "Create SubCategory",
      "SubCategory List",
      "Create Brand",
      "Brand List",
    ]);
  });

  it("lists Variant links", () => {
    expect(links("Variant")).toEqual(["Create Variant", "Variant List"]);
  });

  it("lists Purchase links, creating first", () => {
    expect(links("Purchase")).toEqual(["Create Purchase", "Purchase List", "Purchase Return", "Purchase Return List"]);
  });

  it("lists Sales links by what they do, keeping their names", () => {
    expect(links("Sales")).toEqual([
      "Add Retail Sales",
      "Add Wholesale Sales",
      "Sales History",
      "Add Retailsale Order",
      "Add Wholesale Order",
      "Order List",
      "Draft Order List",
      "Sales Return",
      "Sales Return List",
    ]);
  });

  it("puts discounts and coupons together under Discount Management", () => {
    const { result } = renderHook(() => useSidebarSections());
    const section = (label: string) => result.current.find((s) => s.label === label)?.items.map((i) => i.name);
    expect(section("Discount Management")).toEqual(["Discount & Coupon"]);
    expect(links("Discount & Coupon")).toEqual(["Create Discount", "Discount List", "Create Coupon", "Coupon List"]);
    expect(section("Website Management")).not.toContain("Coupon");
    expect(section("Menu") ?? []).not.toContain("Coupon");
  });

  it("lists Stock pages first, then adjustments", () => {
    expect(links("Stock")).toEqual([
      "View All Stock",
      "Category Stock Detail",
      "Color Wise Stock",
      "Size Wise Stock",
      "Low Stock",
      "Stock Adjustment",
      "Stock Adjustment List",
    ]);
  });

  it("groups Website Management as Web Order and Website Settings, with no legacy courier group", () => {
    const { result } = renderHook(() => useSidebarSections());
    const items = result.current.find((s) => s.label === "Website Management")?.items.map((i) => i.name);
    expect(items).toEqual(["Web Order", "Website Settings", "Flash Sale"]);
    expect(links("Web Order")).toEqual(["Create Web Order", "Web Order List", "Incomplete Order List"]);
    expect(links("Courier & Merchant")).toBeUndefined();
    expect(links("Website Settings")).toEqual([
      "Create Website Info",
      "Website Info List",
      "Return Policy",
      "Announcement Bar",
      "Create Outlet Info",
      "Outlet Info List",
      "Contact Messages",
      "Newsletter Subscribers",
      "Create Web Banner",
      "Web Banner List",
      "Create Discount Banner",
      "Discount Banner List",
      "Limited Offer",
      "Create Size Chart",
      "Size Chart List",
      "Create Delivery Charge",
      "Delivery Charge List",
    ]);
  });

  it("still opens every moved page at its old address", () => {
    const { result } = renderHook(() => useSidebarSections());
    const paths = result.current
      .flatMap((s) => s.items)
      .flatMap((i) => i.subItems ?? [])
      .map((s) => s.path);
    for (const path of [
      "/create-order", "/order-list", "/incomplete-order-list",
      "/add-site-info", "/site-info-list", "/add-outlet", "/outlet-list",
      "/add-banner", "/banner-list", "/add-discount", "/discount-banner-list",
      "/create-sizechart", "/sizechart-list", "/create-delivery-charge", "/delivery-charge-list",
    ]) {
      expect(paths).toContain(path);
    }
  });

  it("groups Profile as Customer, Supplier and Employee", () => {
    const { result } = renderHook(() => useSidebarSections());
    expect(result.current.find((s) => s.label === "Profile")?.items.map((i) => i.name)).toEqual([
      "Customer",
      "Supplier",
      "Employee",
    ]);
    expect(links("Customer")).toEqual([
      "Create Customer",
      "Customer List",
      "Customer Payment Receive",
      "Customer Payment Receive List",
      "Customer Advance Payment",
      "Customer Advance Payment List",
      "Create Customer Type",
      "Customer Type List",
    ]);
    expect(links("Supplier")).toEqual(["Create Supplier", "Supplier List", "Create Supplier Payment", "Supplier Payment List"]);
    expect(links("Employee")).toEqual([
      "Create Employee",
      "Employee List",
      "Create Designation",
      "Designation List",
      "Create Department",
      "Department List",
      "Create Section",
      "Section List",
    ]);
  });

  it("lists All Accounts with a create link beside each list", () => {
    expect(links("All Accounts ")).toEqual([
      "Create Transaction",
      "Transaction List",
      "Create Money Transfer",
      "Money Transfer List",
      "Create Money Handover",
      "Money Handover List",
      "Create Transaction Category",
      "Transaction Category List",
      "Create Account",
      "Account List",
    ]);
  });

  it("links the new create pages, only for people allowed to add", () => {
    const { result } = renderHook(() => useSidebarSections());
    const subs = result.current.flatMap((s) => s.items).flatMap((i) => i.subItems ?? []);
    expect(subs.find((s) => s.name === "Create Customer Type")).toMatchObject({ path: "/create-customer-type", action: "add" });
    expect(subs.find((s) => s.name === "Create Transaction Category")).toMatchObject({ path: "/add-transaction-category", action: "add" });
    expect(subs.find((s) => s.name === "Create Account")).toMatchObject({ path: "/add-account", action: "add" });
  });

  it("lists SMS Notifications, User Role & Permission and Settings", () => {
    expect(links("SMS Notifications")).toEqual(["Send SMS", "Send Due SMS", "Send Bulk SMS", "SMS Info"]);
    expect(links("User Role & Permission")).toEqual([
      "Create User",
      "User List",
      "Create Role",
      "Role List",
      "Create User Permission",
      "Assign Role Permission",
      "Audit User Log",
    ]);
    expect(links("Settings ")).toEqual(["Create Store Information", "Store Information List"]);
  });

  it("opens the role list for anyone who may view roles", () => {
    const { result } = renderHook(() => useSidebarSections());
    const subs = result.current.flatMap((s) => s.items).flatMap((i) => i.subItems ?? []);
    const roleList = subs.find((s) => s.name === "Role List");
    expect(roleList).toMatchObject({ path: "/role-list", module: "create-role" });
    expect(roleList?.action).toBeUndefined();
  });

  it("keeps Product, Variant and Purchase next to each other", () => {
    const { result } = renderHook(() => useSidebarSections());
    const names = result.current.find((s) => s.label === "Sales Purchase")?.items.map((i) => i.name);
    expect(names?.slice(0, 3)).toEqual(["Product", "Variant", "Purchase"]);
  });
});

describe("Courier group (courierV2)", () => {
  const websiteItems = () => {
    const { result } = renderHook(() => useSidebarSections());
    return result.current.find((s) => s.label === "Website Management")?.items ?? [];
  };
  const pages = (group: string) =>
    websiteItems().find((i) => i.name === group)?.subItems?.map((s) => [s.name, s.path]);

  const allNames = () => websiteItems().flatMap((i) => [i.name, ...(i.subItems ?? []).map((s) => s.name)]);

  it("has no Courier & Merchant group and no merchant or return-list entries, whatever the flag", () => {
    for (const features of [{ courierV2: false }, {}, { courierV2: true }]) {
      auth.value = { ...ownerAuth, features };
      expect(websiteItems().map((i) => i.name)).not.toContain("Courier & Merchant");
      for (const gone of ["Create Courier Merchant", "Courier Merchant List", "Courier Return List", "Create Courier Delivery"]) {
        expect(allNames()).not.toContain(gone);
      }
    }
  });

  it("shows the Courier group only on courierV2", () => {
    for (const features of [{ courierV2: false }, {}]) {
      auth.value = { ...ownerAuth, features };
      expect(websiteItems().map((i) => i.name)).not.toContain("Courier");
    }
  });

  it("shows Pathao delivery (add permission) only when Pathao is on", () => {
    auth.value = { ...ownerAuth, features: { couriers: { pathao: false, steadfast: true } } };
    expect(websiteItems().map((i) => i.name)).not.toContain("Pathao delivery");
    auth.value = { ...ownerAuth, features: { couriers: { pathao: true, steadfast: false } } };
    const item = websiteItems().find((i) => i.name === "Pathao delivery");
    expect(item?.path).toBe("/create-courier-delivery");
    expect(item?.module).toBe("courier-delivery");
    expect(item?.action).toBe("add");
    auth.value = { ...ownerAuth, isSuperAdmin: false, isOwner: false, features: { couriers: { pathao: true, steadfast: false } }, can: (m: string, a: string) => m === "courier-delivery" && a === "view" };
    expect(websiteItems().map((i) => i.name)).not.toContain("Pathao delivery");
  });

  it("swaps in the Courier group for an owner on courierV2", () => {
    auth.value = { ...ownerAuth, features: { courierV2: true } };
    expect(websiteItems().map((i) => i.name)).toEqual(["Web Order", "Courier", "Website Settings", "Flash Sale"]);
    expect(pages("Courier")).toEqual([
      ["Overview", "/courier/overview"],
      ["Ready to Ship", "/courier/ready"],
      ["Shipments", "/courier/shipments"],
      ["Needs Attention", "/courier/attention"],
      ["Returns", "/courier/returns"],
      ["Payouts & COD", "/courier/payouts"],
      ["Integration Logs", "/courier/logs"],
      ["Courier Settings", "/courier/settings"],
    ]);
    expect(pages("Courier")?.map(([name]) => name)).not.toContain("Courier Return List");
    expect(pages("Courier & Merchant")).toBeUndefined();
  });

  it("shows Integration Logs and Courier Settings to a user with just courier-merchant:view", () => {
    auth.value = {
      ...ownerAuth,
      isSuperAdmin: false,
      isOwner: false,
      features: { courierV2: true },
      can: (m: string, a: string) => m === "courier-merchant" && a === "view",
    };
    expect(pages("Courier")).toEqual([
      ["Integration Logs", "/courier/logs"],
      ["Courier Settings", "/courier/settings"],
    ]);
  });

  it("lists Overview, Ready to Ship, Shipments and Payouts & COD for courier-delivery:view", () => {
    auth.value = {
      ...ownerAuth,
      isSuperAdmin: false,
      isOwner: false,
      features: { courierV2: true },
      can: (m: string, a: string) => m === "courier-delivery" && a === "view",
    };
    expect(pages("Courier")).toEqual([
      ["Overview", "/courier/overview"],
      ["Ready to Ship", "/courier/ready"],
      ["Shipments", "/courier/shipments"],
      ["Payouts & COD", "/courier/payouts"],
    ]);
  });

  it("shows Returns only with courier-return:view", () => {
    auth.value = {
      ...ownerAuth, isSuperAdmin: false, isOwner: false, features: { courierV2: true },
      can: (m: string, a: string) => m === "courier-return" && a === "view",
    };
    expect(pages("Courier")).toEqual([["Returns", "/courier/returns"]]);
  });

  it("shows Needs Attention only with courier-delivery:edit", () => {
    const asUser = (canEdit: boolean) => {
      auth.value = {
        ...ownerAuth,
        isSuperAdmin: false,
        isOwner: false,
        features: { courierV2: true },
        can: (m: string, a: string) => m === "courier-delivery" && (a === "view" || (canEdit && a === "edit")),
      };
    };
    asUser(true);
    expect(pages("Courier")?.map(([name]) => name)).toContain("Needs Attention");
    asUser(false);
    expect(pages("Courier")?.map(([name]) => name)).not.toContain("Needs Attention");
  });

  it("shows no Needs Attention link without courierV2", () => {
    auth.value = { ...ownerAuth, features: { courierV2: false } };
    const all = websiteItems().flatMap((i) => i.subItems ?? []).map((s) => s.path);
    expect(all).not.toContain("/courier/attention");
  });

  it("shows no Shipments link without courierV2", () => {
    auth.value = { ...ownerAuth, features: { courierV2: false } };
    const all = websiteItems().flatMap((i) => i.subItems ?? []).map((s) => s.path);
    expect(all).not.toContain("/courier/shipments");
  });

  it("hides the Courier group from a user with no courier permission", () => {
    auth.value = {
      ...ownerAuth,
      isSuperAdmin: false,
      isOwner: false,
      features: { courierV2: true },
      can: () => false,
    };
    expect(websiteItems().map((i) => i.name)).not.toContain("Courier");
    expect(websiteItems().map((i) => i.name)).not.toContain("Courier & Merchant");
  });
});

describe("Needs Attention badge", () => {
  const attentionItem = () => {
    const { result } = renderHook(() => useSidebarSections());
    return result;
  };
  const badgeOf = (result: ReturnType<typeof attentionItem>) =>
    result.current.flatMap((s) => s.items).flatMap((i) => i.subItems ?? []).find((s) => s.name === "Needs Attention")?.badgeCount;
  const editor = (edit: boolean) => ({
    ...ownerAuth, isSuperAdmin: false, isOwner: false, features: { courierV2: true },
    can: (m: string, a: string) => m === "courier-delivery" && (a === "view" || (edit && a === "edit")),
  });

  it("carries the attention count when it is above zero", async () => {
    auth.value = editor(true);
    counts.mockResolvedValue({ all: 9, byStatus: {}, attention: 4, attentionByReason: {} });
    const result = attentionItem();
    await waitFor(() => expect(badgeOf(result)).toBe(4));
    expect(counts).toHaveBeenCalledWith({});
  });

  it("is absent at zero", async () => {
    auth.value = editor(true);
    const result = attentionItem();
    await waitFor(() => expect(counts).toHaveBeenCalled());
    await waitFor(() => expect(badgeOf(result)).toBeUndefined());
  });

  it("makes no request without courier-delivery:edit, or without courierV2", async () => {
    auth.value = editor(false);
    attentionItem();
    auth.value = { ...ownerAuth, features: { courierV2: false } };
    attentionItem();
    await new Promise((r) => setTimeout(r, 20));
    expect(counts).not.toHaveBeenCalled();
  });
});
