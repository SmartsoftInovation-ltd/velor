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
  // jsdom has no IndexedDB; the form logs and carries on without its draft files
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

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
