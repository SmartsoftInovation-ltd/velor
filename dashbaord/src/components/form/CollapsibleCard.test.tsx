import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import CollapsibleCard from "./CollapsibleCard";
import { sectionsWithErrors } from "../variant/variantFormState";

// Mirrors how CreateVariantForm wires a section: it opens on the attempt
// counter only when one of its fields has an error
const ImagesSection = ({ errors, attempt }: { errors: Record<string, string>; attempt: number }) => (
  <CollapsibleCard
    icon={<span />}
    title="Variant Images"
    openSignal={sectionsWithErrors(errors).has("images") ? attempt : 0}
  >
    <p>{errors.image || "gallery body"}</p>
  </CollapsibleCard>
);

const header = () => screen.getByRole("button", { name: /variant images/i });

describe("CollapsibleCard auto-expand", () => {
  it("starts collapsed", () => {
    render(<ImagesSection errors={{}} attempt={0} />);
    expect(header()).toHaveAttribute("aria-expanded", "false");
  });

  it("opens when a failed submit leaves an error inside it", () => {
    const { rerender } = render(<ImagesSection errors={{}} attempt={0} />);
    rerender(<ImagesSection errors={{ image: "Gallery is required" }} attempt={1} />);
    expect(header()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Gallery is required")).toBeVisible();
  });

  it("stays shut when the error is in another section", () => {
    const { rerender } = render(<ImagesSection errors={{}} attempt={0} />);
    rerender(<ImagesSection errors={{ weight: "bad" }} attempt={1} />);
    expect(header()).toHaveAttribute("aria-expanded", "false");
  });

  it("opens again on the next failed submit after the seller folded it", () => {
    const errors = { image: "Gallery is required" };
    const { rerender } = render(<ImagesSection errors={errors} attempt={1} />);
    fireEvent.click(header());
    expect(header()).toHaveAttribute("aria-expanded", "false");
    rerender(<ImagesSection errors={errors} attempt={2} />);
    expect(header()).toHaveAttribute("aria-expanded", "true");
  });
});
