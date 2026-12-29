import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, renderHook, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Routes } from "react-router";
import { Suspense, type ReactNode } from "react";
import { courierV2Routes } from "./courierV2Routes";
import { legacyCourierRoutes } from "./legacyCourierRoutes";
import { useSidebarSections } from "../layout/sidebarNav";

// The platform's courier kill switch (backend COURIER_ENABLED, read as features.courierEnabled):
// off hides every courier menu and page, on leaves them as they were.

const auth = vi.hoisted(() => ({ courierEnabled: false, courierV2: true }));
const counts = vi.hoisted(() => vi.fn());

vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({
    isSuperAdmin: true,
    isOwner: true,
    isLoading: false,
    can: () => true,
    tenant: "shop",
    features: {
      courierEnabled: auth.courierEnabled,
      courierV2: auth.courierV2,
      couriers: { pathao: true, steadfast: true },
    },
  }),
}));
vi.mock("../components/courier/api", () => ({ courierApi: { counts: (...a: unknown[]) => counts(...a) } }));
vi.mock("../platform/PlatformAuthContext", () => ({ usePlatformAuth: () => ({ operator: null }) }));
vi.mock("../components/routes/ProtectedRoute", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("../components/common/PageMeta", () => ({ default: () => null }));
// The pages themselves: only their presence matters here
vi.mock("../pages/Courier/Shipments", () => ({ default: () => <h1>Shipments page</h1> }));
vi.mock("../pages/Courier/ReadyToShip", () => ({ default: () => <h1>Ready page</h1> }));
vi.mock("../pages/Courier/CourierSettingsPage", () => ({ default: () => <h1>Courier settings page</h1> }));
vi.mock("../pages/Courier/Courier", () => ({ default: () => <h1>Legacy courier page</h1> }));
vi.mock("../components/courier/CourierMerchantList", () => ({ default: () => <h1>Merchant list page</h1> }));
vi.mock("../components/courier/CourierReturnList.tsx", () => ({ default: () => <h1>Return list page</h1> }));

const NOT_FOUND = /can.t seem to find the page/i;

const mount = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Suspense fallback={<p>loading</p>}>
        <Routes>
          {courierV2Routes}
          {legacyCourierRoutes}
        </Routes>
      </Suspense>
    </MemoryRouter>,
  );

const sidebarNames = () => {
  const { result } = renderHook(() => useSidebarSections(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
    ),
  });
  return result.current.flatMap((s) => s.items).map((i) => i.name);
};

beforeEach(() => {
  counts.mockReset();
  counts.mockResolvedValue({ all: 0, byStatus: {}, attention: 3, attentionByReason: {} });
});

describe("courier switch off", () => {
  beforeEach(() => {
    auth.courierEnabled = false;
  });

  it("the sidebar shows neither courier group, even with courierV2 on", async () => {
    for (const v2 of [true, false]) {
      auth.courierV2 = v2;
      const names = sidebarNames();
      expect(names).not.toContain("Courier");
      expect(names).not.toContain("Courier & Merchant");
      expect(names).toContain("Web Order");
    }
  });

  it("does not poll the courier attention count", async () => {
    auth.courierV2 = true;
    sidebarNames();
    await new Promise((r) => setTimeout(r, 20));
    expect(counts).not.toHaveBeenCalled();
  });

  it.each(["/courier/shipments", "/courier/ready", "/courier/settings"])("%s renders the 404 screen (courierV2 store)", async (path) => {
    auth.courierV2 = true;
    mount(path);
    expect(await screen.findByText(NOT_FOUND)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /page$/ })).toBeNull();
  });

  it.each(["/courier", "/courier-merchant-list", "/courier-return-list"])("%s renders the 404 screen (legacy store)", async (path) => {
    auth.courierV2 = false;
    mount(path);
    expect(await screen.findByText(NOT_FOUND)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /page$/ })).toBeNull();
  });
});

describe("courier switch on", () => {
  beforeEach(() => {
    auth.courierEnabled = true;
  });

  it("the sidebar keeps Courier & Merchant for a legacy store and the Courier group for courierV2", () => {
    auth.courierV2 = false;
    expect(sidebarNames()).toContain("Courier & Merchant");
    auth.courierV2 = true;
    const names = sidebarNames();
    expect(names).toContain("Courier");
    expect(names).not.toContain("Courier & Merchant");
  });

  it("polls the attention count for a courierV2 store", async () => {
    auth.courierV2 = true;
    sidebarNames();
    await vi.waitFor(() => expect(counts).toHaveBeenCalled());
  });

  it("/courier/shipments renders its page for a courierV2 store", async () => {
    auth.courierV2 = true;
    mount("/courier/shipments");
    expect(await screen.findByRole("heading", { name: "Shipments page" })).toBeInTheDocument();
    expect(screen.queryByText(NOT_FOUND)).toBeNull();
  });

  it("/courier renders the legacy page for a store without courierV2", async () => {
    auth.courierV2 = false;
    mount("/courier");
    expect(await screen.findByRole("heading", { name: "Legacy courier page" })).toBeInTheDocument();
  });
});
