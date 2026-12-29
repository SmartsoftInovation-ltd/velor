import { afterEach, describe, expect, it, vi } from "vitest";
import { csvCell, downloadCsv, failuresCsv } from "./bulkCsv";

describe("csvCell", () => {
  it("prefixes formula starters with an apostrophe and quotes the cell", () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell("-5")).toBe(`"'-5"`);
    expect(csvCell("+880171")).toBe(`"'+880171"`);
    expect(csvCell("@SUM(A1)")).toBe(`"'@SUM(A1)"`);
    expect(csvCell("\tcmd")).toBe(`"'\tcmd"`);
    expect(csvCell("\rcmd")).toBe(`"'\rcmd"`);
  });

  it("turns null and undefined into an empty quoted cell", () => {
    expect(csvCell(null)).toBe(`""`);
    expect(csvCell(undefined)).toBe(`""`);
  });

  it("leaves ordinary text alone apart from the quotes", () => {
    expect(csvCell("SL-1001")).toBe(`"SL-1001"`);
    expect(csvCell(42)).toBe(`"42"`);
    expect(csvCell("a = b")).toBe(`"a = b"`);
  });
});

describe("failuresCsv", () => {
  it("writes the header and one quoted line per failure, keeping commas and newlines inside the quotes", () => {
    const csv = failuresCsv([
      { orderId: "o1", invoice: "SL-1", shipmentId: null, code: "COURIER_VALIDATION_FAILED", message: "Phone is invalid, check it\nand retry" },
      { orderId: "o2", invoice: null, shipmentId: "s2", code: null, message: '=cmd|"/c calc"' },
    ]);
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe("Invoice,Order id,Code,Message");
    expect(lines[1]).toBe(`"SL-1","o1","COURIER_VALIDATION_FAILED","Phone is invalid, check it\nand retry"`);
    expect(lines[2]).toBe(`"","o2","","'=cmd|""/c calc"""`);
    expect(lines).toHaveLength(3);
  });

  it("writes only the header when nothing failed", () => {
    expect(failuresCsv([])).toBe("Invoice,Order id,Code,Message");
  });
});

describe("downloadCsv", () => {
  const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  afterEach(() => {
    URL.createObjectURL = original.create;
    URL.revokeObjectURL = original.revoke;
  });

  it("saves a UTF-8 CSV with a BOM under the given name and frees the object URL", async () => {
    let blob: Blob | null = null;
    URL.createObjectURL = vi.fn((b: Blob) => { blob = b; return "blob:csv"; }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe("failures.csv");
      expect(this.href).toBe("blob:csv");
    });

    downloadCsv("failures.csv", "a,b");

    expect(click).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:csv");
    expect(blob!.type).toBe("text/csv;charset=utf-8");
    const bytes = new Uint8Array(await blob!.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes.slice(3))).toBe("a,b");
    expect(document.querySelector("a[download]")).toBeNull();
  });
});
