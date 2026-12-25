import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COPIED, COPY_FAILED, useCopyCode } from "./useCopyCode";

const setClipboard = (value: unknown) => Object.defineProperty(navigator, "clipboard", { value, configurable: true });

describe("useCopyCode", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("copies the code, announces Copied and resets after 2 s", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    setClipboard({ writeText });
    const { result } = renderHook(() => useCopyCode());
    expect(result.current.note).toBe("");

    await act(async () => result.current.copy("15BAEB8A"));
    expect(writeText).toHaveBeenCalledWith("15BAEB8A");
    expect(result.current.note).toBe(COPIED);

    act(() => vi.advanceTimersByTime(1999));
    expect(result.current.note).toBe(COPIED);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.note).toBe("");
  });

  it("announces the failure sentence when the write is rejected", async () => {
    setClipboard({ writeText: vi.fn(() => Promise.reject(new Error("denied"))) });
    const { result } = renderHook(() => useCopyCode());
    await act(async () => result.current.copy("X"));
    expect(result.current.note).toBe(COPY_FAILED);
  });

  it("announces the failure sentence when there is no clipboard", () => {
    setClipboard(undefined);
    const { result } = renderHook(() => useCopyCode());
    act(() => result.current.copy("X"));
    expect(result.current.note).toBe(COPY_FAILED);
  });

  it("a second Copy after the reset is announced again", async () => {
    setClipboard({ writeText: vi.fn(() => Promise.resolve()) });
    const { result } = renderHook(() => useCopyCode());
    await act(async () => result.current.copy("A"));
    act(() => vi.advanceTimersByTime(2000));
    expect(result.current.note).toBe("");
    await act(async () => result.current.copy("A"));
    expect(result.current.note).toBe(COPIED);
  });
});
