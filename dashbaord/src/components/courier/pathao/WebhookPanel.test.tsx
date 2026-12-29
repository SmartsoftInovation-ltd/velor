import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import WebhookPanel from "./WebhookPanel";

const URL_ = "https://api.example.test/courier/webhook/pathao/abc";
const base = { url: URL_, lastWebhookAt: null, secretsSet: { secret: true, integration: false } };

describe("Pathao WebhookPanel", () => {
  it("copies the callback URL and announces it", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    render(<WebhookPanel {...base} />);
    expect(screen.getByLabelText("Callback URL")).toHaveValue(URL_);
    await user.click(screen.getByRole("button", { name: "Copy callback URL" }));
    expect(writeText).toHaveBeenCalledWith(URL_);
    expect(await screen.findByRole("status")).toHaveTextContent("Copied");
  });

  it("says None yet without a webhook and shows the time with one", () => {
    const { rerender } = render(<WebhookPanel {...base} />);
    expect(screen.getByText("None yet")).toBeInTheDocument();
    rerender(<WebhookPanel {...base} lastWebhookAt="2026-03-04T10:00:00Z" />);
    expect(screen.queryByText("None yet")).toBeNull();
    expect(document.querySelector("time")).toHaveAttribute("datetime", "2026-03-04T10:00:00Z");
  });

  it("states both secrets as text", () => {
    render(<WebhookPanel {...base} />);
    expect(screen.getByText("Secret set")).toBeInTheDocument();
    expect(screen.getByText("Integration secret not set")).toBeInTheDocument();
  });

  it("handles a missing URL", () => {
    render(<WebhookPanel {...base} url={null} />);
    expect(screen.queryByRole("button", { name: "Copy callback URL" })).toBeNull();
  });

  it("uses no label pointing at a non-control when the URL is missing", () => {
    const { container } = render(<WebhookPanel {...base} url={null} />);
    expect(container.querySelector("label")).toBeNull();
    expect(screen.getByText("Callback URL")).toBeInTheDocument();
  });
});
