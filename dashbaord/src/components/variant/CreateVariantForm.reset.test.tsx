import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";

// No network: the form only reaches the API on submit and in the product lookup
vi.mock("../../hooks/useAxiosSecure", () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
vi.mock("../../hooks/useRemoteLookup", () => ({
  default: () => ({ items: [], onSearchChange: () => {} }),
}));
vi.mock("react-quill-new", () => ({
  default: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea aria-label="Specifications" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

import axiosSecure from "../../hooks/useAxiosSecure";
import { scopedStorageKey } from "../../lib/session";
import CreateVariantForm from "./CreateVariantForm";

const renderForm = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <CreateVariantForm />
      </MemoryRouter>
    </QueryClientProvider>,
  );

const nameInputs = () => screen.getAllByPlaceholderText("e.g. Blue Cotton Shirt - Large") as HTMLInputElement[];
// The SEO meta title shares the placeholder; the variant name comes first in each block
const variantNames = () => nameInputs().filter((_, i) => i % 2 === 0);

describe("Create Variant Reset", () => {
  it("asks first, then returns to one empty form", () => {
    renderForm();
    fireEvent.change(variantNames()[0], { target: { value: "Red Shirt" } });
    fireEvent.click(screen.getByRole("button", { name: "Add New Variant" }));
    expect(screen.getByText("Variant #2")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^reset$/i }));
    const dialog = screen.getByText("Clear all variants?").closest("div")!.parentElement!;
    fireEvent.click(within(dialog).getByRole("button", { name: "Yes, Reset" }));

    expect(screen.queryByText("Variant #2")).not.toBeInTheDocument();
    expect(screen.getAllByText("Create New Variant")).toHaveLength(1);
    expect(variantNames()).toHaveLength(1);
    expect(variantNames()[0].value).toBe("");
  });

  it("resets straight away when nothing was entered", () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: /^reset$/i }));
    expect(screen.queryByText("Clear all variants?")).not.toBeInTheDocument();
    expect(screen.getAllByText("Create New Variant")).toHaveLength(1);
  });
});

describe("Add New Variant", () => {
  const post = vi.mocked(axiosSecure.post);
  beforeEach(() => {
    localStorage.clear();
    post.mockReset().mockResolvedValue({ data: {} });
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  const barcodes = () => screen.getAllByPlaceholderText("Scan or type…") as HTMLInputElement[];
  const colors = () => screen.getAllByPlaceholderText("e.g. Red, Blue, #FF0000") as HTMLInputElement[];
  const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
  const addVariant = () => fireEvent.click(screen.getByRole("button", { name: "Add New Variant" }));

  it("copies the last block, except its barcode and SKU, and saves nothing yet", () => {
    renderForm();
    type(variantNames()[0], "Red Shirt");
    type(colors()[0], "Red");
    type(barcodes()[0], "8801234567890");
    addVariant();
    type(colors()[1], "Blue");
    addVariant();

    expect(variantNames().map((i) => i.value)).toEqual(["Red Shirt", "Red Shirt", "Red Shirt"]);
    expect(colors().map((i) => i.value)).toEqual(["Red", "Blue", "Blue"]);
    expect(barcodes().map((i) => i.value)).toEqual(["8801234567890", "", ""]);
    expect(post).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /duplicate/i })).not.toBeInTheDocument();
  });

  it("points at a copied name that was not changed, instead of sending it", async () => {
    renderForm();
    type(variantNames()[0], "Red Shirt");
    addVariant();
    fireEvent.click(screen.getByRole("button", { name: "Create Variants" }));
    expect(await screen.findByText("Name is the same as variant #1")).toBeInTheDocument();
    expect(screen.getAllByText("Barcode is required")).toHaveLength(2);
    expect(post).not.toHaveBeenCalled();
  });

  it("starts empty after a reload and drops a draft an older version left", () => {
    const first = renderForm();
    type(variantNames()[0], "Red Shirt");
    addVariant();
    first.unmount();
    expect(Object.keys(localStorage).filter((k) => k.includes("variant_form_draft"))).toEqual([]);

    localStorage.setItem(scopedStorageKey("variant_form_draft"), JSON.stringify([{ formData: { variantName: "Old" } }]));
    renderForm();
    expect(variantNames().map((i) => i.value)).toEqual([""]);
    expect(localStorage.getItem(scopedStorageKey("variant_form_draft"))).toBeNull();
  });
});
