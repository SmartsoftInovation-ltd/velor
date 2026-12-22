import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import SteadfastSettings from "./SteadfastSettings";

const get = vi.fn();
const patch = vi.fn();
const post = vi.fn();
const refreshAuth = vi.fn(() => Promise.resolve());
const perms = vi.hoisted(() => ({ canEdit: true }));

vi.mock("../../hooks/useAxiosSecure", () => ({
  default: {
    get: (...a: unknown[]) => get(...a),
    patch: (...a: unknown[]) => patch(...a),
    post: (...a: unknown[]) => post(...a),
  },
}));
vi.mock("../../hooks/usePermission", () => ({ usePermission: () => perms.canEdit }));
vi.mock("../../context/AuthContext", () => ({ useAuth: () => ({ refreshAuth }) }));
vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const schema = {
  key: "steadfast",
  path: "couriers/steadfast",
  testable: true,
  fields: [
    { name: "enabled", type: "boolean", required: false, default: false },
    { name: "apiKey", type: "secret", required: true },
    { name: "secretKey", type: "secret", required: true },
  ],
};
const unset = { isSet: false, last4: "", updatedAt: null };
const view = (connected: boolean, values: Record<string, unknown>) => ({ data: { data: { schema, connected, values } } });

const setup = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SteadfastSettings />
    </QueryClientProvider>,
  );

describe("SteadfastSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    perms.canEdit = true;
    get.mockResolvedValue(view(false, { enabled: false, apiKey: unset, secretKey: unset }));
  });

  it("saves the typed keys, then shows the store as connected", async () => {
    patch.mockResolvedValue(
      view(true, { enabled: true, apiKey: { isSet: true, last4: "0001" }, secretKey: { isSet: true, last4: "0002" } }),
    );
    setup();
    expect(await screen.findByText("Not connected")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("switch", { name: /enable steadfast/i }));
    await userEvent.type(screen.getByLabelText(/^api key/i), "seller-api-key-0001");
    await userEvent.type(screen.getByLabelText(/^secret key/i), "seller-secret-0002");
    await userEvent.click(screen.getByRole("button", { name: /save changes/i }));

    expect(patch).toHaveBeenCalledWith("/courier/settings/steadfast", {
      enabled: true,
      apiKey: "seller-api-key-0001",
      secretKey: "seller-secret-0002",
    });
    expect(await screen.findByText("Connected")).toBeInTheDocument();
    expect(refreshAuth).toHaveBeenCalled();
  });

  it("tests the saved keys and shows Steadfast's reason when they fail", async () => {
    get.mockResolvedValue(view(true, { enabled: true, apiKey: { isSet: true, last4: "0001" }, secretKey: { isSet: true, last4: "0002" } }));
    post.mockResolvedValue({ data: { data: { ok: false, error: "Steadfast rejected the API key or secret key." } } });
    setup();

    await userEvent.click(await screen.findByRole("button", { name: /test connection/i }));
    expect(post).toHaveBeenCalledWith("/courier/settings/steadfast/test");
    expect(await screen.findByText("Steadfast rejected the API key or secret key.")).toBeInTheDocument();
  });

  it("shows the limiter's message when the seller tests too often", async () => {
    get.mockResolvedValue(view(true, { enabled: true, apiKey: { isSet: true, last4: "0001" }, secretKey: { isSet: true, last4: "0002" } }));
    post.mockRejectedValue({ response: { status: 429, data: { message: "Too many connection tests. Please wait 10 minutes and try again." } } });
    setup();

    await userEvent.click(await screen.findByRole("button", { name: /test connection/i }));
    expect(await screen.findByText(/wait 10 minutes/i)).toBeInTheDocument();
  });

  it("is read-only without the edit permission", async () => {
    perms.canEdit = false;
    setup();
    expect(await screen.findByRole("switch", { name: /enable steadfast/i })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /save changes/i })).not.toBeInTheDocument();
  });
});
