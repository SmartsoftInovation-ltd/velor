import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { Suspense } from "react";
import { legacyCourierRoutes } from "../../routes/legacyCourierRoutes";

const flags = vi.hoisted(() => ({ courierV2: false, pathao: true }));

vi.mock("../../context/AuthContext", () => ({
  useAuth: () => ({
    features: { courierEnabled: true, courierV2: flags.courierV2, couriers: { pathao: flags.pathao, steadfast: true } },
  }),
}));
vi.mock("../../hooks/usePermission", () => ({ usePermission: () => true }));
vi.mock("./ProtectedRoute", () => ({ default: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("../../hooks/useAxiosSecure", () => ({
  default: { get: vi.fn().mockResolvedValue({ data: { data: [] } }), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  getAccessToken: () => null,
}));
vi.mock("../../socket/socket", () => ({ initSocket: () => ({ on: vi.fn(), off: vi.fn() }) }));
vi.mock("../common/PageMeta", () => ({ default: () => null }));
vi.mock("../common/PageBreadCrumb", () => ({
  default: ({ pageTitle }: { pageTitle: string }) => <h1>{pageTitle}</h1>,
}));
// Heavy children: the legacy page's own heading is what the test asserts on
vi.mock("../courier/SteadfastSettings", () => ({ default: () => <p>settings body</p> }));
vi.mock("../courier/CourierForm", () => ({ default: () => <p>other couriers body</p> }));
vi.mock("../tables/CourierTable/CourierMerchantTable", () => ({ default: () => <p>merchant table</p> }));
vi.mock("../tables/CourierTable/CourierReturnTable", () => ({ default: () => <p>return table</p> }));
vi.mock("../form/date-picker", () => ({ default: () => null }));

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;
const v2Page = (title: string) => <h1>{title}</h1>;

const mount = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Suspense fallback={<p>loading</p>}>
        <Routes>
          {legacyCourierRoutes}
          <Route path="/courier/settings" element={v2Page("V2 Courier Settings")} />
          <Route path="/courier/returns" element={v2Page("V2 Returns")} />
          <Route path="/courier/ready" element={v2Page("V2 Ready to ship")} />
        </Routes>
        <Where />
      </Suspense>
    </MemoryRouter>,
  );

beforeEach(() => {
  flags.courierV2 = false;
  flags.pathao = true;
});

describe("old courier routes for a courierV2 store", () => {
  beforeEach(() => {
    flags.courierV2 = true;
  });

  it.each([
    ["/courier", "V2 Courier Settings", "/courier/settings"],
    ["/courier-merchant-list", "V2 Courier Settings", "/courier/settings"],
    ["/update-merchant/abc", "V2 Courier Settings", "/courier/settings"],
    ["/courier-return-list", "V2 Returns", "/courier/returns"],
  ])("%s lands on the new screen", async (from, heading, to) => {
    mount(from);
    expect(await screen.findByRole("heading", { name: heading })).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent(to);
  });

  it("keeps Create Courier Delivery for a Pathao store: Steadfast is gone from the select, the note links to Ready to ship", async () => {
    mount("/create-courier-delivery");
    const select = await screen.findByRole("combobox", { name: "Courier" });
    const options = within(select).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["Pathao"]);
    expect(screen.queryByRole("option", { name: /steadfast/i })).toBeNull();
    expect(
      screen.getByText((_, el) => el?.tagName === "P" && el.textContent === "Steadfast parcels are booked from Courier → Ready to ship."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Ready to ship/ })).toHaveAttribute("href", "/courier/ready");
    expect(screen.getByTestId("where")).toHaveTextContent("/create-courier-delivery");
  });

  it("sends a store without Pathao from Create Courier Delivery to Ready to ship", async () => {
    flags.pathao = false;
    mount("/create-courier-delivery");
    expect(await screen.findByRole("heading", { name: "V2 Ready to ship" })).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("/courier/ready");
  });
});

describe("old courier routes for a store without courierV2", () => {
  it.each([
    ["/courier", "Select Courier"],
    ["/courier-merchant-list", "Courier Merchant List"],
    ["/courier-return-list", "Courier Return List"],
    ["/update-merchant/abc", "Update Merchant"],
  ])("%s renders its legacy page", async (path, heading) => {
    mount(path);
    expect(await screen.findByRole("heading", { name: heading })).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent(path);
  });

  it("/create-courier-delivery renders the legacy page with every courier", async () => {
    mount("/create-courier-delivery");
    const select = await screen.findByRole("combobox", { name: "Courier" });
    expect(within(select).getByRole("option", { name: "SteadFast" })).toBeInTheDocument();
    expect(screen.queryByText(/booked from Courier/)).toBeNull();
  });
});
