import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

// jsdom has no IndexedDB: an in-memory stand-in for the picked images
const savedFiles = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("./variantDraftFiles", () => ({
  loadDraftFiles: async () => savedFiles.current,
  saveDraftFiles: async (files: unknown) => {
    savedFiles.current = files;
  },
  clearDraftFiles: async () => {
    savedFiles.current = null;
  },
}));

import axiosSecure from "../../hooks/useAxiosSecure";
import { scopedStorageKey } from "../../lib/session";
import CreateVariantForm from "./CreateVariantForm";
import { emptyVariantForm } from "./variantFormState";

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

beforeEach(() => {
  localStorage.clear();
  savedFiles.current = null;
});

describe("Create Variant Reset", () => {
  it("asks first, then clears only the main variant", () => {
    renderForm();
    fireEvent.change(variantNames()[0], { target: { value: "Red Shirt" } });
    fireEvent.click(screen.getByRole("button", { name: "Add New Variant" }));
    expect(screen.getByText("Variant #1")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^reset$/i }));
    const dialog = screen.getByText("Clear the main variant?").closest("div")!.parentElement!;
    fireEvent.click(within(dialog).getByRole("button", { name: "Yes, Reset" }));

    expect(screen.getByText("Variant #1")).toBeInTheDocument();
    expect(variantNames().map((i) => i.value)).toEqual(["", "Red Shirt"]);
  });

  it("resets straight away when nothing was entered", () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: /^reset$/i }));
    expect(screen.queryByText("Clear the main variant?")).not.toBeInTheDocument();
    expect(screen.getAllByText("Create New Variant")).toHaveLength(1);
  });
});

describe("Add New Variant", () => {
  const post = vi.mocked(axiosSecure.post);
  beforeEach(() => {
    post.mockReset().mockResolvedValue({ data: {} });
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  const barcodes = () => screen.getAllByPlaceholderText("Scan or type…") as HTMLInputElement[];
  const colors = () => screen.getAllByPlaceholderText("e.g. Red, Blue, #FF0000") as HTMLInputElement[];
  const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
  const addVariant = () => fireEvent.click(screen.getByRole("button", { name: "Add New Variant" }));

  const skus = () => screen.getAllByPlaceholderText("e.g. AZU-SKU-01") as HTMLInputElement[];

  it("copies the main box every time, barcode and SKU included, and saves nothing yet", () => {
    renderForm();
    type(variantNames()[0], "Red Shirt");
    type(colors()[0], "Red");
    type(barcodes()[0], "8801234567890");
    addVariant();
    type(colors()[1], "Blue");
    type(barcodes()[1], "8809999999999");
    addVariant();

    expect(variantNames().map((i) => i.value)).toEqual(["Red Shirt", "Red Shirt", "Red Shirt"]);
    expect(colors().map((i) => i.value)).toEqual(["Red", "Blue", "Red"]);
    expect(barcodes().map((i) => i.value)).toEqual(["8801234567890", "8809999999999", "8801234567890"]);
    expect(skus().map((i) => i.value)).toEqual(["567890", "999999", "567890"]);
    expect(post).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /duplicate/i })).not.toBeInTheDocument();
  });

  it("selects the copied barcode, so a scan replaces it instead of adding to it", async () => {
    renderForm();
    type(barcodes()[0], "8801234567890");
    addVariant();
    await waitFor(() => expect(barcodes()[1]).toHaveFocus());
    expect([barcodes()[1].selectionStart, barcodes()[1].selectionEnd]).toEqual([0, 13]);
  });

  it("puts the delete button on added boxes only, never on the main one", () => {
    renderForm();
    addVariant();
    addVariant();
    expect(screen.getAllByRole("button", { name: /^Remove variant/ }).map((b) => b.getAttribute("aria-label")))
      .toEqual(["Remove variant 1", "Remove variant 2"]);
    type(colors()[0], "Main");
    fireEvent.click(screen.getByRole("button", { name: "Remove variant 1" }));
    expect(colors().map((i) => i.value)).toEqual(["Main", ""]);
  });

  it("keeps a picked image's preview alive while a box still shows it", async () => {
    const create = vi.fn(() => "blob:thumb");
    const revoke = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
    const { container, unmount } = renderForm();
    fireEvent.click(screen.getByRole("button", { name: /variant images/i }));
    const input = container.querySelector('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [new File(["x"], "t.png", { type: "image/png" })] } });
    await waitFor(() => expect(container.querySelector('img[src="blob:thumb"]')).not.toBeNull());
    addVariant();
    type(colors()[0], "Red");
    expect(container.querySelectorAll('img[src="blob:thumb"]')).toHaveLength(2);
    expect(revoke).not.toHaveBeenCalled();
    unmount();
    expect(revoke).toHaveBeenCalledWith("blob:thumb");
    vi.unstubAllGlobals();
  });

  it("opens one box per click below the single button row and shows the count", () => {
    renderForm();
    expect(screen.queryByText(/Total Variants/)).not.toBeInTheDocument();
    addVariant();
    addVariant();
    expect(screen.getByText("Total Variants: 2")).toBeInTheDocument();
    // getByRole throws if a second pair of buttons ever appears
    const add = screen.getByRole("button", { name: "Add New Variant" });
    screen.getByRole("button", { name: /^reset$/i });
    const follows = (a: HTMLElement, b: HTMLElement) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(screen.getByText("Create New Variant"), add)).toBe(true);
    expect(follows(add, screen.getByText("Variant #1"))).toBe(true);
    expect(follows(screen.getByText("Variant #1"), screen.getByText("Variant #2"))).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Remove variant 2" }));
    expect(screen.getByText("Total Variants: 1")).toBeInTheDocument();
  });

  it("points at a copied name that was not changed, instead of sending it", async () => {
    renderForm();
    type(variantNames()[0], "Red Shirt");
    addVariant();
    fireEvent.click(screen.getByRole("button", { name: "Create Variants" }));
    expect(await screen.findByText("Name is the same as the main variant")).toBeInTheDocument();
    expect(screen.getAllByText("Barcode is required")).toHaveLength(2);
    expect(post).not.toHaveBeenCalled();
  });
});

