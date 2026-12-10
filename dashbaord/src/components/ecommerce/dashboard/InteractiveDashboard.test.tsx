import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import InteractiveDashboard from "./InteractiveDashboard";

const post = vi.fn(() => Promise.resolve({ data: { data: { rows: [] } } }));

vi.mock("../../../hooks/useAxiosSecure", () => ({
  default: { post: () => post(), get: () => Promise.resolve({ data: { data: {} } }) },
}));
// Owner by default; a test can swap in a staff user's grants
type Can = (module: string, action: string) => boolean;
const auth = vi.hoisted(() => ({ isSuperAdmin: true as boolean, canSeeSaleProfit: true as boolean, can: (() => true) as Can }));
vi.mock("../../../context/AuthContext", () => ({
  useAuth: () => ({
    can: auth.can,
    isSuperAdmin: auth.isSuperAdmin,
    canSeeSaleProfit: auth.canSeeSaleProfit,
    isLoading: false,
    user: { name: "Test" },
  }),
}));
vi.mock("./WelcomeBar", () => ({ default: () => null }));
vi.mock("./RevenueTrendChart", () => ({ default: () => null }));
vi.mock("./SalesTypeDonut", () => ({ default: () => null }));
vi.mock("./TopProductsChart", () => ({ default: () => null }));

const setup = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <InteractiveDashboard />
      </MemoryRouter>
    </QueryClientProvider>,
  );

const inOrder = (titles: (string | RegExp)[]) => {
  const nodes = titles.map((title) => screen.getAllByText(title)[0]);
  nodes.slice(1).forEach((node, i) => {
    const earlier = nodes[i].compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING;
    expect(earlier, `${titles[i]} should come before ${titles[i + 1]}`).toBeTruthy();
  });
};

describe("InteractiveDashboard layout", () => {
  it("arranges the summary boxes row by row", async () => {
    setup();
    await screen.findByText("Sales Progress");
    await screen.findByText("Employee");
    inOrder([
      "Total Invoices", "Total Sale", "Total Transaction",
      "Employee", "Supplier", "Supplier Payment", "Customer", "Customer Due Payment",
      "Purchase Items", "Sold Items", "Stock Cost Value", "Total Products",
    ]);
  });

  it("arranges the lower part in pairs", async () => {
    setup();
    await screen.findByText("Sales Progress");
    inOrder([
      "Sales Progress",
      "Recent Sales", "Sales by Type",
      "Top Selling Products", "Push Selling Products",
      /^Inflow Transactions/, /^Outflow Transactions/,
      "Day Summary",
      "Low Stock Alert", "Payment Status",
    ]);
  });
});

// The Total Sale box's Profit figure needs the "Allow to Total Sale Profit" option
describe("InteractiveDashboard Total Sale profit", () => {
  afterEach(() => {
    auth.isSuperAdmin = true;
    auth.canSeeSaleProfit = true;
    auth.can = () => true;
  });

  it("shows Profit to a user holding the option", async () => {
    auth.isSuperAdmin = false;
    auth.canSeeSaleProfit = true;
    auth.can = (module) => ["dashboard", "dashboard-total-sale"].includes(module);
    setup();
    await screen.findByText("Total Sale");
    expect(screen.getAllByText("Profit").length).toBeGreaterThan(0);
  });

  it("hides Profit from a user without the option", async () => {
    auth.isSuperAdmin = false;
    auth.canSeeSaleProfit = false;
    auth.can = (module) => ["dashboard", "dashboard-total-sale"].includes(module);
    setup();
    await screen.findByText("Total Sale");
    expect(screen.getByText("Receive")).toBeInTheDocument();
    expect(screen.queryByText("Profit")).not.toBeInTheDocument();
  });
});
