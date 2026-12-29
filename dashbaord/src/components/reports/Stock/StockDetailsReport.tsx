import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import toast from "react-hot-toast";
import axiosSecure from "../../../hooks/useAxiosSecure";
import useRemoteLookup from "../../../hooks/useRemoteLookup";
import PageMeta from "../../common/PageMeta";
import SearchableSelect from "../../form/SearchableSelect";

import { IoIosPrint } from "react-icons/io";
import { MdChevronLeft, MdChevronRight, MdClose, MdOutlineFilterAlt } from "react-icons/md";
import { TbBox } from "react-icons/tb";
import { LuFileDown } from "react-icons/lu";
import { useReportPrintAll, useRunWhenAllRowsReady } from "../../../hooks/useReportPrintAll";
import { sheetToPdf } from "../../../utils/sheetPdf";
import { useBuyPriceColumns } from "../../../hooks/useBuyPriceColumns";

// ---------- Types ----------
interface StockDetailRow {
  _id: string;
  productName: string;
  variantName: string;
  subcategory: string;
  barcode: string;
  color: string;
  size: string;
  buyRate: number;
  opening: number;
  buyQty: number;
  adjPlus: number;
  adjMinus: number;
  posSold: number;
  webSold: number;
  buyReturn: number;
  salesReturn: number;
  courierReturn: number;
  stock: number;
  stockValue: number;
}

interface StoreHeader {
  storeName: string;
  phone: string;
  secondaryPhone?: string;
  email?: string;
  address: string;
  logo?: string;
}

interface ReportData {
  header: StoreHeader | null;
  rows: StockDetailRow[];
  totals: {
    count: number;
    totalBuyRate: number;
    totalOpening: number;
    totalBuyQty: number;
    totalAdjPlus: number;
    totalAdjMinus: number;
    totalPosSold: number;
    totalWebSold: number;
    totalBuyReturn: number;
    totalSalesReturn: number;
    totalCourierReturn: number;
    totalStock: number;
    totalStockValue: number;
  };
  pagination: { total: number; page: number; limit: number; totalPages: number; hasNextPage: boolean };
}

interface LookupOption {
  _id: string;
  name: string;
}

// ---------- Static config ----------
const LIMIT = 15;

type PageFormat = "a4" | "a5" | "80mm";

const pageFormatOptions: { value: PageFormat; label: string }[] = [
  { value: "a4", label: "A4" },
  { value: "a5", label: "A5" },
  { value: "80mm", label: "80mm Thermal" },
];

const pageSizeMm: Record<PageFormat, { width: number; height?: number }> = {
  a4: { width: 210, height: 297 },
  a5: { width: 148, height: 210 },
  "80mm": { width: 80 },
};

const COLUMN_DEFS = [
  { key: "productName", label: "Product Name" },
  { key: "barcode", label: "Barcode" },
  { key: "color", label: "Color" },
  { key: "size", label: "Size" },
  { key: "buyRate", label: "Buy Rate" },
  { key: "opening", label: "Opening" },
  { key: "buyQty", label: "Buy Qty" },
  { key: "adjPlus", label: "Adj(+)" },
  { key: "adjMinus", label: "Adj(-)" },
  { key: "posSold", label: "POS Sold" },
  { key: "webSold", label: "Web Sold" },
  { key: "buyReturn", label: "Buy Ret" },
  { key: "salesReturn", label: "Sal Ret" },
  { key: "courierReturn", label: "Cou Ret" },
  { key: "stock", label: "Stock" },
  { key: "stockValue", label: "Stock Value" },
] as const;

type ColumnKey = (typeof COLUMN_DEFS)[number]["key"];

// Purchase-price columns, hidden without the "Allow to Buy price" option
const BUY_KEYS: readonly ColumnKey[] = ["buyRate", "stockValue"];

// Text columns read left-aligned; every other column holds a number and is
// right-aligned so digits line up by place value. Size sits with the numbers
// in the printed sheet, so it is right-aligned like them.
const TEXT_COLUMNS: ColumnKey[] = ["productName", "barcode", "color"];

const money = (n: number) => (n ?? 0).toLocaleString(undefined, { maximumFractionDigits: 0 });


