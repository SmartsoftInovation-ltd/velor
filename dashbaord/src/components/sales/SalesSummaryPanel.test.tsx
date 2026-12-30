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

describe("SalesSummaryPanel", () => {
  it("shows every row and leaves the scrolling to the page", () => {
    const { container } = renderPanel();
    expect(container.innerHTML).not.toMatch(/overflow-y-auto|overscroll|no-scrollbar|max-h-/);
    expect(screen.queryByTestId("sales-summary-more")).not.toBeInTheDocument();
  });

  it("lets go of a focused amount when the wheel scrolls the page", () => {
    renderPanel();
    const vat = screen.getByLabelText("vat");
    vat.focus();
    fireEvent.wheel(vat);
    expect(vat).not.toHaveFocus();
    expect(vat).toHaveValue(5);
  });
});
