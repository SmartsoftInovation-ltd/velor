import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import CourierHelp from "./CourierHelp";

const LINES = [
  "Connect your Steadfast account with your API key and secret key, then press Test.",
  "Book parcels from Courier → Ready to ship, one order or many at once.",
  "Statuses update by themselves every 30–60 minutes, and within minutes once the webhook is set up.",
  "A returned parcel goes back into stock only when you confirm what came back.",
  "Payouts and COD are read from Steadfast every night.",
];

describe("CourierHelp", () => {
  it("is collapsed by default", () => {
    const { container } = render(<CourierHelp />);
    expect(screen.getByText("How Steadfast shipping works")).toBeInTheDocument();
    expect(container.querySelector("details")).not.toHaveAttribute("open");
  });

  it("is reached by Tab and opens and lists the five sentences in order", async () => {
    const user = userEvent.setup();
    const { container } = render(<CourierHelp />);
    await user.tab();
    expect(screen.getByText("How Steadfast shipping works").closest("summary")).toHaveFocus();
    // Browsers turn Enter / Space on a focused <summary> into a click; jsdom does not,
    // so the activation itself is sent as that click.
    await user.click(document.activeElement as HTMLElement);
    expect(container.querySelector("details")).toHaveAttribute("open");
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(LINES);
  });
});
