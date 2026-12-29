import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import CourierReturnList from "./CourierReturnList";

const flags = vi.hoisted(() => ({ courierV2: false }));
vi.mock("../../hooks/usePermission", () => ({ usePermission: () => true }));
vi.mock("../routes/FeatureGate", () => ({ useFeature: (name: string) => name === "courierV2" && flags.courierV2 }));
vi.mock("../tables/CourierTable/CourierReturnTable", () => ({ default: () => <p>returns table</p> }));
vi.mock("../../components/common/PageMeta", () => ({ default: () => null }));

const show = () => render(<MemoryRouter><CourierReturnList /></MemoryRouter>);

describe("CourierReturnList (legacy)", () => {
  it("offers Create Courier Return to a store without courierV2", () => {
    flags.courierV2 = false;
    show();
    expect(screen.getByRole("button", { name: "Create Courier Return" })).toBeInTheDocument();
  });

  it("final I3: hides it from a courierV2 store, which receives returns from Returns", () => {
    flags.courierV2 = true;
    show();
    expect(screen.getByText("returns table")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create Courier Return" })).toBeNull();
  });
});
