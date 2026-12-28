import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import GoLiveChecklist from "./GoLiveChecklist";

const none = { callbackSeen: false, secretSaved: false, returnEventsTicked: false, testPressed: false };
const setup = (o: Record<string, unknown> = {}, state = none) => {
  const onToggle = vi.fn().mockResolvedValue(undefined);
  render(<GoLiveChecklist state={state} canEdit onToggle={onToggle} {...o} />);
  return onToggle;
};

describe("GoLiveChecklist", () => {
  it("ticking item 3 calls onToggle", async () => {
    const onToggle = setup();
    await userEvent.setup().click(screen.getByRole("checkbox", { name: "3 return events ticked in Pathao" }));
    expect(onToggle).toHaveBeenCalledWith("goLiveReturnEvents", true);
    expect(screen.getByRole("checkbox", { name: "3 return events ticked in Pathao" })).toBeChecked();
  });

  it("ticking item 4 calls onToggle with the test field", async () => {
    const onToggle = setup({}, { ...none, testPressed: true });
    await userEvent.setup().click(screen.getByRole("checkbox", { name: "TEST pressed for every event" }));
    expect(onToggle).toHaveBeenCalledWith("goLiveTestPressed", false);
  });

  it("reverts the tick and says so when onToggle rejects", async () => {
    const onToggle = vi.fn().mockRejectedValue(new Error("x"));
    render(<GoLiveChecklist state={none} canEdit onToggle={onToggle} />);
    const box = screen.getByRole("checkbox", { name: "3 return events ticked in Pathao" });
    await userEvent.setup().click(box);
    await waitFor(() => expect(box).not.toBeChecked());
    expect(screen.getByRole("alert")).toHaveTextContent("Could not save");
    expect(box).toHaveFocus();
  });

  it("keeps the checkbox focusable while saving and ignores a second click", async () => {
    let done!: () => void;
    const onToggle = vi.fn(() => new Promise<void>((r) => { done = r; }));
    render(<GoLiveChecklist state={none} canEdit onToggle={onToggle} />);
    const box = screen.getByRole("checkbox", { name: "3 return events ticked in Pathao" });
    const user = userEvent.setup();
    await user.click(box);
    expect(box).not.toBeDisabled();
    expect(box).toHaveAttribute("aria-disabled", "true");
    await user.click(box);
    expect(onToggle).toHaveBeenCalledTimes(1);
    done();
    await waitFor(() => expect(box).not.toHaveAttribute("aria-disabled", "true"));
  });

  it("canEdit false disables the ticks", () => {
    setup({ canEdit: false });
    expect(screen.getByRole("checkbox", { name: "3 return events ticked in Pathao" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "TEST pressed for every event" })).toBeDisabled();
  });

  it("read-only items state their status as text", () => {
    setup({}, { ...none, callbackSeen: true });
    expect(screen.getByText("Callback URL set").closest("li")).toHaveTextContent("Done");
    expect(screen.getByText("Secret saved").closest("li")).toHaveTextContent("Not yet");
  });

  it("summary counts done items", () => {
    setup({}, { ...none, callbackSeen: true, secretSaved: true });
    expect(screen.getByText("2 of 4 done")).toBeInTheDocument();
  });
});
