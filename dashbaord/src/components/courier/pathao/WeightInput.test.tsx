import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import WeightInput from "./WeightInput";

const Harness = ({ onChange, error = null }: { onChange: (v: string) => void; error?: string | null }) => {
  const [value, setValue] = useState("0.5");
  return <WeightInput id="w" value={value} onChange={(v) => { onChange(v); setValue(v); }} error={error} />;
};

describe("WeightInput", () => {
  it("is a labelled decimal box with a kg suffix and the range hint", () => {
    render(<WeightInput id="w" value="0.5" onChange={vi.fn()} />);
    const input = screen.getByLabelText("Weight");
    expect(input).toHaveAttribute("id", "w");
    expect(input).toHaveAttribute("inputmode", "decimal");
    expect(input).toHaveValue("0.5");
    expect(screen.getByText("kg")).toBeInTheDocument();
    expect(screen.getByText("0.5–10 kg")).toBeInTheDocument();
    expect(input).toHaveAccessibleDescription("0.5–10 kg");
    expect(input).not.toHaveAttribute("aria-invalid", "true");
  });

  it("reports what is typed", async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const input = screen.getByLabelText("Weight");
    await userEvent.clear(input);
    await userEvent.type(input, "2.5");
    expect(onChange).toHaveBeenLastCalledWith("2.5");
  });

  it("binds the error to the input", () => {
    render(<WeightInput id="w" value="12" onChange={vi.fn()} error="Pathao takes up to 10 kg per parcel" />);
    const input = screen.getByLabelText("Weight");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("0.5–10 kg Pathao takes up to 10 kg per parcel");
  });

  it("builds the hint from min and max", () => {
    render(<WeightInput id="w" value="" onChange={vi.fn()} min={1} max={5} />);
    expect(screen.getByText("1–5 kg")).toBeInTheDocument();
  });
});