describe("Create Variant after a reload", () => {
  const DRAFT = () => scopedStorageKey("variant_form_draft");
  const barcodes = () => screen.getAllByPlaceholderText("Scan or type…") as HTMLInputElement[];
  const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
  const settle = () => act(async () => {});

  it("brings back every box with what was typed", async () => {
    const first = renderForm();
    type(variantNames()[0], "Red Shirt");
    type(barcodes()[0], "8801234567890");
    fireEvent.click(screen.getByRole("button", { name: "Add New Variant" }));
    type(barcodes()[1], "8809999999999");
    await settle();
    first.unmount();

    renderForm();
    await settle();
    expect(variantNames().map((i) => i.value)).toEqual(["Red Shirt", "Red Shirt"]);
    expect(barcodes().map((i) => i.value)).toEqual(["8801234567890", "8809999999999"]);
    expect(screen.getByText("Total Variants: 1")).toBeInTheDocument();
  });

  it("brings back a picked image, even when nothing was typed", async () => {
    let n = 0;
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => `blob:${++n}`, revokeObjectURL: vi.fn() }));
    const first = renderForm();
    await settle();
    const input = first.container.querySelector('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [new File(["x"], "t.png", { type: "image/png" })] } });
    await waitFor(() => expect(first.container.querySelector('img[src^="blob:"]')).not.toBeNull());
    await settle();
    first.unmount();

    const second = renderForm();
    await waitFor(() => expect(second.container.querySelector('img[src^="blob:"]')).not.toBeNull());
    vi.unstubAllGlobals();
  });

  it("does not bring images back once sign-out has cleared the text", async () => {
    savedFiles.current = [{ image: [], thumbnail: new File(["x"], "t.png"), ogImage: null }];
    const { container } = renderForm();
    await settle();
    expect(container.querySelector('img[src^="blob:"]')).toBeNull();
    expect(savedFiles.current).toBeNull();
  });

  it("keeps nothing once the variants are created", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.mocked(axiosSecure.post).mockReset().mockResolvedValue({ data: {} });
    const box = emptyVariantForm();
    Object.assign(box.formData, {
      product: "p1", variantName: "Red Shirt", color: "Red", barCode: "8801234567890", sku: "567890",
      purchasePrice: 600, retailPrice: 900,
    });
    localStorage.setItem(DRAFT(), JSON.stringify({ forms: [box], products: { p1: "Shirt" } }));
    renderForm();
    expect(screen.getByText("Shirt")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create Variants" }));
    await waitFor(() => expect(variantNames().map((i) => i.value)).toEqual([""]));
    expect(axiosSecure.post).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(DRAFT())).toBeNull();
  });

  it.each(["not json", "[]", '{"forms":[]}', '{"forms":[null]}'])("starts empty on an unreadable draft: %s", async (raw) => {
    localStorage.setItem(DRAFT(), raw);
    renderForm();
    await settle();
    expect(variantNames().map((i) => i.value)).toEqual([""]);
  });
});
