import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { HelmetProvider } from "react-helmet-async";
import AssignRolePermission from "./AssignRolePermission";
import CreateUserPermission from "./CreateUserPermission";

const get = vi.fn();
vi.mock("../../hooks/useAxiosSecure", () => ({
  default: { get: (...a: unknown[]) => get(...a), post: vi.fn(), put: vi.fn() },
}));
vi.mock("../../hooks/usePermission", () => ({ usePermission: () => true }));
vi.mock("../../hooks/useIsMobile", () => ({ default: () => false }));
vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const perm = (permissionName: string, slug: string) => ({ _id: slug, permissionName, slug });
const PERMS = [
  perm("Courier Merchant", "courier-merchant"),
  perm("Courier Delivery", "courier-delivery"),
  perm("Courier Return", "courier-return"),
];

beforeEach(() => {
  get.mockReset();
  get.mockImplementation((url: string) => {
    if (url.includes("allpermissions")) return Promise.resolve({ data: { data: PERMS } });
    return Promise.resolve({ data: { data: [] } });
  });
});

const pages = [
  ["Assign Role Permission", AssignRolePermission],
  ["Create User Permission", CreateUserPermission],
] as const;

describe.each(pages)("%s courier modules", (_name, Page) => {
  const mount = () =>
    render(
      <HelmetProvider>
        <MemoryRouter><Page /></MemoryRouter>
      </HelmetProvider>,
    );

  it("calls Courier Merchant 'Courier Settings' and the group 'Courier'", async () => {
    mount();
    expect(await screen.findByRole("group", { name: "Courier Settings" })).toBeInTheDocument();
    expect(screen.queryByText("Courier Merchant")).toBeNull();
    expect(screen.getByRole("heading", { name: "Courier" })).toBeInTheDocument();
  });

  it("describes each courier action toggle with its hint", async () => {
    mount();
    await screen.findByRole("group", { name: "Courier Settings" });
    const hinted = (module: string, action: string) =>
      screen.getByRole("group", { name: module }).querySelector(`button[data-action="${action}"]`);
    expect(hinted("Courier Settings", "view")).toHaveAccessibleDescription("See courier settings, logs and the merchant list");
    expect(hinted("Courier Settings", "edit")).toHaveAccessibleDescription("Save keys, test, webhook token; edit merchants");
    const view = hinted("Courier Settings", "view") as HTMLElement;
    expect(view).toHaveAccessibleName("view");
    expect(screen.getByText("See courier settings, logs and the merchant list")).toBeVisible();
    expect(hinted("Courier Delivery", "add")).toHaveAccessibleDescription("Book parcels");
    expect(hinted("Courier Delivery", "edit")).toHaveAccessibleDescription("Retry, cancel request, refresh, change COD");
    expect(hinted("Courier Return", "add")).toHaveAccessibleDescription("Recall a parcel");
    expect(hinted("Courier Return", "view")).toHaveAccessibleDescription("See returns");
  });
});
