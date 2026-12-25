import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { Suspense } from "react";
import { courierRedirectRoutes } from "./courierRedirectRoutes";

const flags = vi.hoisted(() => ({ courierV2: false, pathao: true }));

vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ features: { courierV2: flags.courierV2, couriers: { pathao: flags.pathao, steadfast: true } } }),
}));
vi.mock("../components/routes/ProtectedRoute", () => ({ default: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("../pages/Courier/CreateCourierDelivery", () => ({ default: () => <h1>Pathao delivery</h1> }));

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;
const v2Page = (title: string) => <h1>{title}</h1>;

const mount = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Suspense fallback={<p>loading</p>}>
        <Routes>
          {courierRedirectRoutes}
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

describe.each([true, false])("old courier bookmarks (courierV2 %s)", (courierV2) => {
  beforeEach(() => {
    flags.courierV2 = courierV2;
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

  it("/create-courier-delivery shows the Pathao page when Pathao is on", async () => {
    mount("/create-courier-delivery");
    expect(await screen.findByRole("heading", { name: "Pathao delivery" })).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("/create-courier-delivery");
  });

  it("/create-courier-delivery goes to Ready to ship when Pathao is off", async () => {
    flags.pathao = false;
    mount("/create-courier-delivery");
    expect(await screen.findByRole("heading", { name: "V2 Ready to ship" })).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("/courier/ready");
  });
});
