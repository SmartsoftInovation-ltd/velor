import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import ReadyToShip from "./ReadyToShip";
import Shipments from "./Shipments";

vi.mock("../../components/courier/CourierAuthBanner", () => ({ default: () => <div>health banner</div> }));
vi.mock("../../components/tables/CourierTable/ReadyToShipTable", () => ({ default: () => <div>ready table</div> }));
vi.mock("../../components/tables/CourierTable/ShipmentsTable", () => ({ default: () => <div>shipments table</div> }));
vi.mock("../../components/common/PageMeta", () => ({ default: () => null }));
vi.mock("../../components/common/PageBreadCrumb", () => ({ default: () => null }));

describe("courier list pages", () => {
  it.each([
    ["Ready to Ship", ReadyToShip, "ready table"],
    ["Shipments", Shipments, "shipments table"],
  ])("%s renders the health banner above the table", (_n, Page, table) => {
    render(<MemoryRouter><Page /></MemoryRouter>);
    const banner = screen.getByText("health banner");
    expect(banner.compareDocumentPosition(screen.getByText(table)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
