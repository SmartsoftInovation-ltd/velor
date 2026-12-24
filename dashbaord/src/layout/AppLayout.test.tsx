import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import AppLayout from "./AppLayout";

const state = vi.hoisted(() => ({ features: null as { courierV2?: boolean } | null, on: vi.fn(), off: vi.fn() }));

vi.mock("../context/AuthContext", () => ({ useAuth: () => ({ features: state.features }) }));
vi.mock("../socket/socket", () => ({ initSocket: () => ({ on: state.on, off: state.off }) }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn(), setQueryData: vi.fn() }) }));
vi.mock("react-router", async (orig) => ({ ...(await orig<typeof import("react-router")>()), Outlet: () => <p>page</p> }));
vi.mock("./AppHeader", () => ({ default: () => null }));
vi.mock("./Backdrop", () => ({ default: () => null }));
vi.mock("./AppSidebar", () => ({ default: () => null }));
vi.mock("../components/common/IntegrationNotice", () => ({ default: () => null }));

describe("AppLayout courier bridge", () => {
  beforeEach(() => {
    state.on.mockClear();
    state.off.mockClear();
  });

  it("mounts the courier socket bridge once for courierV2 stores", () => {
    state.features = { courierV2: true };
    render(<MemoryRouter><AppLayout /></MemoryRouter>);
    expect(screen.getByText("page")).toBeInTheDocument();
    // one bridge = one handler per courier event
    expect(state.on.mock.calls.map((c) => c[0]).sort()).toEqual(["courier:batch-progress", "courier:integration-status", "courier:shipment-updated"]);
  });

  it("registers no courier handlers when courierV2 is off", () => {
    state.features = {};
    render(<MemoryRouter><AppLayout /></MemoryRouter>);
    expect(state.on).not.toHaveBeenCalled();
  });
});
