import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SalesSummaryPanel, SummaryRow } from "./SalesSummaryPanel";

const renderPanel = () =>
  render(
    <SalesSummaryPanel>
      <SummaryRow label="VAT %">
        <input type="number" aria-label="vat" defaultValue={5} />
      </SummaryRow>
    </SalesSummaryPanel>,
  );

const setHeights = (el: HTMLElement, scrollHeight: number, clientHeight: number) => {
  Object.defineProperty(el, "scrollHeight", { configurable: true, value: scrollHeight });
  Object.defineProperty(el, "clientHeight", { configurable: true, value: clientHeight });
};

describe("SalesSummaryPanel", () => {
  it("scrolls with its scrollbar hidden", () => {
    renderPanel();
    const box = screen.getByTestId("sales-summary-scroll");
    expect(box).toHaveClass("no-scrollbar", "lg:overflow-y-auto");
  });

  it("shows the fade only while there is more below", () => {
    renderPanel();
    const box = screen.getByTestId("sales-summary-scroll");
    expect(screen.queryByTestId("sales-summary-more")).not.toBeInTheDocument();

    setHeights(box, 900, 600);
    fireEvent(window, new Event("resize"));
    expect(screen.getByTestId("sales-summary-more")).toBeInTheDocument();

    box.scrollTop = 300;
    fireEvent.scroll(box);
    expect(screen.queryByTestId("sales-summary-more")).not.toBeInTheDocument();
  });

  it("lets go of a focused amount when the wheel scrolls the panel", () => {
    renderPanel();
    const vat = screen.getByLabelText("vat");
    vat.focus();
    fireEvent.wheel(vat);
    expect(vat).not.toHaveFocus();
    expect(vat).toHaveValue(5);
  });
});
