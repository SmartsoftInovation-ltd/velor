import type { BatchFailure } from "../types";

// A cell starting with one of these runs as a formula in Excel / Sheets / LibreOffice
const FORMULA_START = /^[=+\-@\t\r]/;

/** One CSV cell, always quoted. A leading formula character gets a "'" so the sheet shows it as text. */
export const csvCell = (v: unknown): string => {
  const text = String(v ?? "");
  const safe = FORMULA_START.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
};

const HEADER = "Invoice,Order id,Code,Message";

/** The failed orders of a batch, one line each, with Steadfast's sentence as it came */
export const failuresCsv = (failed: BatchFailure[]): string =>
  [HEADER, ...failed.map((f) => [f.invoice, f.orderId, f.code, f.message].map(csvCell).join(","))].join("\r\n");

/** Saves `csv` as a file. The BOM makes Excel read it as UTF-8 (Bangla names stay readable). */
export const downloadCsv = (filename: string, csv: string): void => {
  const url = URL.createObjectURL(new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    URL.revokeObjectURL(url);
  }
};
