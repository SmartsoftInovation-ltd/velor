import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import StorePicker from "./StorePicker";

const get = vi.fn();
vi.mock("../../../hooks/useAxiosSecure", () => ({ default: { get: (...a: unknown[]) => get(...a) } }));

const store = (o: Record<string, unknown>) => ({ storeId: 1, name: "Store", address: "Addr", active: true, cityId: 1, zoneId: 1, isDefault: false, isDefaultReturn: false, ...o });
const ok = (stores: unknown[]) => get.mockResolvedValue({ data: { data: { stores, cachedAt: "2026-01-01T00:00:00Z" } } });
const fail = (status: number, code?: string) => get.mockImplementation(() => Promise.reject({ response: { status, data: { message: "x", code } } }));

const setup = (props: Partial<React.ComponentProps<typeof StorePicker>> = {}) => {
  const onChange = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <StorePicker value="" onChange={onChange} {...props} />
    </QueryClientProvider>,
  );
  return onChange;
};

beforeEach(() => {
  get.mockReset();
});

describe("StorePicker", () => {
  it("lists active and awaiting-approval stores", async () => {
    ok([store({ storeId: 130820, name: "Main", address: "Dhanmondi" }), store({ storeId: 2, name: "New", address: "Uttara", active: false }), store({ storeId: 3, name: null, address: null })]);
    setup();
    expect(await screen.findByRole("option", { name: "Main — Dhanmondi" })).toBeEnabled();
    const select = screen.getByLabelText("Pickup store");
    expect(screen.getByRole("option", { name: "New — Uttara (awaiting approval)" })).toBeDisabled();
    expect(screen.getByRole("option", { name: "Store 3" })).toBeInTheDocument();
    expect(select).toBeEnabled();
    expect(screen.getByText("New stores need about an hour of Pathao approval.")).toBeInTheDocument();
  });

  it("selecting calls onChange with the id string", async () => {
    ok([store({ storeId: 130820, name: "Main", address: "Dhanmondi" })]);
    const onChange = setup();
    await screen.findByRole("option", { name: "Main — Dhanmondi" });
    await userEvent.selectOptions(screen.getByLabelText("Pickup store"), "130820");
    expect(onChange).toHaveBeenCalledWith("130820");
  });

  it("is busy while loading", () => {
    get.mockImplementation(() => new Promise(() => {}));
    setup();
    expect(screen.getByLabelText("Pickup store")).toHaveAttribute("aria-busy", "true");
  });

  it("asks to save login on 422 COURIER_NOT_CONFIGURED", async () => {
    fail(422, "COURIER_NOT_CONFIGURED");
    setup();
    expect(await screen.findByText("Save your Pathao login first, then pick a store.")).toBeInTheDocument();
  });

  it("shows error with retry", async () => {
    fail(500);
    setup();
    expect(await screen.findByText("Could not load your Pathao stores.")).toBeInTheDocument();
    ok([store({ storeId: 5 })]);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByRole("option", { name: "Store — Addr" })).toBeInTheDocument());
  });

  it("Try again keeps focus while refetching, shows busy, and ignores repeat presses", async () => {
    fail(500);
    setup();
    const retry = await screen.findByRole("button", { name: "Try again" });
    get.mockReset();
    get.mockImplementation(() => new Promise(() => {}));
    await userEvent.click(retry);
    expect(retry).not.toBeDisabled();
    expect(retry).toHaveAttribute("aria-disabled", "true");
    expect(retry).toHaveFocus();
    expect(screen.getByLabelText("Pickup store")).toHaveAttribute("aria-busy", "true");
    await userEvent.click(retry);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("keeps the approval help visible next to an error", async () => {
    fail(500);
    setup();
    await screen.findByText("Could not load your Pathao stores.");
    expect(screen.getByText("New stores need about an hour of Pathao approval.")).toBeInTheDocument();
  });

  it("shows the empty state", async () => {
    ok([]);
    setup();
    expect(await screen.findByText("No stores on this Pathao account yet.")).toBeInTheDocument();
  });

  it("disabled prop disables the select", async () => {
    ok([store({})]);
    setup({ disabled: true });
    await screen.findByRole("option", { name: "Store — Addr" });
    expect(screen.getByLabelText("Pickup store")).toBeDisabled();
  });
});