// ---------- Component ----------
const StockDetailsReport = () => {
  const navigate = useNavigate();
  const printRef = useRef<HTMLDivElement>(null);
  const thermalRef = useRef<HTMLDivElement>(null);

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [inStockOnly, setInStockOnly] = useState(false);
  const [productId, setProductId] = useState("");
  const [category, setCategory] = useState("");
  const [subCategory, setSubCategory] = useState("");
  const [brand, setBrand] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(LIMIT);
  // The drawer overlays the report at every width, so it starts closed —
  // opening it on load would cover the sheet before it has been read.
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [pageFormat, setPageFormat] = useState<PageFormat>("a4");
  const [previewOpen, setPreviewOpen] = useState(false);
  // Preview, Print and PDF cover every row, not just this page
  const printAllCtl = useReportPrintAll(previewOpen, { sheetRef: printRef, thermalRef });
  const { printAll } = printAllCtl;
  const [pdfBusy, setPdfBusy] = useState(false);
  const [columnPrefs, setVisibleColumns] = useState<Record<ColumnKey, boolean>>(
    Object.fromEntries(COLUMN_DEFS.map((c) => [c.key, true])) as Record<ColumnKey, boolean>,
  );
  const {
    visible: visibleColumns,
    columnDefs: drawerColumns,
    canSeeBuyPrice,
  } = useBuyPriceColumns(columnPrefs, COLUMN_DEFS, BUY_KEYS);

  // Typing in the search box shouldn't fire a request per keystroke.
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [search]);

  // Esc closes the filters drawer.
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  // Esc closes the preview. Bound only while it is open so it cannot swallow
  // Esc from the filters drawer.
  useEffect(() => {
    if (!previewOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPreviewOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [previewOpen]);

  // Printing happens straight from the live page (native browser preview),
  // so the sidebar/header outside this component's own DOM must be hidden
  // too. Scoped to a body class instead of a global print rule so it only
  // applies while this report is mounted.
  useEffect(() => {
    document.body.classList.add("printing-report");
    return () => {
      document.body.classList.remove("printing-report");
    };
  }, []);

  // Searched on the server as the user types: the product list answers one
  // page, so the whole catalogue is never loaded into the browser (BUG-P2-010)
  const productLookup = useRemoteLookup<LookupOption>("report-products", "/product/getproduct", (body) => body?.data?.products as LookupOption[] | undefined);
  const products = productLookup.items;

  const { data: categories } = useQuery({
    queryKey: ["report-categories"],
    queryFn: async () => {
      const { data } = await axiosSecure.get("/categories");
      return (data.data.categories || []) as LookupOption[];
    },
    staleTime: 5 * 60 * 1000,
  });

  const { data: subCategories } = useQuery({
    queryKey: ["report-subcategories"],
    queryFn: async () => {
      const { data } = await axiosSecure.get("/subcategories");
      return (data.data.subcategories || data.data.subCategories || []) as LookupOption[];
    },
    staleTime: 5 * 60 * 1000,
  });

  const { data: brands } = useQuery({
    queryKey: ["report-brands"],
    queryFn: async () => {
      const { data } = await axiosSecure.get("/brand");
      return (data.data.brands || []) as LookupOption[];
    },
    staleTime: 5 * 60 * 1000,
  });

  const productOptions = useMemo(
    () => [
      { value: "", label: "All Products" },
      ...(products ?? []).map((p) => ({ value: p._id, label: p.name })),
    ],
    [products],
  );

  const categoryOptions = useMemo(
    () => [
      { value: "", label: "All Categories" },
      ...(categories ?? []).map((c) => ({ value: c._id, label: c.name })),
    ],
    [categories],
  );

  const subCategoryOptions = useMemo(
    () => [
      { value: "", label: "All Sub Categories" },
      ...(subCategories ?? []).map((c) => ({ value: c._id, label: c.name })),
    ],
    [subCategories],
  );

  const brandOptions = useMemo(
    () => [
      { value: "", label: "All Brands" },
      ...(brands ?? []).map((b) => ({ value: b._id, label: b.name })),
    ],
    [brands],
  );

  const filters = { search: debouncedSearch, productId, category, subCategory, brand, inStockOnly };

  const { data, isLoading, isError, isFetching } = useQuery<ReportData>({
    queryKey: ["stock-details-report", filters, page, printAll, pageSize],
    queryFn: async () => {
      const res = await axiosSecure.post(`/report/stock-details${printAll ? "?all=1" : `?page=${page}&limit=${pageSize}`}`, filters);
      return res.data.data as ReportData;
    },
    placeholderData: keepPreviousData,
  });

  const header = data?.header;
  const totals = data?.totals;
  const pagination = data?.pagination;
  const rows = data?.rows ?? [];
  useRunWhenAllRowsReady(printAllCtl, printAll && !isFetching && !!data && !isError, printAll && !isFetching && isError);

  const filterChips: string[] = [];
  if (productId) {
    const p = products?.find((x) => x._id === productId);
    filterChips.push(p ? p.name : "Product");
  }
  if (category) {
    const c = categories?.find((x) => x._id === category);
    filterChips.push(c ? c.name : "Category");
  }
  if (subCategory) {
    const c = subCategories?.find((x) => x._id === subCategory);
    filterChips.push(c ? c.name : "Sub Category");
  }
  if (brand) {
    const b = brands?.find((x) => x._id === brand);
    filterChips.push(b ? b.name : "Brand");
  }
  if (debouncedSearch) filterChips.push(`"${debouncedSearch}"`);
  if (inStockOnly) filterChips.push("In Stock Only");
  const filterLabel = filterChips.length > 0 ? filterChips.join(", ") : "All Stock";

  const activeFilterCount = [
    productId,
    category,
    subCategory,
    brand,
    debouncedSearch,
    inStockOnly ? "y" : "",
  ].filter(Boolean).length;

  // A sliding window of page numbers — at most 5 around the current page, so a
  // report with many pages still shows a usable strip instead of a long row.
  const pageNumbers = useMemo(() => {
    const totalPages = pagination?.totalPages ?? 1;
    const current = pagination?.page ?? 1;
    const span = 5;
    let start = Math.max(1, current - Math.floor(span / 2));
    const end = Math.min(totalPages, start + span - 1);
    start = Math.max(1, end - span + 1);
    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  }, [pagination?.totalPages, pagination?.page]);

  const visibleCols = COLUMN_DEFS.filter((c) => visibleColumns[c.key]);

  const setAllColumns = (value: boolean) => {
    setVisibleColumns(Object.fromEntries(COLUMN_DEFS.map((c) => [c.key, value])) as Record<ColumnKey, boolean>);
  };

  const isThermal = pageFormat === "80mm";

  // Reactive @page size — printing straight from the live page (Ctrl+P / the
  // Print button) uses the browser's own native print preview, so the sheet
  // must already be styled correctly in this document rather than copied into
  // a popup.
  useEffect(() => {
    const styleEl = document.createElement("style");
    styleEl.id = "report-print-page-size";
    // Empty margin boxes suppress the browser's own injected header/footer
    // (date, document title, URL, page numbers) in Chromium-based browsers.
    const blankMarginBoxes = `
      @top-left { content: ""; } @top-center { content: ""; } @top-right { content: ""; }
      @bottom-left { content: ""; } @bottom-center { content: ""; } @bottom-right { content: ""; }
    `;
    styleEl.textContent = isThermal
      ? `@page { size: 80mm auto; margin: 3mm; ${blankMarginBoxes} }`
      : `@page { size: ${pageFormat}; margin: 12mm; ${blankMarginBoxes} }`;
    document.head.appendChild(styleEl);
    return () => {
      styleEl.remove();
    };
  }, [pageFormat, isThermal]);

  const handlePrint = () => printAllCtl.print(isThermal);

  const downloadPdfNow = async () => {
    const source = printAllCtl.pdfSource(isThermal);
    if (!source) return;
    setPdfBusy(true);
    try {
      // Page by page, so a report of any length fits (see utils/sheetPdf)
      const pdf = await sheetToPdf(source, pageFormat);

      pdf.save(`stock-details-${new Date().toISOString().split("T")[0]}.pdf`);
      toast.success("Report PDF downloaded");
    } catch {
      toast.error("Could not generate the PDF.");
    } finally {
      setPdfBusy(false);
    }
  };

  const handleDownloadPdf = () => printAllCtl.run(downloadPdfNow);


  const portalTarget = document.getElementById("app-content-portal-target");
  if (!portalTarget) return null;

  return createPortal(
    <div className="flex h-[calc(100dvh-72px-1.5rem)] gap-0 md:h-[calc(100dvh-72px-2rem)] print:block print:h-auto">
      <PageMeta title="Stock Details - Baig Ecommerce" description="Stock movement details report" />

      {/* Toolbar */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-y-2 border-b border-gray-200 bg-gray-50 px-4 py-3 dark:border-gray-800 dark:bg-gray-950 print:hidden">
          <button
            onClick={() => navigate(-1)}
            className="flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-xs font-semibold max-md:min-h-10 text-gray-700 shadow-sm hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-white/[0.05]"
          >
            <MdChevronLeft className="size-4" /> Back
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-0.5 rounded-full border border-gray-200 bg-white p-1 shadow-sm dark:border-gray-800 dark:bg-gray-900">
              {pageFormatOptions.map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => setPageFormat(opt.value)}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors max-md:inline-flex max-md:min-h-10 max-md:items-center ${
                    opt.value === pageFormat
                      ? "bg-gray-900 text-white dark:bg-gray-700"
                      : "text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
                  }`}
                >
                  {opt.value === "80mm" ? "80mm" : opt.label}
                </button>
              ))}
            </div>
            <button
              onClick={() => setPreviewOpen(true)}
              className="flex items-center gap-1.5 rounded-full bg-gray-900 px-4 py-2 text-xs font-semibold max-md:min-h-10 text-white shadow-sm transition-colors hover:bg-gray-800 dark:bg-gray-800 dark:hover:bg-gray-700"
            >
              <TbBox className="size-4" /> Preview
            </button>
            <button
              onClick={handleDownloadPdf}
              disabled={pdfBusy}
              className="flex items-center gap-1.5 rounded-full bg-gray-900 px-4 py-2 text-xs font-semibold max-md:min-h-10 text-white shadow-sm transition-colors hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-gray-800 dark:hover:bg-gray-700"
            >
              <LuFileDown className="size-4" /> {pdfBusy ? "Generating..." : "PDF"}
            </button>
            <button
              onClick={handlePrint}
              className="flex items-center gap-1.5 rounded-full bg-gray-900 px-4 py-2 text-xs font-semibold max-md:min-h-10 text-white shadow-sm transition-colors hover:bg-gray-800 dark:bg-gray-800 dark:hover:bg-gray-700"
            >
              <IoIosPrint className="size-4" /> Print
            </button>
            <button
              onClick={() => setDrawerOpen((v) => !v)}
              className="flex items-center gap-1.5 rounded-full bg-brand-500 px-4 py-2 text-xs font-semibold max-md:min-h-10 text-white shadow-sm transition-colors hover:bg-brand-600"
            >
              <MdOutlineFilterAlt className="size-4" />
              Filters
              {activeFilterCount > 0 && (
                <span className="flex size-4 items-center justify-center rounded-full bg-white text-[10px] font-bold text-brand-600">
                  {activeFilterCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Canvas */}
        <div className="no-scrollbar flex-1 overflow-y-auto bg-gray-100 px-3 py-4 dark:bg-gray-950 sm:px-8 sm:py-6 print:overflow-visible print:bg-white print:p-0 print:dark:bg-white">
          <div
            className="mx-auto max-w-[1600px] rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:p-6 print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none dark:border-gray-800 dark:bg-gray-900 print:dark:bg-white"
            ref={printRef}
          >
            {/* Letterhead */}
            <div className="sheet-header hidden print:flex">
              {header?.logo ? (
                <img src={header.logo} alt={header.storeName} crossOrigin="anonymous" className="sheet-logo" />
              ) : (
                <div className="sheet-logo-fallback">{(header?.storeName ?? "?").charAt(0)}</div>
              )}
              <div className="sheet-header-text">
                <div className="title">{header?.storeName ?? "—"}</div>
                <div className="company">{header?.storeName ?? "—"}</div>
                <div className="subtitle">
                  {[header?.address, header?.phone, header?.email].filter(Boolean).join(" · ")}
                </div>
              </div>
              <div className="sheet-doc-label">Stock Details</div>
            </div>
            <div className="period-row hidden print:flex">
              <span>
                AS OF: <strong>{new Date().toLocaleDateString()}</strong>
              </span>
              <span>FILTER: {filterLabel.toUpperCase()}</span>
            </div>

            <div className="flex items-center gap-4 border-b border-gray-200 pb-4 dark:border-gray-800 print:hidden">
              {header?.logo ? (
                <span className="flex size-16 shrink-0 items-center justify-center rounded-full border border-gray-100 p-2 sm:size-24 sm:p-3 dark:border-gray-700">
                  <img
                    src={header.logo}
                    alt={header.storeName}
                    className="size-full rounded-full object-contain"
                  />
                </span>
              ) : (
                <span className="flex size-14 shrink-0 items-center justify-center rounded-full border border-gray-100 bg-brand-500 text-white sm:size-20 dark:border-gray-700">
                  <TbBox className="size-7" />
                </span>
              )}
              <div className="min-w-0 text-left">
                <p className="truncate text-xl font-extrabold tracking-tight text-brand-600 dark:text-brand-400">
                  {header?.storeName ?? "Loading store info..."}
                </p>
                {header?.address && (
                  <p className="mt-1 text-[11px] leading-relaxed text-gray-500 dark:text-gray-400">
                    {header.address}
                  </p>
                )}
                {header?.phone && (
                  <p className="text-[11px] leading-relaxed text-gray-500 dark:text-gray-400">
                    {header.phone}
                  </p>
                )}
                {header?.email && (
                  <p className="text-[11px] leading-relaxed text-gray-500 dark:text-gray-400">
                    {header.email}
                  </p>
                )}
              </div>
              <span className="ml-auto shrink-0 self-start text-[10px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                Stock Details
              </span>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500 dark:text-gray-400 print:hidden">
              <span>
                As of:{" "}
                <strong className="text-gray-700 dark:text-gray-200">
                  {new Date().toLocaleDateString()}
                </strong>
              </span>
              <span>
                Filter: <strong className="text-gray-700 dark:text-gray-200">{filterLabel}</strong>
              </span>
            </div>

            {/* Summary tiles */}
            {totals && (
              <div
                className={`mt-4 grid grid-cols-2 gap-3 ${canSeeBuyPrice ? "sm:grid-cols-3 lg:grid-cols-5" : "sm:grid-cols-4"} print:hidden`}
              >
                {[
                  { label: "Items", value: totals.count, isCount: true },
                  { label: "Opening", value: totals.totalOpening, isCount: true },
                  { label: "Sold", value: totals.totalPosSold + totals.totalWebSold, isCount: true },
                  { label: "Total Stock", value: totals.totalStock, isCount: true },
                  ...(canSeeBuyPrice ? [{ label: "Stock Value", value: totals.totalStockValue }] : []),
                ].map((s) => (
                  <div key={s.label} className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-center dark:border-gray-700 dark:bg-gray-800">
                    <p className="text-xs text-gray-500 dark:text-gray-400">{s.label}</p>
                    <p className="mt-0.5 text-base font-bold [overflow-wrap:anywhere] text-gray-800 dark:text-gray-100">
                      {s.isCount ? s.value : `৳${money(s.value)}`}
                    </p>
                  </div>
                ))}
              </div>
            )}

            {/* Table */}
            <div className="mt-5 overflow-x-auto rounded-xl print:overflow-visible">
              <div className="overflow-x-auto print:overflow-visible">
                <table className="w-full min-w-[1500px] print:min-w-0">
                  <thead>
                    <tr className="bg-brand-50 dark:bg-brand-500/10">
                      <th className="whitespace-nowrap border-b border-gray-200 px-3 py-3 text-left text-xs font-semibold uppercase text-gray-700 dark:border-gray-700 dark:text-gray-300">
                        SL
                      </th>
                      {visibleCols.map((c) => (
                        <th
                          key={c.key}
                          className={`whitespace-nowrap border-b border-gray-200 px-3 py-3 text-xs font-semibold uppercase text-gray-700 dark:border-gray-700 dark:text-gray-300 ${
                            TEXT_COLUMNS.includes(c.key) ? "text-left" : "text-right"
                          }`}
                        >
                          {c.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {isLoading ? (
                      <tr>
                        <td colSpan={visibleCols.length + 1} className="py-16 text-center">
                          <div className="mx-auto size-8 animate-spin rounded-full border-4 border-brand-500/20 border-t-brand-500" />
                        </td>
                      </tr>
                    ) : isError ? (
                      <tr>
                        <td colSpan={visibleCols.length + 1} className="py-16 text-center text-sm font-medium text-red-500">
                          Failed to load report.
                        </td>
                      </tr>
                    ) : rows.length === 0 ? (
                      <tr>
                        <td colSpan={visibleCols.length + 1} className="py-16 text-center text-gray-500 dark:text-gray-400">
                          No data found
                        </td>
                      </tr>
                    ) : (
                      rows.map((row, idx) => (
                        <tr
                          key={`${row._id}-${idx}`}
                          className={`border-b border-gray-100 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-white/[0.02] ${idx % 2 === 1 ? "bg-gray-50/50 dark:bg-white/[0.01]" : ""}`}
                        >
                          <td className="px-3 py-2.5 text-left text-xs text-gray-500">
                            {(pagination ? (pagination.page - 1) * pagination.limit : 0) + idx + 1}
                          </td>
                          {visibleColumns.productName && (
                            <td className="px-3 py-2.5 text-left text-xs font-medium text-gray-700 dark:text-gray-300">
                              {row.productName || "-"}
                              {row.variantName && row.variantName !== "-" && row.variantName !== "Single" && (
                                <span className="ml-1.5 text-[10px] font-normal text-gray-400 dark:text-gray-500">
                                  {row.variantName}
                                </span>
                              )}
                            </td>
                          )}
                          {visibleColumns.barcode && (
                            <td className="whitespace-nowrap px-3 py-2.5 text-left text-xs text-gray-500 dark:text-gray-400">
                              {row.barcode || "-"}
                            </td>
                          )}
                          {visibleColumns.color && (
                            <td className="whitespace-nowrap px-3 py-2.5 text-left text-xs text-gray-700 dark:text-gray-300">
                              {row.color || "-"}
                            </td>
                          )}
                          {visibleColumns.size && (
                            <td className="whitespace-nowrap px-3 py-2.5 text-right text-xs text-gray-700 dark:text-gray-300">
                              {row.size || "-"}
                            </td>
                          )}
                          {visibleColumns.buyRate && (
                            <td className="px-3 py-2.5 text-right text-xs text-gray-700 dark:text-gray-300">
                              {money(row.buyRate)}
                            </td>
                          )}
                          {visibleColumns.opening && (
                            <td className="px-3 py-2.5 text-right text-xs text-gray-700 dark:text-gray-300">
                              {row.opening ?? 0}
                            </td>
                          )}
                          {visibleColumns.buyQty && (
                            <td className="px-3 py-2.5 text-right text-xs text-gray-700 dark:text-gray-300">
                              {row.buyQty ?? 0}
                            </td>
                          )}
                          {visibleColumns.adjPlus && (
                            <td className="px-3 py-2.5 text-right text-xs text-emerald-600 dark:text-emerald-400">
                              {row.adjPlus ?? 0}
                            </td>
                          )}
                          {visibleColumns.adjMinus && (
                            <td className="px-3 py-2.5 text-right text-xs text-red-600 dark:text-red-400">
                              {row.adjMinus ?? 0}
                            </td>
                          )}
                          {visibleColumns.posSold && (
                            <td className="px-3 py-2.5 text-right text-xs text-gray-700 dark:text-gray-300">
                              {row.posSold ?? 0}
                            </td>
                          )}
                          {visibleColumns.webSold && (
                            <td className="px-3 py-2.5 text-right text-xs text-gray-700 dark:text-gray-300">
                              {row.webSold ?? 0}
                            </td>
                          )}
                          {visibleColumns.buyReturn && (
                            <td className="px-3 py-2.5 text-right text-xs text-gray-700 dark:text-gray-300">
                              {row.buyReturn ?? 0}
                            </td>
                          )}
                          {visibleColumns.salesReturn && (
                            <td className="px-3 py-2.5 text-right text-xs text-gray-700 dark:text-gray-300">
                              {row.salesReturn ?? 0}
                            </td>
                          )}
                          {visibleColumns.courierReturn && (
                            <td className="px-3 py-2.5 text-right text-xs text-gray-700 dark:text-gray-300">
                              {row.courierReturn ?? 0}
                            </td>
                          )}
                          {visibleColumns.stock && (
                            <td className="px-3 py-2.5 text-right text-xs font-medium text-gray-800 dark:text-gray-100">
                              {row.stock ?? 0}
                            </td>
                          )}
                          {visibleColumns.stockValue && (
                            <td className="px-3 py-2.5 text-right text-xs font-medium text-gray-800 dark:text-gray-100">
                              {money(row.stockValue)}
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                  {totals && rows.length > 0 && (
                    <tfoot>
                      <tr className="total-row bg-gray-100 font-semibold dark:bg-gray-800">
                        <td
                          colSpan={1 + COLUMN_DEFS.filter((c) => visibleColumns[c.key] && TEXT_COLUMNS.includes(c.key)).length}
                          className="px-3 py-3 text-right text-xs text-gray-700 dark:text-gray-200"
                        >
                          Total
                        </td>
                        {visibleColumns.size && (
                          <td className="px-3 py-3 text-right text-xs text-gray-800 dark:text-gray-100">
                            {totals.count}
                          </td>
                        )}
                        {visibleColumns.buyRate && (
                          <td className="px-3 py-3 text-right text-xs text-gray-800 dark:border-gray-700 dark:text-gray-100">
                            {money(totals.totalBuyRate)}
                          </td>
                        )}
                        {visibleColumns.opening && (
                          <td className="px-3 py-3 text-right text-xs text-gray-800 dark:border-gray-700 dark:text-gray-100">
                            {totals.totalOpening}
                          </td>
                        )}
                        {visibleColumns.buyQty && (
                          <td className="px-3 py-3 text-right text-xs text-gray-800 dark:border-gray-700 dark:text-gray-100">
                            {totals.totalBuyQty}
                          </td>
                        )}
                        {visibleColumns.adjPlus && (
                          <td className="px-3 py-3 text-right text-xs text-gray-800 dark:border-gray-700 dark:text-gray-100">
                            {totals.totalAdjPlus}
                          </td>
                        )}
                        {visibleColumns.adjMinus && (
                          <td className="px-3 py-3 text-right text-xs text-gray-800 dark:border-gray-700 dark:text-gray-100">
                            {totals.totalAdjMinus}
                          </td>
                        )}
                        {visibleColumns.posSold && (
                          <td className="px-3 py-3 text-right text-xs text-gray-800 dark:border-gray-700 dark:text-gray-100">
                            {totals.totalPosSold}
                          </td>
                        )}
                        {visibleColumns.webSold && (
                          <td className="px-3 py-3 text-right text-xs text-gray-800 dark:border-gray-700 dark:text-gray-100">
                            {totals.totalWebSold}
                          </td>
                        )}
                        {visibleColumns.buyReturn && (
                          <td className="px-3 py-3 text-right text-xs text-gray-800 dark:border-gray-700 dark:text-gray-100">
                            {totals.totalBuyReturn}
                          </td>
                        )}
                        {visibleColumns.salesReturn && (
                          <td className="px-3 py-3 text-right text-xs text-gray-800 dark:border-gray-700 dark:text-gray-100">
                            {totals.totalSalesReturn}
                          </td>
                        )}
                        {visibleColumns.courierReturn && (
                          <td className="px-3 py-3 text-right text-xs text-gray-800 dark:border-gray-700 dark:text-gray-100">
                            {totals.totalCourierReturn}
                          </td>
                        )}
                        {visibleColumns.stock && (
                          <td className="px-3 py-3 text-right text-xs text-gray-800 dark:border-gray-700 dark:text-gray-100">
                            {totals.totalStock}
                          </td>
                        )}
                        {visibleColumns.stockValue && (
                          <td className="px-3 py-3 text-right text-xs text-gray-800 dark:border-gray-700 dark:text-gray-100">
                            {money(totals.totalStockValue)}
                          </td>
                        )}
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>

            {/* Pagination — always shown */}
            {pagination && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
                <div className="flex items-center gap-3">
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Showing{" "}
                    <strong className="text-gray-700 dark:text-gray-200">
                      {pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1}
                    </strong>
                    –
                    <strong className="text-gray-700 dark:text-gray-200">
                      {Math.min(pagination.page * pagination.limit, pagination.total)}
                    </strong>{" "}
                    of{" "}
                    <strong className="text-gray-700 dark:text-gray-200">{pagination.total}</strong>{" "}
                    rows
                  </p>
                  <select
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setPage(1);
                    }}
                    className="rounded-lg border border-gray-200 px-2 py-1.5 text-base md:text-xs text-gray-600 outline-none focus:border-brand-400 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300"
                  >
                    {[15, 30, 50, 100, 200].map((n) => (
                      <option key={n} value={n}>
                        {n} / page
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setPage(1)}
                    disabled={pagination.page <= 1 || isFetching}
                    className="rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs font-medium max-md:inline-flex max-md:min-h-10 max-md:items-center text-gray-600 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/[0.03]"
                  >
                    First
                  </button>
                  <button
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={pagination.page <= 1 || isFetching}
                    className="flex items-center gap-1 rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium max-md:min-h-10 text-gray-600 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/[0.03]"
                  >
                    <MdChevronLeft className="size-4" /> Prev
                  </button>
                  {pageNumbers.map((n) => (
                    <button
                      key={n}
                      onClick={() => setPage(n)}
                      disabled={isFetching}
                      className={`min-w-[32px] rounded-lg px-2.5 py-1.5 text-xs font-semibold tabular-nums transition-colors max-md:inline-flex max-md:min-h-10 max-md:items-center max-md:justify-center disabled:cursor-not-allowed ${
                        n === pagination.page
                          ? "bg-brand-500 text-white"
                          : "border border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/[0.03]"
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                  <button
                    onClick={() => setPage((p) => (pagination.hasNextPage ? p + 1 : p))}
                    disabled={!pagination.hasNextPage || isFetching}
                    className="flex items-center gap-1 rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium max-md:min-h-10 text-gray-600 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/[0.03]"
                  >
                    Next <MdChevronRight className="size-4" />
                  </button>
                  <button
                    onClick={() => setPage(pagination.totalPages)}
                    disabled={pagination.page >= pagination.totalPages || isFetching}
                    className="rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs font-medium max-md:inline-flex max-md:min-h-10 max-md:items-center text-gray-600 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/[0.03]"
                  >
                    Last
                  </button>
                </div>
              </div>
            )}

            <div className="footer-note hidden print:flex">
              <span>Generated: {new Date().toLocaleString()}</span>
              <span>
                {header?.storeName ?? "—"} — {new Date().getFullYear()}
              </span>
              <span className="footer-page-count">
                Page {pagination?.page ?? 1} of {pagination?.totalPages ?? 1}
              </span>
            </div>
          </div>
        </div>

        {/* Preview modal — an overlay showing the snapshot of the A4/A5
            sheet with every row (useReportPrintAll adds the rows as it
            scrolls) or of the thermal receipt. Print and PDF inside it use
            the same snapshot, so what is previewed is exactly what comes out. */}
        <div
          className={
            previewOpen
              ? "fixed inset-0 z-[100010] flex flex-col items-center bg-black/60 py-6 print:hidden"
              : "contents"
          }
          onClick={() => setPreviewOpen(false)}
        >
          {previewOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="mb-3 flex shrink-0 items-center gap-2"
            >
              <button
                onClick={handlePrint}
                className="flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold max-md:min-h-10 text-gray-800 shadow-lg hover:bg-gray-100"
              >
                <IoIosPrint className="size-4" /> Print
              </button>
              <button
                onClick={handleDownloadPdf}
                disabled={pdfBusy}
                className="flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold max-md:min-h-10 text-gray-800 shadow-lg hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <LuFileDown className="size-4" /> {pdfBusy ? "Generating..." : "PDF"}
              </button>
              <button
                onClick={() => setPreviewOpen(false)}
                className="flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold max-md:min-h-10 text-gray-800 shadow-lg hover:bg-gray-100"
              >
                <MdClose className="size-4" /> Close
              </button>
            </div>
          )}

          {previewOpen && !isThermal && (
            <div
              className="no-scrollbar min-h-0 w-full flex-1 overflow-auto px-3"
              onClick={(e) => { if (e.target !== e.currentTarget) e.stopPropagation(); }}
            >
              <div
                className="mx-auto bg-white shadow-lg"
                style={{ width: `${pageSizeMm[pageFormat].width}mm`, minHeight: `${pageSizeMm[pageFormat].height}mm` }}
              >
                <div
                  className={`paper-preview-body p-[12mm] text-black ${pageFormat === "a5" ? "paper-a5" : ""}`}
                  ref={printAllCtl.previewRef}
                />
              </div>
            </div>
          )}

          <div
            className={
              previewOpen && isThermal
                ? "no-scrollbar min-h-0 flex-1 overflow-y-auto"
                : "contents"
            }
            onClick={(e) => previewOpen && isThermal && e.stopPropagation()}
          >
            {/* Thermal (80mm) receipt-style layout — off-screen, used only as the
                html2canvas/print source when Format is set to 80mm Thermal. A wide
                data table can't fit 80mm no matter the font size, so this renders
                each returned item as a stacked block instead of columns. */}
            {previewOpen && isThermal && (
              <div ref={printAllCtl.thermalPreviewRef} className="w-[80mm] bg-white px-3 py-4 text-black relative shadow-lg" />
            )}
            <div ref={thermalRef} className="w-[80mm] bg-white px-3 py-4 text-black pointer-events-none fixed left-[-9999px] top-0">
              <div className="th-header">
                <div className="th-company">{header?.storeName ?? "—"}</div>
                <div className="th-subtitle">{header?.address}</div>
                <div className="th-title">Stock Details</div>
              </div>
              <div className="th-period">
                As of {new Date().toLocaleDateString()}
                <br />
                Filter: {filterLabel}
              </div>

              {rows.map((row, idx) => (
                <div key={`${row._id}-${idx}`} className="th-block">
                  <div className="th-row">
                    <span className="th-label">#{idx + 1} {row.productName || "-"}</span>
                    <span className="th-label">{row.barcode || "-"}</span>
                  </div>
                  <div className="th-row">
                    <span className="th-label">
                      {[row.color, row.size].filter((v) => v && v !== "-").join(" / ") || "-"}
                    </span>
                    <span className="th-label">Stock {row.stock ?? 0}</span>
                  </div>
                  {canSeeBuyPrice && (
                    <div className="th-row">
                      <span className="th-label">Buy Rate × Stock</span>
                      <span className="th-value">৳{money(row.buyRate)} × {row.stock ?? 0}</span>
                    </div>
                  )}
                  <div className="th-row">
                    <span className="th-label">Open / Buy</span>
                    <span className="th-value">{row.opening ?? 0} / {row.buyQty ?? 0}</span>
                  </div>
                  <div className="th-row">
                    <span className="th-label">Adj +/-</span>
                    <span className="th-value">{row.adjPlus ?? 0} / {row.adjMinus ?? 0}</span>
                  </div>
                  <div className="th-row">
                    <span className="th-label">POS / Web Sold</span>
                    <span className="th-value">{row.posSold ?? 0} / {row.webSold ?? 0}</span>
                  </div>
                  <div className="th-row">
                    <span className="th-label">Buy / Sal / Cou Ret</span>
                    <span className="th-value">
                      {row.buyReturn ?? 0} / {row.salesReturn ?? 0} / {row.courierReturn ?? 0}
                    </span>
                  </div>
                  {canSeeBuyPrice && (
                    <div className="th-row">
                      <span className="th-label">Stock Value</span>
                      <span className="th-value">৳{money(row.stockValue)}</span>
                    </div>
                  )}
                </div>
              ))}

              {totals && (
                <div className="th-summary">
                  <div className="th-summary-row">
                    <span>Items</span>
                    <span>{totals.count}</span>
                  </div>
                  <div className="th-summary-row">
                    <span>Total Stock</span>
                    <span>{totals.totalStock}</span>
                  </div>
                  <div className="th-summary-row">
                    <span>Opening</span>
                    <span>{totals.totalOpening}</span>
                  </div>
                  <div className="th-summary-row">
                    <span>Sold (POS + Web)</span>
                    <span>{totals.totalPosSold + totals.totalWebSold}</span>
                  </div>
                  {canSeeBuyPrice && (
                    <div className="th-summary-row th-grand">
                      <span>Stock Value</span>
                      <span>৳{money(totals.totalStockValue)}</span>
                    </div>
                  )}
                </div>
              )}

              <p className="th-footer">Generated: {new Date().toLocaleString()}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Report Settings drawer */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-[100000] bg-black/30 print:hidden"
          onClick={() => setDrawerOpen(false)}
        />
      )}
      <aside
        className={`no-scrollbar fixed inset-y-0 right-0 z-[100001] w-80 max-w-[85vw] overflow-y-auto border-l border-gray-200 bg-brand-50 transition-transform print:hidden dark:border-gray-800 dark:bg-gray-900 shadow-2xl ${
          drawerOpen ? "translate-x-0" : "translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between border-b border-brand-100 bg-brand-500 px-4 py-3.5 dark:border-gray-800">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <MdOutlineFilterAlt className="size-4" />
            Report Settings
          </div>
          <button onClick={() => setDrawerOpen(false)} aria-label="Close report settings" className="-m-2.5 p-2.5 text-white/70 hover:text-white">
            <MdClose className="size-5" />
          </button>
        </div>

        <div className="space-y-5 p-4">
          {/* Search */}
          <div>
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">
              Search
            </p>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Product name or barcode..."
              className="w-full rounded-lg border border-gray-200 px-2.5 py-1.5 text-base md:text-xs text-gray-700 outline-none focus:border-brand-400 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
            />
          </div>

          {/* Stock */}
          <div>
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">
              Stock
            </p>
            <label className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-xs text-gray-600 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-white/[0.03]">
              <input
                type="checkbox"
                checked={inStockOnly}
                onChange={(e) => {
                  setInStockOnly(e.target.checked);
                  setPage(1);
                }}
                className="size-3.5 rounded border-gray-300 text-brand-500 focus:ring-brand-400"
              />
              In stock only
            </label>
          </div>

          {/* Product */}
          <div>
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">
              Product
            </p>
            <SearchableSelect
              options={productOptions}
              value={productId}
              onSearchChange={productLookup.onSearchChange}
              onChange={(v) => {
                productLookup.remember(v);
                setProductId(v);
                setPage(1);
              }}
              placeholder="All Products"
              searchPlaceholder="Search product..."
            />
          </div>

          {/* Category */}
          <div>
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">
              Category
            </p>
            <SearchableSelect
              options={categoryOptions}
              value={category}
              onChange={(v) => {
                setCategory(v);
                setPage(1);
              }}
              placeholder="All Categories"
              searchPlaceholder="Search category..."
            />
          </div>

          {/* Sub Category */}
          <div>
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">
              Sub Category
            </p>
            <SearchableSelect
              options={subCategoryOptions}
              value={subCategory}
              onChange={(v) => {
                setSubCategory(v);
                setPage(1);
              }}
              placeholder="All Sub Categories"
              searchPlaceholder="Search sub category..."
            />
          </div>

          {/* Brand */}
          <div>
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">
              Brand
            </p>
            <SearchableSelect
              options={brandOptions}
              value={brand}
              onChange={(v) => {
                setBrand(v);
                setPage(1);
              }}
              placeholder="All Brands"
              searchPlaceholder="Search brand..."
            />
          </div>

          {/* Visible columns */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">
                Visible Columns
              </p>
              <div className="flex items-center gap-2 text-[11px] font-medium">
                <button onClick={() => setAllColumns(true)} className="text-brand-500 hover:text-brand-600">
                  Show All
                </button>
                <span className="text-gray-300 dark:text-gray-600">|</span>
                <button onClick={() => setAllColumns(false)} className="text-gray-400 hover:text-gray-600">
                  Hide All
                </button>
              </div>
            </div>
            <div className="space-y-1.5">
              {drawerColumns.map((c) => (
                <label
                  key={c.key}
                  className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-xs text-gray-600 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-white/[0.03]"
                >
                  <input
                    type="checkbox"
                    checked={visibleColumns[c.key]}
                    onChange={(e) =>
                      setVisibleColumns((prev) => ({ ...prev, [c.key]: e.target.checked }))
                    }
                    className="size-3.5 rounded border-gray-300 text-brand-500 focus:ring-brand-400"
                  />
                  {c.label}
                </label>
              ))}
            </div>
          </div>
        </div>
      </aside>
    </div>,
    portalTarget,
  );
};

export default StockDetailsReport;
