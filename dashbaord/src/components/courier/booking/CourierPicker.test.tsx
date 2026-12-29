import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import CourierPicker from "./CourierPicker";
import { LAST_PROVIDER_KEY, useCouriers } from "../hooks/useCouriers";
import type { ConnectedCourier, CourierCapabilities } from "../types";

const get = vi.fn();
vi.mock("../../../hooks/useAxiosSecure", () => ({ default: { get: (...a: unknown[]) => get(...a) } }));

const caps = (o: Partial<CourierCapabilities> = {}) => ({ locations: false, stores: false, ...o }) as CourierCapabilities;
const steadfast: ConnectedCourier = { provider: "steadfast", label: "Steadfast", capabilities: caps(), environment: null, isDefault: true, defaults: null };
const pathao: ConnectedCourier = {
  provider: "pathao", label: "Pathao", capabilities: caps({ locations: true, stores: true }), environment: "sandbox", isDefault: false,
  defaults: { storeId: "130820", weightKg: 0.5, itemType: "parcel", deliverySpeed: "normal" },
};

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
);
const serve = (items: ConnectedCourier[]) => get.mockResolvedValue({ data: { data: { items } } });

beforeEach(() => { get.mockReset(); localStorage.clear(); });
afterEach(() => localStorage.clear());

describe("CourierPicker", () => {
  it("shows one radio per courier with the chosen one checked", () => {
    render(<CourierPicker value="steadfast" onChange={vi.fn()} couriers={[steadfast, pathao]} />);
    const group = screen.getByRole("group", { name: "Courier" });
    expect(group.tagName).toBe("FIELDSET");
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(screen.getByRole("radio", { name: /Steadfast/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Pathao/ })).not.toBeChecked();
  });

  it("choosing Pathao calls onChange and remembers it", async () => {
    const onChange = vi.fn();
    render(<CourierPicker value="steadfast" onChange={onChange} couriers={[steadfast, pathao]} />);
    await userEvent.click(screen.getByRole("radio", { name: /Pathao/ }));
    expect(onChange).toHaveBeenCalledWith("pathao");
    expect(localStorage.getItem(LAST_PROVIDER_KEY)).toBe("pathao");
  });

  it("renders nothing with one courier", () => {
    const { container } = render(<CourierPicker value="steadfast" onChange={vi.fn()} couriers={[steadfast]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("marks a sandbox courier with a SANDBOX badge", () => {
    render(<CourierPicker value="steadfast" onChange={vi.fn()} couriers={[steadfast, pathao]} />);
    expect(screen.getByText("SANDBOX")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Pathao.*SANDBOX/ })).toBeInTheDocument();
  });

  it("disables every radio when disabled", () => {
    render(<CourierPicker value="steadfast" onChange={vi.fn()} couriers={[steadfast, pathao]} disabled />);
    for (const r of screen.getAllByRole("radio")) expect(r).toBeDisabled();
  });
});

describe("useCouriers", () => {
  it("reads the couriers and picks the server default", async () => {
    serve([steadfast, pathao]);
    const { result } = renderHook(() => useCouriers(), { wrapper });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(get).toHaveBeenCalledWith("/shipments/couriers");
    expect(result.current.couriers).toEqual([steadfast, pathao]);
    expect(result.current.defaultProvider).toBe("steadfast");
    expect(result.current.error).toBeNull();
  });

  it("prefers the remembered courier while it is connected", async () => {
    localStorage.setItem(LAST_PROVIDER_KEY, "pathao");
    serve([steadfast, pathao]);
    const { result } = renderHook(() => useCouriers(), { wrapper });
    await waitFor(() => expect(result.current.defaultProvider).toBe("pathao"));
  });

  it("falls back to the default when the remembered courier is no longer connected", async () => {
    localStorage.setItem(LAST_PROVIDER_KEY, "pathao");
    serve([steadfast]);
    const { result } = renderHook(() => useCouriers(), { wrapper });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.defaultProvider).toBe("steadfast");
  });

  it("has no default before the list arrives", () => {
    get.mockImplementation(() => new Promise(() => {}));
    const { result } = renderHook(() => useCouriers(), { wrapper });
    expect(result.current.isLoading).toBe(true);
    expect(result.current.couriers).toEqual([]);
    expect(result.current.defaultProvider).toBeNull();
  });
});
