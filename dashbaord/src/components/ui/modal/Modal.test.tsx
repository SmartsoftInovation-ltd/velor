import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { Modal } from "./index";

vi.mock("../../../hooks/useIsMobile", () => ({ default: () => false }));

const Two = ({ a, b }: { a: boolean; b: boolean }) => (
  <>
    <Modal isOpen={a} onClose={() => {}}>A</Modal>
    <Modal isOpen={b} onClose={() => {}}>B</Modal>
  </>
);

describe("Modal", () => {
  it("keeps the page locked until the last stacked modal closes", () => {
    const { rerender } = render(<Two a b={false} />);
    expect(document.body.style.overflow).toBe("hidden");

    rerender(<Two a b />);
    rerender(<Two a={false} b />);
    expect(document.body.style.overflow).toBe("hidden");

    rerender(<Two a={false} b={false} />);
    expect(document.body.style.overflow).toBe("");
  });

  it("Escape closes only the top modal", () => {
    const closeA = vi.fn();
    const closeB = vi.fn();
    render(
      <>
        <Modal isOpen onClose={closeA}>A</Modal>
        <Modal isOpen onClose={closeB}>B</Modal>
      </>,
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(closeB).toHaveBeenCalledTimes(1);
    expect(closeA).not.toHaveBeenCalled();
  });

  it("lets a caller's max-w narrow the panel", () => {
    const { getByRole } = render(
      <Modal isOpen onClose={() => {}} className="max-w-md p-6">x</Modal>,
    );
    const panel = getByRole("dialog");
    expect(panel.className).toContain("max-w-md");
    expect(panel.className).not.toContain("max-w-[800px]");
    expect(panel.className).toContain("max-h-[90dvh]");
  });
});
