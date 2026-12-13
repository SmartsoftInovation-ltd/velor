import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { FaSearch, FaTimes, FaBoxOpen, FaSpinner, FaChevronDown, FaCheck } from "react-icons/fa";
import { MdDelete, MdOutlineQrCodeScanner } from "react-icons/md";
import axiosSecure from "../../hooks/useAxiosSecure";
import Label from "../form/Label";
import Button from "../ui/button/Button";
import MobileActionBar from "../common/MobileActionBar";
import DatePicker from "../form/date-picker";
import SearchableSelect from "../form/SearchableSelect";
import { showApiError } from "../../utils/apiError";
import { useFormDraft, draftValue, clearDraft } from "../../hooks/useFormDraft";

// Unsaved input survives a reload or a trip to another page in this tab
// (sessionStorage, per store); cleared once the form is submitted.
const DRAFT_KEY = "purchase-return";

// Matches the backend's isLikelyCode check (sales.controller.js) — a scanned
// barcode/SKU/QR value is a plain alphanumeric code, not a free-text name search.
const isLikelyCode = (val: string) => /^[0-9A-Za-z\-_.]{4,}$/.test(val.trim());

// ---------- Types ----------
interface Supplier {
  _id: string;
  supplierName: string;
  supplierId: string;
  mobile?: string;
  openingDues: number;
  totalPurchaseDue: number;
}

interface Account {
  _id: string;
  name: string;
}

interface ProductSearchResult {
  _id: string;
  _type: "variant" | "product";
  variantName?: string;
  name?: string;
  barCode?: string;
  sku?: string;
  size?: string;
  color?: string;
  purchasePrice?: number;
  stockVariant?: number;
  stock?: number;
  product?: string;
  image?: Array<{ url: string }>;
}

interface ReturnItem {
  id: string;
  displayName: string;
  product: string | null;
  variant: string | null;
  purchasePrice: number;
  availableStock: number;
  quantity: number;
  subtotal: number;
  image: string;
}

