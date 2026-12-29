import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import LocationPicker from "./LocationPicker";
import type { PathaoDestination } from "../types";

const get = vi.fn();
vi.mock("../../../hooks/useAxiosSecure", () => ({ default: { get: (...a: unknown[]) => get(...a) } }));

const LISTS: Record<string, unknown[]> = {
  "/courier-locations/pathao/cities": [{ id: 1, name: "Dhaka" }, { id: 2, name: "Chattogram" }],
  "/courier-locations/pathao/cities/1/zones": [{ id: 52, name: "Banani" }, { id: 53, name: "Gulshan" }],
  "/courier-locations/pathao/cities/2/zones": [{ id: 70, name: "Agrabad" }],
  "/courier-locations/pathao/zones/52/areas": [
    { id: 900, name: "Road 11", homeDelivery: true, pickup: true },
    { id: 901, name: "Kemal Ataturk", homeDelivery: false, pickup: true },
  ],
  "/courier-locations/pathao/zones/53/areas": [],
};
const serveAll = () => get.mockImplementation((url: string) =>
  url in LISTS ? Promise.resolve({ data: { data: { items: LISTS[url] } } }) : Promise.reject({ response: { status: 404, data: {} } }));

const dest = (o: Partial<PathaoDestination>): PathaoDestination => ({
  cityId: 1, zoneId: null, areaId: null, cityName: "Dhaka", zoneName: null, areaName: null, source: "staff", ...o,
});

// Holds the value like a form would, so a choice feeds back into the picker
const Harness = ({ initial, onChange, suggestedCityName }: {
  initial: PathaoDestination | null; onChange: (v: PathaoDestination | null) => void; suggestedCityName?: string | null;
}) => {
  const [value, setValue] = useState(initial);
  return (
    <LocationPicker
      provider="pathao"
      value={value}
      suggestedCityName={suggestedCityName}
      onChange={(v) => { onChange(v); setValue(v); }}
    />
  );
};

const setup = (initial: PathaoDestination | null = null, suggestedCityName?: string | null) => {
  const onChange = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Harness initial={initial} onChange={onChange} suggestedCityName={suggestedCityName} />
    </QueryClientProvider>,
  );
  return onChange;
};

beforeEach(() => { get.mockReset(); });

describe("LocationPicker", () => {
  it("has labelled City, Zone and Area (optional) selects", async () => {
    serveAll();
    setup();
    await screen.findByRole("option", { name: "Dhaka" });
    expect(screen.getByLabelText("City").tagName).toBe("SELECT");
    expect(screen.getByLabelText("Zone")).toBeDisabled();
    expect(screen.getByLabelText("Area (optional)")).toBeDisabled();
  });

  it("choosing a city loads its zones and emits the city with source staff", async () => {
    serveAll();
    const onChange = setup();
    await screen.findByRole("option", { name: "Dhaka" });
    await userEvent.selectOptions(screen.getByLabelText("City"), "1");
    expect(onChange).toHaveBeenLastCalledWith({
      cityId: 1, zoneId: null, areaId: null, cityName: "Dhaka", zoneName: null, areaName: null, source: "staff",
    });
    expect(await screen.findByRole("option", { name: "Banani" })).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith("/courier-locations/pathao/cities/1/zones");
    expect(screen.getByLabelText("Zone")).toBeEnabled();
  });

  it("choosing a zone emits it and loads the areas; a city change clears zone and area", async () => {
    serveAll();
    const onChange = setup(dest({}));
    await screen.findByRole("option", { name: "Banani" });
    await userEvent.selectOptions(screen.getByLabelText("Zone"), "52");
    expect(onChange).toHaveBeenLastCalledWith(dest({ zoneId: 52, zoneName: "Banani" }));
    await screen.findByRole("option", { name: "Road 11" });
    await userEvent.selectOptions(screen.getByLabelText("Area (optional)"), "900");
    expect(onChange).toHaveBeenLastCalledWith(dest({ zoneId: 52, zoneName: "Banani", areaId: 900, areaName: "Road 11" }));

    await userEvent.selectOptions(screen.getByLabelText("City"), "2");
    expect(onChange).toHaveBeenLastCalledWith(dest({ cityId: 2, cityName: "Chattogram" }));
    expect(screen.getByLabelText("Zone")).toHaveValue("");
    expect(screen.getByLabelText("Area (optional)")).toHaveValue("");
  });

  it("a zone change clears the area", async () => {
    serveAll();
    const onChange = setup(dest({ zoneId: 52, zoneName: "Banani", areaId: 900, areaName: "Road 11" }));
    await screen.findByRole("option", { name: "Road 11" });
    await screen.findByRole("option", { name: "Gulshan" });
    await userEvent.selectOptions(screen.getByLabelText("Zone"), "53");
    expect(onChange).toHaveBeenLastCalledWith(dest({ zoneId: 53, zoneName: "Gulshan" }));
  });

  it("an area without home delivery is disabled and says so", async () => {
    serveAll();
    setup(dest({ zoneId: 52, zoneName: "Banani" }));
    expect(await screen.findByRole("option", { name: "Kemal Ataturk (no home delivery)" })).toBeDisabled();
    expect(screen.getByRole("option", { name: "Road 11" })).toBeEnabled();
  });

  it("shows where a prefilled value came from until staff change it", async () => {
    serveAll();
    setup(dest({ source: "auto" }), "dhaka city");
    expect(screen.getByText("Matched from “dhaka city”")).toBeInTheDocument();
    await screen.findByRole("option", { name: "Banani" });
    await userEvent.selectOptions(screen.getByLabelText("Zone"), "52");
    expect(screen.queryByText("Matched from “dhaka city”")).not.toBeInTheDocument();
  });

  it("names the customer's last parcel for a history value", () => {
    serveAll();
    setup(dest({ zoneId: 52, zoneName: "Banani", source: "history" }));
    expect(screen.getByText("From this customer's last parcel")).toBeInTheDocument();
  });

  it("is busy while the cities load", () => {
    get.mockImplementation(() => new Promise(() => {}));
    setup();
    expect(screen.getByLabelText("City")).toHaveAttribute("aria-busy", "true");
  });

  it("shows the load error and Try again refetches", async () => {
    get.mockRejectedValue({ response: { status: 502, data: { message: "down" } } });
    setup();
    expect(await screen.findByText("Could not load Pathao locations.")).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(1);
    serveAll();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("option", { name: "Dhaka" })).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.queryByText("Could not load Pathao locations.")).not.toBeInTheDocument());
  });

  it("clearing the city emits null", async () => {
    serveAll();
    const onChange = setup(dest({}));
    await screen.findByRole("option", { name: "Dhaka" });
    await userEvent.selectOptions(screen.getByLabelText("City"), "");
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
});