// ---------- Component ----------
const PurchaseReturnForm = () => {
  const queryClient = useQueryClient();

  // ── Supplier state ──────────────────────────────────────────────────────────
  const [supplierQuery, setSupplierQuery] = useState(() => draftValue(DRAFT_KEY, "supplierQuery", ""));
  const [allSuppliers, setAllSuppliers] = useState<Supplier[]>([]);
  const [supplierResults, setSupplierResults] = useState<Supplier[]>([]);
  const [showSupplierDrop, setShowSupplierDrop] = useState(false);
  const [selectedSupplier, setSelectedSupplier] = useState<Supplier | null>(() => draftValue<Supplier | null>(DRAFT_KEY, "selectedSupplier", null));
  const supplierRef = useRef<HTMLDivElement>(null);
  const supplierListRef = useRef<HTMLDivElement>(null);
  const supplierSearchRef = useRef<HTMLInputElement>(null);
  const [activeSupplier, setActiveSupplier] = useState(0);

  // ── Product search state ────────────────────────────────────────────────────
  const [productQuery, setProductQuery] = useState("");
  const [debouncedProductQuery, setDebouncedProductQuery] = useState("");
  const [showProductDrop, setShowProductDrop] = useState(false);
  const productRef = useRef<HTMLDivElement>(null);
  const productDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const productSearchInputRef = useRef<HTMLInputElement>(null);
  const [isScanning, setIsScanning] = useState(false);

  // ── Return items ────────────────────────────────────────────────────────────
  const [returnItems, setReturnItems] = useState<ReturnItem[]>(() => draftValue<ReturnItem[]>(DRAFT_KEY, "returnItems", []));

  // ── Form fields ─────────────────────────────────────────────────────────────
  // Account the supplier's refund is paid into — the backend credits the full
  // return value here, so it is required.
  const [cashType, setCashType] = useState(() => draftValue(DRAFT_KEY, "cashType", ""));

  // Today as a LOCAL calendar day. toISOString() is UTC, which until 6 AM in
  // Dhaka is still yesterday, so returns made after midnight were dated a day
  // early and listed before the purchase they returned.
  const [returnDate, setReturnDate] = useState(() => draftValue(DRAFT_KEY, "returnDate", (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  })()));
  const [remarks, setRemarks] = useState(() => draftValue(DRAFT_KEY, "remarks", ""));
  useFormDraft(
    DRAFT_KEY,
    useMemo(() => ({ supplierQuery, selectedSupplier, returnItems, cashType, returnDate, remarks }), [supplierQuery, selectedSupplier, returnItems, cashType, returnDate, remarks]),
  );
  const [isLoading, setIsLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // ── Load suppliers ──────────────────────────────────────────────────────────
  const loadSuppliers = () => {
    axiosSecure
      .get("/supplier/getsuppliers")
      .then(({ data }) => setAllSuppliers(data.data || []))
      .catch(() => {});
  };

  useEffect(() => {
    loadSuppliers();
  }, []);

  // ── Filter suppliers as user types ─────────────────────────────────────────
  // supplierQuery is the search box inside the dropdown; empty lists everyone
  useEffect(() => {
    const q = supplierQuery.trim().toLowerCase();
    const filtered = !q
      ? allSuppliers
      : allSuppliers.filter(
          (s) =>
            s.supplierName.toLowerCase().includes(q) ||
            (s.supplierId && s.supplierId.toLowerCase().includes(q)) ||
            (s.mobile && s.mobile.includes(q)),
        );
    setSupplierResults(filtered);
    setActiveSupplier(0);
  }, [supplierQuery, allSuppliers]);

  // Keep the highlighted row in view while moving with the arrow keys
  useEffect(() => {
    supplierListRef.current
      ?.querySelector<HTMLElement>(`[data-index="${activeSupplier}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeSupplier]);

  const openSupplierDrop = (open: boolean) => {
    setShowSupplierDrop(open);
    setSupplierQuery("");
    if (open) setTimeout(() => supplierSearchRef.current?.focus(), 0);
  };

  const onSupplierKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const last = supplierResults.length - 1;
      setActiveSupplier((i) => (e.key === "ArrowDown" ? (i >= last ? 0 : i + 1) : i <= 0 ? last : i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const s = supplierResults[activeSupplier];
      if (s) selectSupplier(s);
    } else if (e.key === "Escape") {
      setShowSupplierDrop(false);
    }
  };

  // ── Close dropdowns on outside click ───────────────────────────────────────
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (
        supplierRef.current &&
        !supplierRef.current.contains(e.target as Node)
      )
        setShowSupplierDrop(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (productRef.current && !productRef.current.contains(e.target as Node))
        setShowProductDrop(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  // ── Barcode scanner focus management ────────────────────────────────────
  // A USB barcode scanner behaves like a keyboard: it only "types" into
  // whichever element currently has focus. Keep the product search box
  // focused by default so scanning works without clicking into it first.
  const focusProductSearch = useCallback(() => {
    productSearchInputRef.current?.focus();
  }, []);

  useEffect(() => {
    focusProductSearch();
  }, [focusProductSearch]);

  const handleProductSearchBlur = () => {
    window.setTimeout(() => {
      const active = document.activeElement;
      const isFormField =
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        active instanceof HTMLSelectElement ||
        active instanceof HTMLButtonElement;
      if (!isFormField) {
        focusProductSearch();
      }
    }, 150);
  };

  // ── Supplier actions ────────────────────────────────────────────────────────
  const selectSupplier = (s: Supplier) => {
    setSelectedSupplier(s);
    setSupplierQuery("");
    setShowSupplierDrop(false);
    setErrors((prev) => ({ ...prev, supplier: "" }));
  };

  const clearSupplier = () => {
    setSelectedSupplier(null);
    setSupplierQuery("");
    setSupplierResults([]);
    setShowSupplierDrop(false);
  };

  // ── Product search (debounced) ──────────────────────────────────────────────
  const handleProductQueryChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setProductQuery(val);
    setShowProductDrop(true);
    if (productDebounceRef.current) clearTimeout(productDebounceRef.current);
    productDebounceRef.current = setTimeout(
      () => setDebouncedProductQuery(val),
      400,
    );
  };

  const { data: accounts = [] } = useQuery<Account[]>({
    queryKey: ["accounts"],
    queryFn: async () => {
      const { data } = await axiosSecure.get("/account/all-account");
      return data?.data?.accounts || [];
    },
  });

  const { data: productResults = [], isFetching: productSearching } = useQuery<
    ProductSearchResult[]
  >({
    queryKey: ["return-product-search", debouncedProductQuery],
    queryFn: async () => {
      if (!debouncedProductQuery.trim()) return [];
      const { data } = await axiosSecure.get(
        `/sales/get-sales-products?q=${encodeURIComponent(debouncedProductQuery.trim())}&sellable=1`,
      );
      return data?.data || [];
    },
    enabled: !!debouncedProductQuery.trim(),
    staleTime: 30 * 1000,
  });

  const addProduct = (item: ProductSearchResult) => {
    const isDup = returnItems.some((r) => r.id === item._id);
    if (isDup) {
      toast.error("Product already added.");
      return;
    }

    const isVariant = item._type === "variant";
    const stock = isVariant ? (item.stockVariant ?? 0) : (item.stock ?? 0);
    const displayName = isVariant
      ? (item.variantName ?? "Unnamed")
      : (item.name ?? "Unnamed");
    const img = item.image?.[0]?.url ?? "";
    const purchasePrice = item.purchasePrice ?? 0;

    const newItem: ReturnItem = {
      id: item._id,
      displayName,
      product: isVariant ? (item.product ?? null) : item._id,
      variant: isVariant ? item._id : null,
      purchasePrice,
      availableStock: stock,
      quantity: 1,
      subtotal: purchasePrice * 1,
      image: img,
    };

    setReturnItems((prev) => [...prev, newItem]);
    setProductQuery("");
    setDebouncedProductQuery("");
    setShowProductDrop(false);
    setErrors((prev) => ({ ...prev, items: "" }));
  };

  // ── Barcode scan submit ──────────────────────────────────────────────────
  // USB scanners emit the code as fast keystrokes terminated by Enter. When
  // that happens, skip the "click a dropdown row" step entirely: hit the
  // same search API and add the matching product immediately.
  const handleProductScanSubmit = async (val: string) => {
    const query = val.trim();
    if (!query) return;

    let listInstead = false;
    setIsScanning(true);
    try {
      const { data } = await axiosSecure.get(
        `/sales/get-sales-products?q=${encodeURIComponent(query)}&sellable=1`,
      );
      const results: ProductSearchResult[] = data?.data || [];

      if (results.length === 0) {
        toast.error(`No product found for "${query}"`);
        setShowProductDrop(false);
        return;
      }

      const codeMatch = results.find((p) => p.barCode === query || p.sku === query);
      // Digits that only start some barcodes: show those items to pick from,
      // never add a near match on Enter or a scan
      if (!codeMatch && /^\d+$/.test(query)) {
        listInstead = true;
        return;
      }
      const exactMatch = codeMatch || results[0];

      addProduct(exactMatch);

      if (results.length > 1 && !exactMatch) {
        toast(`Multiple matches for "${query}" — added the closest match.`, {
          icon: "⚠️",
        });
      }
    } catch (error) {
      showApiError(error, "Barcode lookup failed. Please try again.");
    } finally {
      setIsScanning(false);
      setShowProductDrop(listInstead);
      focusProductSearch();
    }
  };

  const handleProductSearchKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
  ) => {
    if (e.key !== "Enter") return;
    e.preventDefault();

    if (productResults.length > 0 && isLikelyCode(productQuery)) {
      const exactMatch = productResults.find(
        (p) => p.barCode === productQuery || p.sku === productQuery,
      );
      if (exactMatch) {
        addProduct(exactMatch);
        return;
      }
    }

    handleProductScanSubmit(productQuery);
  };

  const updateQuantity = (id: string, rawVal: string) => {
    const qty = Math.max(1, parseInt(rawVal) || 1);
    setReturnItems((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              quantity: qty,
              subtotal: item.purchasePrice * qty,
            }
          : item,
      ),
    );
  };

  const removeItem = (id: string) => {
    setReturnItems((prev) => prev.filter((item) => item.id !== id));
  };

  // ── Totals ──────────────────────────────────────────────────────────────────
  const totalReturnAmount = returnItems.reduce(
    (sum, item) => sum + item.subtotal,
    0,
  );

  const openingDues = selectedSupplier?.openingDues ?? 0;
  const remainingDue = Math.max(0, openingDues - totalReturnAmount);

  // ── Validation ──────────────────────────────────────────────────────────────
  const validate = () => {
    const errs: Record<string, string> = {};
    if (!selectedSupplier) errs.supplier = "Please select a supplier.";
    if (returnItems.length === 0)
      errs.items = "Add at least one product to return.";
    for (const item of returnItems) {
      if (item.quantity > item.availableStock) {
        errs.items = `"${item.displayName}" — return qty (${item.quantity}) exceeds available stock (${item.availableStock}).`;
        break;
      }
      if (item.quantity < 1) {
        errs.items = `"${item.displayName}" — quantity must be at least 1.`;
        break;
      }
    }
    if (!returnDate) errs.returnDate = "Return date is required.";
    if (!cashType) errs.cashType = "Please select a refund account.";
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  // ── Submit ──────────────────────────────────────────────────────────────────
  const handleSubmit = async () => {
    if (!validate()) return;

    const payload = {
      supplier: selectedSupplier!._id,
      cashType,
      returnDate: new Date(returnDate).toISOString(),
      remarks: remarks.trim() || undefined,
      totalReturnAmount,
      products: returnItems.map((item) => ({
        product: item.product,
        variant: item.variant,
        quantity: item.quantity,
        purchasePrice: item.purchasePrice,
        subtotal: item.subtotal,
      })),
    };

    setIsLoading(true);
    try {
      await axiosSecure.post("/purchase-return", payload);
      toast.success("Purchase return created successfully!");
      clearDraft(DRAFT_KEY);
      queryClient.invalidateQueries({ queryKey: ["purchase-returns-v2"] });
      queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      queryClient.invalidateQueries({ queryKey: ["supplier"] });
      // The refund credits an account balance, so the cached account list is
      // stale the moment this succeeds.
      queryClient.invalidateQueries({ queryKey: ["accounts"] });
      // Supplier due and account balance both feed dashboard boxes.
      queryClient.invalidateQueries({
        predicate: (query) =>
          typeof query.queryKey[0] === "string" &&
          query.queryKey[0].startsWith("dashboard-"),
      });
      loadSuppliers();
      // Reset
      clearSupplier();
      setReturnItems([]);
      setReturnDate(new Date().toISOString().split("T")[0]);
      setRemarks("");
      setCashType("");
      setErrors({});
    } catch (error: any) {
      showApiError(error, "Failed to create purchase return.");
    } finally {
      setIsLoading(false);
    }
  };

  const fmt = (n: number) =>
    n.toLocaleString("en-BD", { minimumFractionDigits: 0 });

  return (
    <div className="space-y-5">
      {/* ── Section 1: Return Info ───────────────────────────────────────────── */}
      <div className="rounded-2xl border border-gray-100 dark:border-gray-800 bg-white dark:bg-gray-900">
        <div className="px-5 py-3.5 border-b border-gray-100 dark:border-gray-800 rounded-t-2xl">
          <p className="text-xs font-semibold text-gray-400 dark:text-gray-500 uppercase tracking-widest">
            Return Info
          </p>
        </div>

        <div className="p-5 space-y-4">
          {/* Row 1: Supplier + Date side by side */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {/* Supplier search */}
            <div ref={supplierRef} className="relative">
              <Label>
                Supplier <span className="text-red-500">*</span>
              </Label>
              {/* Trigger: shows the chosen supplier; the search lives in the dropdown */}
              <div
                role="combobox"
                tabIndex={0}
                aria-expanded={showSupplierDrop}
                aria-controls="supplier-listbox"
                onClick={() => openSupplierDrop(!showSupplierDrop)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") {
                    e.preventDefault();
                    openSupplierDrop(true);
                  }
                }}
                className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-sm outline-none transition-all duration-200 focus:ring-2 ${
                  errors.supplier
                    ? "border-red-400 focus:ring-red-400/20"
                    : showSupplierDrop
                      ? "border-accent-500 bg-white ring-2 ring-accent-500/20 dark:bg-gray-900"
                      : selectedSupplier
                        ? "border-accent-400 bg-accent-50/30 focus:ring-accent-500/20 dark:bg-accent-500/5"
                        : "border-gray-200 bg-gray-50 hover:border-accent-400 focus:ring-accent-500/20 dark:border-gray-700 dark:bg-gray-800"
                }`}
              >
                {selectedSupplier ? (
                  <>
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-100 text-[11px] font-semibold uppercase text-accent-700 dark:bg-accent-500/15 dark:text-accent-400">
                      {selectedSupplier.supplierName?.charAt(0) || "?"}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium text-gray-800 dark:text-white">
                      {selectedSupplier.supplierName}
                    </span>
                  </>
                ) : (
                  <span className="flex-1 truncate py-0.5 text-gray-400">Select supplier</span>
                )}
                {selectedSupplier && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      clearSupplier();
                    }}
                    aria-label="Clear supplier"
                    className="rounded-md p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-red-500 dark:hover:bg-white/5"
                  >
                    <FaTimes className="size-3" />
                  </button>
                )}
                <FaChevronDown
                  className={`size-3 shrink-0 text-gray-400 transition-transform duration-200 ${showSupplierDrop ? "rotate-180 text-accent-500" : ""}`}
                />
              </div>
              {errors.supplier && (
                <p className="text-red-500 text-xs mt-1">{errors.supplier}</p>
              )}

              {showSupplierDrop && (
                <div className="absolute z-[9999] mt-1.5 w-full overflow-hidden rounded-xl border border-gray-200 bg-white shadow-xl dark:border-gray-700 dark:bg-gray-900">
                  <div className="border-b border-gray-100 p-2 dark:border-gray-800">
                    <div className="relative">
                      <FaSearch className="pointer-events-none absolute left-3 top-1/2 size-3 -translate-y-1/2 text-gray-400" />
                      <input
                        ref={supplierSearchRef}
                        type="text"
                        value={supplierQuery}
                        onChange={(e) => setSupplierQuery(e.target.value)}
                        onKeyDown={onSupplierKeyDown}
                        placeholder="Search name, ID or phone..."
                        autoComplete="off"
                        aria-label="Search suppliers"
                        className="w-full rounded-lg border border-gray-200 bg-gray-50 py-2 pl-8 pr-8 text-base md:text-sm text-gray-800 outline-none transition-all placeholder:text-gray-400 focus:border-accent-500 focus:ring-1 focus:ring-accent-500/20 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                      />
                      {supplierQuery && (
                        <button
                          type="button"
                          onClick={() => {
                            setSupplierQuery("");
                            supplierSearchRef.current?.focus();
                          }}
                          aria-label="Clear search"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 transition-colors hover:text-red-500"
                        >
                          <FaTimes className="size-3" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-between px-3 pt-2 text-[11px] font-medium uppercase tracking-wide text-gray-400">
                    <span>Suppliers</span>
                    <span>{supplierResults.length}</span>
                  </div>
                  <div ref={supplierListRef} id="supplier-listbox" role="listbox" className="max-h-64 overflow-y-auto p-1">
                    {supplierResults.length === 0 ? (
                      <div className="px-4 py-6 text-center">
                        <p className="text-sm font-medium text-gray-600 dark:text-gray-300">
                          {allSuppliers.length === 0 ? "No suppliers yet" : "No supplier found"}
                        </p>
                        <p className="mt-0.5 text-xs text-gray-400">
                          {allSuppliers.length === 0
                            ? "Add a supplier first, then come back to this return."
                            : "Try another name, supplier ID or phone number."}
                        </p>
                      </div>
                    ) : (
                      supplierResults.map((s, i) => {
                        const selected = selectedSupplier?._id === s._id;
                        return (
                          <button
                            key={s._id}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            data-index={i}
                            onMouseEnter={() => setActiveSupplier(i)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              selectSupplier(s);
                            }}
                            className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors ${
                              i === activeSupplier ? "bg-accent-50 dark:bg-accent-500/10" : "hover:bg-gray-50 dark:hover:bg-white/5"
                            }`}
                          >
                            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent-100 text-xs font-semibold uppercase text-accent-700 dark:bg-accent-500/15 dark:text-accent-400">
                              {s.supplierName?.charAt(0) || "?"}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium text-gray-800 dark:text-white">
                                {s.supplierName}
                              </span>
                              <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-gray-400">
                                {s.supplierId && <span className="font-mono">{s.supplierId}</span>}
                                {s.mobile && <span>{s.mobile}</span>}
                              </span>
                            </span>
                            {s.openingDues > 0 ? (
                              <span className="shrink-0 rounded-full bg-error-50 px-2 py-0.5 text-[11px] font-semibold text-error-600 dark:bg-error-500/15 dark:text-error-400">
                                Due ৳{fmt(s.openingDues)}
                              </span>
                            ) : (
                              <span className="shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-500 dark:bg-white/5 dark:text-gray-400">
                                No due
                              </span>
                            )}
                            {selected && <FaCheck className="size-3 shrink-0 text-accent-600 dark:text-accent-400" />}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Return Date */}
            <div className="relative z-[9999]">
              <DatePicker
                label="Return Date *"
                id="return-date"
                defaultDate={returnDate}
                // @ts-ignore
                onChange={(d) => setReturnDate(d)}
              />
              {errors.returnDate && (
                <p className="text-red-500 text-xs mt-1">{errors.returnDate}</p>
              )}
            </div>

            {/* Refund Account — the full return value is credited here */}
            <div>
              <Label>
                Refund Account <span className="text-red-500">*</span>
              </Label>
              <SearchableSelect
                options={accounts.map((a) => ({ value: a._id, label: a.name }))}
                value={cashType}
                onChange={(val) => {
                  setCashType(val);
                  setErrors((prev) => ({ ...prev, cashType: "" }));
                }}
                placeholder={
                  accounts.length === 0 ? "Loading..." : "Select account"
                }
                searchPlaceholder="Search account..."
                hasError={!!errors.cashType}
              />
              {errors.cashType && (
                <p className="text-red-500 text-xs mt-1">{errors.cashType}</p>
              )}
            </div>
          </div>

          {/* Row 2: Remarks full width */}
          <div>
            <Label>Remarks</Label>
            <textarea
              rows={3}
              placeholder="Optional notes…"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              className="w-full px-3.5 py-2.5 text-base md:text-sm rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-800 dark:text-white outline-none focus:bg-white dark:focus:bg-gray-900 focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20 transition-all placeholder:text-gray-400 resize-y"
            />
          </div>
        </div>

        {/* Supplier due preview — shown after supplier selected */}
        {selectedSupplier && (
          <div className="mx-5 mb-5 rounded-xl border border-gray-100 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/40 overflow-hidden">
            <div className="grid grid-cols-3 divide-x divide-gray-100 dark:divide-gray-700 max-md:gap-1">
              <div className="px-2 md:px-4 py-3">
                <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">
                  Opening Due
                </p>
                <p className="text-sm font-bold text-red-500 tabular-nums">
                  ৳{fmt(openingDues)}
                </p>
              </div>
              <div className="px-2 md:px-4 py-3">
                <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">
                  Total Return
                </p>
                <p className="text-sm font-bold text-orange-500 tabular-nums">
                  ৳{fmt(totalReturnAmount)}
                </p>
              </div>
              <div className="px-2 md:px-4 py-3">
                <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">
                  Remaining Due
                </p>
                <p
                  className={`text-sm font-bold tabular-nums ${
                    remainingDue > 0
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-green-600 dark:text-green-400"
                  }`}
                >
                  ৳{fmt(remainingDue)}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ── Section 2: Product Search + Return Table ─────────────────────────── */}
      <div className="rounded-2xl border border-gray-100 dark:border-gray-800 bg-white dark:bg-gray-900 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between">
          <p className="text-xs font-semibold text-gray-400 dark:text-gray-500 uppercase tracking-widest">
            Return Products
          </p>
          {returnItems.length > 0 && (
            <span className="text-xs font-medium text-accent-600 dark:text-accent-400 bg-accent-50 dark:bg-accent-500/10 px-2.5 py-0.5 rounded-full">
              {returnItems.length} item{returnItems.length !== 1 ? "s" : ""}
            </span>
          )}
        </div>

        {/* Search bar */}
        <div
          ref={productRef}
          className="relative px-5 py-4 border-b border-gray-50 dark:border-gray-800/60"
        >
          <div className="relative">
            <button
              type="button"
              onClick={focusProductSearch}
              title="Click to resume scanning"
              aria-label="Resume scanning"
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-accent-500 transition-colors"
            >
              <MdOutlineQrCodeScanner size={14} />
            </button>
            <input
              ref={productSearchInputRef}
              type="text"
              value={productQuery}
              onChange={handleProductQueryChange}
              onFocus={() => productQuery.trim() && setShowProductDrop(true)}
              onBlur={handleProductSearchBlur}
              onKeyDown={handleProductSearchKeyDown}
              disabled={isScanning}
              placeholder="Scan barcode or search by product/variant name…"
              autoComplete="off"
              className="w-full pl-10 pr-10 py-2.5 text-base md:text-sm rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-800 dark:text-white placeholder:text-gray-400 outline-none focus:bg-white dark:focus:bg-gray-900 focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20 transition-all duration-200"
            />
            {productSearching ? (
              <FaSpinner className="absolute right-3.5 top-1/2 -translate-y-1/2 text-accent-500 size-3.5 animate-spin" />
            ) : productQuery ? (
              <button
                type="button"
                onClick={() => {
                  setProductQuery("");
                  setDebouncedProductQuery("");
                  setShowProductDrop(false);
                }}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-red-500 transition-colors"
              >
                <FaTimes className="size-3" />
              </button>
            ) : null}
          </div>

          {/* Product dropdown */}
          {showProductDrop && productQuery.trim() && (
            <div className="absolute z-50 left-5 right-5 mt-1.5 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-xl overflow-hidden">
              {productSearching ? (
                <div className="flex items-center gap-3 px-4 py-4 text-sm text-gray-400">
                  <FaSpinner className="animate-spin text-accent-500 size-4 shrink-0" />
                  <span>Searching…</span>
                </div>
              ) : productResults.length > 0 ? (
                <div className="max-h-64 overflow-y-auto divide-y divide-gray-50 dark:divide-gray-800">
                  {productResults.map((item) => {
                    const isVariant = item._type === "variant";
                    const displayName = isVariant
                      ? (item.variantName ?? "Unnamed")
                      : (item.name ?? "Unnamed");
                    const stock = isVariant
                      ? (item.stockVariant ?? 0)
                      : (item.stock ?? 0);
                    const img = item.image?.[0]?.url ?? "";
                    const alreadyAdded = returnItems.some(
                      (r) => r.id === item._id,
                    );

                    return (
                      <button
                        key={item._id}
                        type="button"
                        disabled={alreadyAdded || stock === 0}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          addProduct(item);
                        }}
                        className={`w-full flex items-center gap-3 px-4 py-3 text-left transition-colors ${
                          alreadyAdded || stock === 0
                            ? "opacity-40 cursor-not-allowed bg-gray-50 dark:bg-gray-800/50"
                            : "hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer"
                        }`}
                      >
                        {img ? (
                          <img
                            src={img}
                            alt={displayName}
                            className="size-9 rounded-lg object-cover shrink-0 border border-gray-100 dark:border-gray-700"
                          />
                        ) : (
                          <div className="size-9 rounded-lg bg-gray-100 dark:bg-gray-800 flex items-center justify-center shrink-0">
                            <FaBoxOpen className="size-3.5 text-gray-300 dark:text-gray-600" />
                          </div>
                        )}
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-gray-800 dark:text-white truncate">
                            {displayName}
                          </p>
                          <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                            {item.barCode && (
                              <span className="text-[11px] text-gray-400 font-mono">
                                #{item.barCode}
                              </span>
                            )}
                            {item.size && item.size !== "N/A" && (
                              <span className="text-[11px] text-gray-400 bg-gray-100 dark:bg-gray-700 px-1.5 py-0.5 rounded">
                                {item.size}
                              </span>
                            )}
                            {item.color && item.color !== "N/A" && (
                              <span className="text-[11px] text-gray-400 bg-gray-100 dark:bg-gray-700 px-1.5 py-0.5 rounded">
                                {item.color}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-sm font-semibold text-accent-600 dark:text-accent-400 tabular-nums">
                            ৳{item.purchasePrice ?? 0}
                          </p>
                          <p
                            className={`text-[11px] mt-0.5 ${
                              stock === 0 ? "text-red-400" : "text-gray-400"
                            }`}
                          >
                            Stock: {stock}
                            {stock === 0 && " (Out)"}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : debouncedProductQuery.trim() && !productSearching ? (
                <div className="flex flex-col items-center gap-2 px-4 py-8 text-gray-400">
                  <FaBoxOpen className="size-7 opacity-40" />
                  <p className="text-sm">
                    No products found for "{debouncedProductQuery}"
                  </p>
                </div>
              ) : null}
            </div>
          )}
        </div>

        {/* Error */}
        {errors.items && (
          <div className="mx-5 mt-4 px-4 py-3 bg-red-50 dark:bg-red-500/10 border border-red-100 dark:border-red-500/20 rounded-xl text-red-600 dark:text-red-400 text-sm">
            {errors.items}
          </div>
        )}

        {/* Return items table */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-200 text-sm">
            <thead>
              <tr className="bg-gray-50/80 dark:bg-gray-800/50 border-b border-gray-100 dark:border-gray-800">
                {[
                  "#",
                  "Product / Variant",
                  "Purchase Price",
                  "Available Stock",
                  "Return Qty",
                  "Subtotal",
                  "",
                ].map((h, i) => (
                  <th
                    key={i}
                    className="px-3 py-2.5 text-left text-[10px] font-semibold text-gray-400 dark:text-gray-500 uppercase tracking-wider whitespace-nowrap"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50 dark:divide-gray-800/60">
              {returnItems.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-14 text-center">
                    <div className="flex flex-col items-center gap-2.5 text-gray-300 dark:text-gray-600">
                      <FaBoxOpen className="size-10" />
                      <p className="text-sm text-gray-400 dark:text-gray-500">
                        Search and add products to return above
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                returnItems.map((item, idx) => {
                  const isOverStock = item.quantity > item.availableStock;

                  return (
                    <tr
                      key={item.id}
                      className="group hover:bg-gray-50/50 dark:hover:bg-gray-800/20 transition-colors"
                    >
                      {/* # */}
                      <td className="px-3 py-3 w-8">
                        <span className="text-[11px] text-gray-400 font-medium tabular-nums">
                          {idx + 1}
                        </span>
                      </td>

                      {/* Product name + image */}
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2">
                          {item.image ? (
                            <img
                              src={item.image}
                              alt={item.displayName}
                              className="size-8 rounded-lg object-cover shrink-0 border border-gray-100 dark:border-gray-700"
                            />
                          ) : (
                            <div className="size-8 rounded-lg bg-gray-100 dark:bg-gray-800 flex items-center justify-center shrink-0">
                              <FaBoxOpen className="size-3 text-gray-300 dark:text-gray-600" />
                            </div>
                          )}
                          <span className="text-xs font-medium text-gray-800 dark:text-white">
                            {item.displayName}
                          </span>
                        </div>
                      </td>

                      {/* Purchase price */}
                      <td className="px-3 py-3">
                        <span className="text-xs font-semibold text-gray-700 dark:text-gray-300 tabular-nums">
                          ৳{fmt(item.purchasePrice)}
                        </span>
                      </td>

                      {/* Available stock */}
                      <td className="px-3 py-3">
                        <span
                          className={`text-xs font-semibold tabular-nums ${
                            item.availableStock === 0
                              ? "text-red-500"
                              : "text-gray-700 dark:text-gray-300"
                          }`}
                        >
                          {item.availableStock}
                        </span>
                      </td>

                      {/* Return quantity input */}
                      <td className="px-3 py-3">
                        <input
                          type="number"
                          min={1}
                          max={item.availableStock}
                          value={item.quantity}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) =>
                            updateQuantity(item.id, e.target.value)
                          }
                          className={`w-20 text-center text-base md:text-xs font-semibold h-8 rounded-lg border px-2 outline-none focus:ring-2 transition-all tabular-nums ${
                            isOverStock
                              ? "border-red-400 focus:ring-red-400/20 bg-red-50 dark:bg-red-500/10 text-red-600"
                              : "border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-800 dark:text-white focus:ring-accent-500/20 focus:border-accent-500"
                          }`}
                        />
                        {isOverStock && (
                          <p className="text-[10px] text-red-500 mt-0.5 whitespace-nowrap">
                            Max {item.availableStock}
                          </p>
                        )}
                      </td>

                      {/* Subtotal */}
                      <td className="px-3 py-3">
                        <span className="text-xs font-bold text-gray-800 dark:text-white tabular-nums">
                          ৳{fmt(item.subtotal)}
                        </span>
                      </td>

                      {/* Remove */}
                      <td className="px-3 py-3">
                        <button
                          type="button"
                          onClick={() => removeItem(item.id)}
                          aria-label="Remove item"
                          className="shine size-8 flex items-center justify-center rounded bg-error-50 text-error-600 hover:bg-error-100 dark:bg-error-500/15 dark:text-error-400 dark:hover:bg-error-500/25 transition-all active:scale-90"
                        >
                          <MdDelete className="size-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Section 3: Return Summary ─────────────────────────────────────────── */}
      {returnItems.length > 0 && (
        <div className="rounded-2xl border border-gray-100 dark:border-gray-800 bg-white dark:bg-gray-900 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-gray-100 dark:border-gray-800">
            <p className="text-xs font-semibold text-gray-400 dark:text-gray-500 uppercase tracking-widest">
              Return Summary
            </p>
          </div>
          <div className="p-5">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              {/* Per-item breakdown */}
              {returnItems.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl bg-gray-50 dark:bg-gray-800/50 px-4 py-3 space-y-1"
                >
                  <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider truncate">
                    {item.displayName}
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">
                    ৳{fmt(item.purchasePrice)} × {item.quantity}
                  </p>
                  <p className="text-base font-bold text-gray-800 dark:text-white tabular-nums">
                    ৳{fmt(item.subtotal)}
                  </p>
                </div>
              ))}

              {/* Total return amount */}
              <div className="rounded-xl bg-orange-50 dark:bg-orange-500/10 px-4 py-3 space-y-1 border border-orange-100 dark:border-orange-500/20">
                <p className="text-[10px] font-semibold text-orange-500 uppercase tracking-wider">
                  Total Return Amount
                </p>
                <p className="text-xl font-bold text-orange-600 dark:text-orange-400 tabular-nums">
                  ৳{fmt(totalReturnAmount)}
                </p>
              </div>
            </div>

            {/* Supplier due change — only when supplier selected */}
            {selectedSupplier && (
              <div className="mt-4 rounded-xl border border-gray-100 dark:border-gray-700 overflow-hidden">
                <div className="px-4 py-2.5 bg-gray-50 dark:bg-gray-800/40 border-b border-gray-100 dark:border-gray-700">
                  <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
                    Supplier Due Impact — {selectedSupplier.supplierName}
                  </p>
                </div>
                <div className="grid grid-cols-3 divide-x divide-gray-100 dark:divide-gray-700 max-md:gap-1">
                  <div className="px-2 md:px-4 py-3">
                    <p className="text-[10px] text-gray-400 mb-1">
                      Current Due
                    </p>
                    <p className="text-sm font-bold text-red-500 tabular-nums">
                      ৳{fmt(openingDues)}
                    </p>
                  </div>
                  <div className="px-2 md:px-4 py-3">
                    <p className="text-[10px] text-gray-400 mb-1">Deducting</p>
                    <p className="text-sm font-bold text-orange-500 tabular-nums">
                      − ৳{fmt(totalReturnAmount)}
                    </p>
                  </div>
                  <div className="px-2 md:px-4 py-3">
                    <p className="text-[10px] text-gray-400 mb-1">
                      After Return
                    </p>
                    <p
                      className={`text-sm font-bold tabular-nums ${
                        remainingDue > 0
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-green-600 dark:text-green-400"
                      }`}
                    >
                      ৳{fmt(remainingDue)}
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Submit ────────────────────────────────────────────────────────────── */}
      <MobileActionBar>
<div className="flex items-center justify-end gap-3 pt-1">
        <Button
          onClick={handleSubmit}
          disabled={isLoading}
            className="!bg-accent-500 hover:!bg-accent-600 !text-white px-8 py-3 rounded-xl font-semibold text-sm transition-all disabled:opacity-60 min-w-52"
        >
          {isLoading ? (
            <span className="flex items-center justify-center gap-2">
              <span className="size-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              Submitting…
            </span>
          ) : (
            "Submit Purchase Return"
          )}
        </Button>
      </div>
</MobileActionBar>
    </div>
  );
};

export default PurchaseReturnForm;
