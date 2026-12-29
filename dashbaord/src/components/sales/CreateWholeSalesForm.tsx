import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import type { IconType } from "react-icons";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { IoPersonAddSharp } from "react-icons/io5";
import {
    FaCartPlus,
    FaTimes,
    FaUserTie,
    FaFileInvoiceDollar,
    FaCheckCircle,
    FaRegClock,
    FaRegEdit,
} from "react-icons/fa";
import {
    MdOutlineQrCodeScanner,
    MdDelete,
    MdSms,
    MdOutlineStickyNote2,
} from "react-icons/md";
import Input from "../form/input/InputField";
import axiosSecure from "../../hooks/useAxiosSecure";
import toast from "react-hot-toast";
import { Modal } from "../ui/modal";
import DatePicker from "../form/date-picker";
import useDebouncedCallback from "../../hooks/useDebouncedCallback";
import { invalidateStockQueries } from "../../utils/invalidateStock";
import QuickCreateCustomerModal from "../customer/QuickCreateCustomerModal";
import AccountSelect from "./AccountSelect";
import SalesEmptyState from "./SalesEmptyState";
import PickerSelect from "./PickerSelect";
// Aliased: this file already has a local clearDraft() that resets the item
// entry panel, which is a different thing from the persisted form draft.
import {
    useFormDraft,
    loadDraft,
    clearDraft as clearStoredDraft,
} from "../../hooks/useFormDraft";
import { useSaleDiscount, clampTyped } from "../../hooks/useSaleDiscount";
import { showApiError } from "../../utils/apiError";

// The subset of the form worth surviving a reload: what the user typed or
// picked. Fetched lists, the draft item panel and open/closed UI state are
// deliberately excluded.
interface SalesDraft {
    [key: string]: unknown;
    date: string;
    selectedCustomerId: string | null;
    customerName: string;
    mobile: string;
    email: string;
    address: string;
    tableProducts: any[];
    discount: string;
    vat: string;
    delivery: string;
    labour: string;
    lessTaka: string;
    paid: string;
    salesman: string;
    remarks: string;
}
// Matches the backend's isLikelyCode check (sales.controller.js) — a scanned
// barcode/SKU/QR value is a plain alphanumeric code, not a free-text name search.
const isLikelyCode = (val: string) => /^[0-9A-Za-z\-_.]{4,}$/.test(val.trim());

// Units per group/pack, e.g. a "Packet" of 6. Falls back to the legacy Dozen
// guess for records saved before groupUnitQuantity existed; 1 means loose units.
const packSizeOf = (product: { groupUnitQuantity?: number; groupUnit?: string } | null): number =>
    product?.groupUnitQuantity || (product?.groupUnit === "Dozen" ? 12 : 1);

// Final quantity = (packs x pack size) + loose units.
const totalUnits = (row: { qty?: number; groupQty?: number; groupUnitQuantity?: number }): number =>
    (row.qty || 0) + (row.groupQty || 0) * (row.groupUnitQuantity || 1);

interface Customer {
    id: string;
    fullName: string;
    mobileNumber: string;
    emailAddress?: string;
    presentAddress?: string;
    openingDues?: number;
    customerType?: { customerType?: string };
    regularDiscountPercent?: number;
    dueLimit?: number;
}

interface Employee {
    _id: string;
    fullName: string;
    employeeId: string;
    designation?: {
        _id: string;
        name: string;
    };
}

const invoiceStatuses = ["Complete", "Pending", "Draft"];
const invoiceStatusMeta: Record<string, { icon: IconType; tone: string }> = {
    Complete: {
        icon: FaCheckCircle,
        tone: "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400",
    },
    Pending: {
        icon: FaRegClock,
        tone: "bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400",
    },
    Draft: {
        icon: FaRegEdit,
        tone: "bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-300",
    },
};
const inputCls =
    "border border-gray-300 dark:border-gray-600 rounded-md text-xs h-7 px-2 bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white outline-none w-full box-border transition-colors focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20";
const readonlyInputCls =
    "border border-gray-200 dark:border-gray-700 rounded-md text-xs h-7 px-2 bg-gray-50 dark:bg-gray-700 outline-none w-full box-border text-gray-700 dark:text-gray-200 font-semibold";
// Summary-column row heights, matched to the client's reference POS: the two
// money totals get a taller 55px row, everything else a 43px row. The input
// fills the row (the parent selector beats the inputs' own h-7).
const rightRowHeight = {
  md: "h-[43px] [&>input]:text-sm",
  lg: "h-[55px] [&>input]:text-lg [&>input]:font-bold",
} as const;
const rightRowCls = "flex items-stretch gap-2 mb-1 flex-shrink-0 [&>input]:h-full";
const rightLabelCls =
  "text-[11px] font-bold uppercase w-28 flex-shrink-0 tracking-wide flex items-center";
function RightRow({
  label,
  children,
  emphasis,
  size = "md",
}: {
  label: string;
  children: React.ReactNode;
  emphasis?: boolean;
  size?: keyof typeof rightRowHeight;
}) {
  return (
    <div className={`${rightRowCls} ${rightRowHeight[size]}`}>
      <span
        className={`${rightLabelCls} ${emphasis ? "text-accent-700" : "text-gray-500 dark:text-gray-400"}`}
      >
        {label}
      </span>
      {children}
    </div>
  );
}

interface EditSale {
    salesType?: string;
    _id: string;
    invoiceNumber?: string;
    date?: string;
    deliveryDate?: string;
    customerType?: any;
    searchItem?: any[];
    salesMen?: { _id?: string } | string | null;
    discountPercent?: number;
    vatPercent?: number;
    deliveryCost?: number;
    labourCost?: number;
    lessTaka?: number;
    customerAdvancePaymentAdjust?: number;
    paid?: number;
    previousDue?: number;
    invoiceStatus?: string;
    remark?: string;
    sendSms?: boolean;
    paymentMethod?: {
        singlePayment?: { amount?: number; paymentTo?: { _id?: string } | string; remark?: string } | null;
        multiplePayment?: { amount?: number; paymentTo?: { _id?: string } | string; remark?: string }[];
    };
}

export default function CreateWholeSalesForm({
    editSale,
    onUpdated,
    orderMode = false,
    header,
}: {
    editSale?: EditSale;
    onUpdated?: () => void;
    // Sale-order mode: the sale is saved as a pending order (stock is not
    // deducted server-side until it's completed) and marked as a wholesaleorder.
    orderMode?: boolean;
    // Page header (breadcrumb + list button). It sits at the top of the main
    // column, so the summary column runs the full height beside it.
    header?: React.ReactNode;
} = {}) {
    const isEdit = !!editSale;
    // Only sale orders carry a delivery date (editing one too)
    const showDeliveryDate = orderMode || /order$/.test(editSale?.salesType ?? "");
    const queryClient = useQueryClient();
    const navigate = useNavigate();
    // Drafts are kept per mode so a wholesale sale and a wholesale order do
    // not overwrite each other. Edit mode never persists — the form is seeded
    // from a saved sale there, and a stale draft would silently replace it.
    const draftKey = orderMode ? "whole-order" : "whole-sale";
    const draftEnabled = !isEdit;
    const draft = draftEnabled ? loadDraft<SalesDraft>(draftKey) : null;

    const [date, setDate] = useState(
        () => draft?.date || new Date().toISOString().split("T")[0],
    );
    const [deliveryDate, setDeliveryDate] = useState("");
    const [customerList, setCustomerList] = useState<Customer[]>([]);
    const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(draft?.selectedCustomerId ?? null);
    const [customerName, setCustomerName] = useState(draft?.customerName || "");
    const [mobile, setMobile] = useState(draft?.mobile || "");
    const [email, setEmail] = useState(draft?.email || "");
    const [address, setAddress] = useState(draft?.address || "");
    const [customerDropdownOpen, setCustomerDropdownOpen] = useState(false);
    const [customerSearch, setCustomerSearch] = useState("");
    const customerDropdownRef = useRef<HTMLDivElement>(null);
    const [showMultiplePayModal, setShowMultiplePayModal] = useState(false);
    const [showCreateCustomerModal, setShowCreateCustomerModal] = useState(false);
    const [searchQuery, setSearchQuery] = useState("");
    const [showDropdown, setShowDropdown] = useState(false);
    const [searchResults, setSearchResults] = useState<any[]>([]);
    // A search request is in flight; only the newest one may update the list
    const [isSearchLoading, setIsSearchLoading] = useState(false);
    const searchRequestRef = useRef(0);
    const [draftProduct, setDraftProduct] = useState<any>(null);
    const [draftGroupQty, setDraftGroupQty] = useState("");
    const [draftQty, setDraftQty] = useState("");
    const [draftPrice, setDraftPrice] = useState("");
    const [tableProducts, setTableProducts] = useState<any[]>(draft?.tableProducts || []);
    // Marks the row just added so it can play the row-in animation, then
    // clears so the animation does not replay on later re-renders.
    const [newRowId, setNewRowId] = useState<string | null>(null);
    const [discount, setDiscount] = useState(draft?.discount || "");
    const [vat, setVat] = useState(draft?.vat || "");
    const [delivery, setDelivery] = useState(draft?.delivery || "");
    const [labour, setLabour] = useState(draft?.labour || "");
    const [lessTaka, setLessTaka] = useState(draft?.lessTaka || "");
    const [customerAdvance, setCustomerAdvance] = useState(false);
    const [customerAdvanceAmount, setCustomerAdvanceAmount] = useState(0);
    const [paid, setPaid] = useState(draft?.paid || "");
    const [prevDues, setPrevDues] = useState(0);
    // 0 = no limit configured for this customer, so no ceiling is enforced.
    const [dueLimit, setDueLimit] = useState(0);
    // The logged-in seller's max allowed discount %. 0 = no limit (mirrors dueLimit).
    const [discountLimit, setDiscountLimit] = useState(0);
    const [employeeList, setEmployeeList] = useState<Employee[]>([]);
    const [salesman, setSalesman] = useState(draft?.salesman || "");
    const [invoiceStatus, setInvoiceStatus] = useState(
        orderMode ? "Pending" : "Complete",
    );
    const [remarks, setRemarks] = useState(draft?.remarks || "");
    const [sendSms, setSendSms] = useState(true);
    const [paymentType, setPaymentType] = useState<"single" | "multiple">("single");
    const [singlePayment, setSinglePayment] = useState({ amount: "", paymentTo: "", remark: "" });
    const [multiplePayments, setMultiplePayments] = useState([{ amount: "", paymentTo: "", remark: "" }]);
    const [tempMultiplePayments, setTempMultiplePayments] = useState([{ amount: "", paymentTo: "", remark: "" }]);
    const [accountList, setAccountList] = useState<{ _id: string; name: string; balance?: number }[]>([]);
    const [multiPayError, setMultiPayError] = useState("");

    // Mirror the in-progress sale to sessionStorage so a reload does not lose it.
    useFormDraft<SalesDraft>(
        draftKey,
        {
            date,
            selectedCustomerId,
            customerName,
            mobile,
            email,
            address,
            tableProducts,
            discount,
            vat,
            delivery,
            labour,
            lessTaka,
            paid,
            salesman,
            remarks,
        },
        draftEnabled,
    );
    // Cash account, remembered so resetForm can restore it as the payment default.
    const defaultAccountId = useRef("");
    const dropdownRef = useRef<HTMLDivElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);
    const qtyInputRef = useRef<HTMLInputElement>(null);
    const [isScanning, setIsScanning] = useState(false);
    const [isSaving, setIsSaving] = useState(false);

    useEffect(() => {
        axiosSecure
            .get("/customer/get-customers")
            .then((res) => setCustomerList(res?.data?.data?.customers || []))
            .catch((error) => showApiError(error, "Failed to load customers."));
    }, []);

    // Load the logged-in seller's discount ceiling. getme returns the full user,
    // so discountLimit comes with it.
    useEffect(() => {
        axiosSecure
            .get("/auth/getme")
            .then((res) => {
                setDiscountLimit(Number(res?.data?.data?.discountLimit || 0));
            })
            .catch(() => {
                // Non-fatal: leaving limit at 0 (no ceiling) keeps the POS usable.
            });
    }, []);

    useEffect(() => {
        axiosSecure
            .get("/employee/get-employee")
            .then((res) => {
                const allEmployees: Employee[] = res?.data?.data?.employees || [];
                const salesEmployees = allEmployees.filter((emp) =>
                    emp?.designation?.name?.toLowerCase().includes("sales")
                );
                setEmployeeList(salesEmployees);
            })
            .catch((error) => showApiError(error, "Failed to load employees."));
        axiosSecure
            .get("/account/all-account")
            .then((res) => {
                const accounts = res?.data?.data?.accounts || [];
                setAccountList(accounts);
                const cashAccount = accounts.find((a: any) => a.name.toLowerCase().includes("cash"));
                if (cashAccount) {
                    defaultAccountId.current = cashAccount._id;
                    setSinglePayment((prev) => ({ ...prev, paymentTo: cashAccount._id }));
                }
            })
            .catch((error) => showApiError(error, "Failed to load accounts."));
    }, []);

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
                setShowDropdown(false);
            }
            if (customerDropdownRef.current && !customerDropdownRef.current.contains(e.target as Node)) {
                setCustomerDropdownOpen(false);
            }
        };
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, []);

    // ── Barcode scanner focus management ────────────────────────────────────
    // A USB barcode scanner behaves like a keyboard: it only "types" into
    // whichever element currently has focus. Keep the search box focused by
    // default so scanning works without the cashier clicking into it first.
    const focusSearchInput = useCallback(() => {
        searchInputRef.current?.focus();
    }, []);

    useEffect(() => {
        focusSearchInput();
    }, [focusSearchInput]);

    const handleSearchBlur = () => {
        // Only auto-restore focus if the user didn't intentionally focus another
        // form control (typing a name, entering qty, clicking Add, etc.) —
        // otherwise this would make every other field on the page unusable.
        window.setTimeout(() => {
            const active = document.activeElement;
            const isFormField =
                active instanceof HTMLInputElement ||
                active instanceof HTMLTextAreaElement ||
                active instanceof HTMLSelectElement ||
                active instanceof HTMLButtonElement;
            if (!isFormField) {
                focusSearchInput();
            }
        }, 150);
    };

    // Walking is the default customer for a counter sale.
    const [isWalking, setIsWalking] = useState(true);

    // Auto-sync single pay amount with PAID field
    useEffect(() => {
        if (paymentType === "single") {
            setSinglePayment((prev) => ({ ...prev, amount: paid }));
        }
    }, [paid, paymentType]);

    const handleWalkingSelect = () => {
        setIsWalking(true);
        setSelectedCustomerId(null);
        setCustomerName("");
        setMobile("");
        setEmail("");
        setAddress("");
        setPrevDues(0);
        setDueLimit(0);
        setDiscount("");
        setCustomerDropdownOpen(false);
        setCustomerSearch("");
    };

    const handleCustomerSelect = (customer: Customer) => {
        setIsWalking(false);
        setSelectedCustomerId(customer.id);
        setCustomerName(customer.fullName);
        setMobile(customer.mobileNumber);
        setEmail(customer.emailAddress || "");
        setAddress(customer.presentAddress || "");
        setPrevDues(customer.openingDues ?? 0);
        setDueLimit(customer.dueLimit ?? 0);
        setDiscount(customer.regularDiscountPercent?.toString() || "");
        setCustomerDropdownOpen(false);
        setCustomerSearch("");
    };

    const listedCustomers = customerList?.filter(
        (c) => c.customerType?.customerType?.toLowerCase() !== "walking"
    );

    const filterCustomers = (list: Customer[]) =>
        list.filter(
            (c) =>
                c.fullName.toLowerCase().includes(customerSearch.toLowerCase()) ||
                c.mobileNumber.includes(customerSearch)
        );

    const handleCustomerAdvanceToggle = async (checked: boolean) => {
        setCustomerAdvance(checked);
        console.log("CAA toggle | checked:", checked, "| selectedCustomerId:", selectedCustomerId);
        if (checked && selectedCustomerId) {
            try {
                const res = await axiosSecure.get(`/customer/get-customer-advance-payment-reviced?customer=${selectedCustomerId}`);
                console.log("CAA API response:", res.data);
                const balance = res.data.data?.customerAdvancePayment?.balance;
                console.log("balance value:", balance);
                setCustomerAdvanceAmount(balance || 0);
            } catch (err) {
                console.error("CAA fetch error:", err);
                showApiError(err, "Failed to load advance payment.");
                setCustomerAdvanceAmount(0);
            }
        } else {
            setCustomerAdvanceAmount(0);
        }
    };

    // Prefill every input from the sale being edited. Totals stay derived, so
    // only the raw inputs are seeded here. The stored item quantity is the
    // pack-expanded total, so the loose qty is recovered by subtracting the
    // groups back out.
    useEffect(() => {
        if (!editSale) return;
        const s = editSale;

        if (s.date) setDate(new Date(s.date).toISOString().split("T")[0]);
        if (s.deliveryDate)
          setDeliveryDate(new Date(s.deliveryDate).toISOString().split("T")[0]);

        const ct = s.customerType;
        if (ct?.type === "listed") {
            setIsWalking(false);
            setSelectedCustomerId(ct.customerId?._id || ct.customerId || null);
            // The dropdown button shows `${customerName} - ${mobile}` for a
            // listed customer, so seed those or it reads " - ".
            setCustomerName(ct.customerId?.fullName || "");
            setMobile(ct.customerId?.mobileNumber || "");
        } else {
            setIsWalking(true);
            setCustomerName(ct?.walking?.customerName || "");
            setMobile(ct?.walking?.mobileNumber || "");
            setEmail(ct?.walking?.email || "");
            setAddress(ct?.walking?.address || "");
        }

        setTableProducts(
            (s.searchItem || []).map((it: any) => {
                const variant = it.variantId;
                const product = it.productId;
                const packSize = packSizeOf(variant || product);
                const groupQty = it.groupQuantity || 0;
                const looseQty = Math.max(0, (it.quantity || 0) - groupQty * packSize);
                return {
                    id: variant?._id || product?._id || it.barcode || Math.random().toString(36),
                    productId: it.productId?._id ?? it.productId ?? null,
                    variantId: it.variantId?._id ?? it.variantId ?? null,
                    barcode: it.barcode,
                    name: it.productDescription,
                    color: it.color,
                    size: it.size,
                    stock: variant?.stockVariant ?? product?.stock ?? 0,
                    qty: looseQty,
                    groupQty,
                    groupUnit: variant?.groupUnit || product?.groupUnit || "",
                    groupUnitQuantity: packSize,
                    unit: it.unit || "",
                    salesRate: it.salesRate ?? 0,
                    dis: it.discount ?? 0,
                    // Read back from the sale rather than assumed. Sales saved
                    // before discountType existed have no value, and "amount"
                    // is the right fallback for them — it is how they were
                    // being read all along, so their totals stay unchanged.
                    disType: it.discountType === "percent" ? "percent" : "amount",
                    // A discount that comes from the product itself stays
                    // locked when the sale is edited, exactly as it is when the
                    // item is first added. Leaving this false let a seller
                    // overwrite the product's own mandated discount simply by
                    // reopening the sale.
                    isDiscountReadOnly: !!(variant?.discount || product?.discount),
                };
            }),
        );

        const salesmanId =
            typeof s.salesMen === "object" ? s.salesMen?._id : s.salesMen;
        setSalesman(salesmanId || "");

        setDiscount(s.discountPercent ? String(s.discountPercent) : "");
        setVat(s.vatPercent ? String(s.vatPercent) : "");
        setDelivery(s.deliveryCost ? String(s.deliveryCost) : "");
        setLabour(s.labourCost ? String(s.labourCost) : "");
        setLessTaka(s.lessTaka ? String(s.lessTaka) : "");
        setPaid(s.paid != null ? String(s.paid) : "");
        setPrevDues(s.previousDue || 0);
        setInvoiceStatus(
            s.invoiceStatus
                ? s.invoiceStatus.charAt(0).toUpperCase() + s.invoiceStatus.slice(1)
                : "Complete",
        );
        setRemarks(s.remark || "");
        setSendSms(!!s.sendSms);

        if (s.customerAdvancePaymentAdjust) {
            setCustomerAdvance(true);
            setCustomerAdvanceAmount(s.customerAdvancePaymentAdjust);
        }

        const single = s.paymentMethod?.singlePayment;
        const multiple = s.paymentMethod?.multiplePayment || [];
        const accId = (p: any) =>
            typeof p?.paymentTo === "object" ? p.paymentTo?._id : p?.paymentTo;
        if (multiple.length > 0) {
            setPaymentType("multiple");
            setMultiplePayments(
                multiple.map((mp: any) => ({
                    amount: mp.amount != null ? String(mp.amount) : "",
                    paymentTo: accId(mp) || "",
                    remark: mp.remark || "",
                })),
            );
        } else if (single) {
            setPaymentType("single");
            setSinglePayment({
                amount: single.amount != null ? String(single.amount) : "",
                paymentTo: accId(single) || "",
                remark: single.remark || "",
            });
        }
        // Seed once from the fetched sale; later edits are the user's own.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editSale]);

    // What the rows actually add up to. Each row is rounded exactly as the
    // table renders it, so the invoice total always equals the sum of the
    // visible SUB TOTAL cells rather than a separately-rounded figure.
    // Money keeps 2 decimals everywhere — never rounded to whole taka, so the
    // displayed figure always matches the exact arithmetic.
    const money = (n: number): number =>
        Math.round((Number(n) || 0) * 100) / 100;

    const subTotal = tableProducts.reduce((sum, p) => {
        const q = totalUnits(p);
        return (
            sum +
            money(
                p.disType === "amount"
                    ? (p.salesRate - p.dis) * q
                    : p.salesRate * q * (1 - p.dis / 100),
            )
        );
    }, 0);
    const discountAmt = discount ? (subTotal * parseFloat(discount)) / 100 : 0;
    const vatAmt = vat ? ((subTotal - discountAmt) * parseFloat(vat)) / 100 : 0;
    const total = subTotal;
    const payable =
        subTotal -
        discountAmt +
        vatAmt +
        (parseFloat(delivery) || 0) +
        (parseFloat(labour) || 0) -
        (parseFloat(lessTaka) || 0) -
        (customerAdvance ? customerAdvanceAmount : 0);
    const change = Math.max(0, (parseFloat(paid) || 0) - payable);
    const presDues = Math.max(0, payable - (parseFloat(paid) || 0));
    const balance = presDues + prevDues;
    // Walking customers have no account to carry a due, and dueLimit 0 means
    // no limit was set for this customer.
    const isDueLimitExceeded = !isWalking && dueLimit > 0 && balance > dueLimit;
    // A walking customer has no account to carry a due against, so the sale
    // must be settled in full at the counter: paid has to cover the payable.
    const isWalkingUnderpaid = isWalking && presDues > 0;

    // A listed customer's regular discount is set by the store, not the
    // seller, so the seller's limit never blocks it: the seller may give up to
    // whichever is higher. 0 = no limit. The API applies the same rule.
    const customerRegularDiscount = isWalking
      ? 0
      : Number(customerList.find((c) => c.id === selectedCustomerId)?.regularDiscountPercent || 0);
    const allowedDiscount = discountLimit > 0 ? Math.max(discountLimit, customerRegularDiscount) : 0;

    // The discount rules count every unit on a row: packs × pack size + loose.
    const discountRows = useMemo(
        () => tableProducts.map((p) => ({ ...p, qty: totalUnits(p) })),
        [tableProducts],
    );

    // ── Seller discount rules ───────────────────────────────────────────────
    // Lock flags, the limit check and the per-field ceilings live in one hook
    // shared with the other sale form, so the two can't drift from each other or
    // from the API (enforceDiscountLimit / enforceSingleDiscount). It also
    // clears a field the moment it becomes locked.
    const {
      hasCatalogueDiscount,
      hasSellerItemDiscount,
      discountLocked,
      lessTakaLocked,
      lineDiscountLocked,
      discountAmount,
      effectiveDiscountPercent,
      isDiscountLimitExceeded,
      discountCeiling,
      lessTakaCeiling,
      lineDiscountCeiling,
    } = useSaleDiscount({
      rows: discountRows,
      discount,
      lessTaka,
      allowedDiscount,
      setDiscount,
      setLessTaka,
    });

    // Each input is capped while typing so the three seller discounts together
    // stay within the limit; isDiscountLimitExceeded still catches what the
    // caps can't (e.g. a quantity raised after the discount was typed).
    const handleDiscountChange = (raw: string) => {
      const v = clampTyped(raw, discountCeiling);
      if (v !== null) setDiscount(v);
    };
    const handleLessTakaChange = (raw: string) => {
      const v = clampTyped(raw, lessTakaCeiling);
      if (v !== null) setLessTaka(v);
    };

    // Debounced so a barcode scanner's rapid keystrokes (or fast typing) don't
    // fire an API request per character — only once input pauses.
    const debouncedFetchResults = useDebouncedCallback(async (val: string) => {
      const requestId = ++searchRequestRef.current;
      try {
        const res = await axiosSecure.get(`/sales/get-sales-products?q=${encodeURIComponent(val.trim())}&sellable=1`);
        if (requestId !== searchRequestRef.current) return;
        setSearchResults(res.data.data || []);
      } catch {
        if (requestId === searchRequestRef.current) setSearchResults([]);
      } finally {
        if (requestId === searchRequestRef.current) setIsSearchLoading(false);
      }
    }, 300);

    // Clears the draft slot — the selected product and every field derived from
    // it — so nothing from the previous product can be carried into the next add.
    const clearDraft = () => {
        setDraftProduct(null);
        setDraftGroupQty("");
        setDraftQty("");
        setDraftPrice("");
    };

    const handleSearchChange = (val: string) => {
        setSearchQuery(val);
        if (val.length > 0) {
            setShowDropdown(true);
            setIsSearchLoading(true);
            debouncedFetchResults(val);
        } else {
            setShowDropdown(false);
            setSearchResults([]);
            searchRequestRef.current += 1;
            setIsSearchLoading(false);
            // Emptying the search box unselects the product, so drop its values too.
            clearDraft();
        }
    };

    const selectProduct = (product: any) => {
        setDraftProduct(product);
        setDraftPrice(product.wholesalePrice?.toString() || "");
        // One pack by default — the pack size itself is shown read-only beside it.
        setDraftGroupQty("1");
        setDraftQty("");
        setSearchQuery(
            product._type === "variant"
                ? `${product.productName || ""} ${product.variantName || ""}`.trim()
                : product.name || "",
        );
        setShowDropdown(false);
        // Move straight to QTY so a scan → type qty → Enter/Add flow needs no mouse.
        window.setTimeout(() => qtyInputRef.current?.focus(), 0);
    };

    // ── Barcode scan submit ──────────────────────────────────────────────────
    // USB scanners emit the code as fast keystrokes terminated by Enter. When
    // that happens, skip the "click a dropdown row" step entirely: hit the
    // same search API and load the matching product into the draft slot
    // immediately (wholesale still requires a manual QTY, so it can't be
    // auto-added to the cart the way retail sale is).
    const handleScanSubmit = async (val: string) => {
        const query = val.trim();
        if (!query) return;

        setIsScanning(true);
        try {
            const res = await axiosSecure.get(`/sales/get-sales-products?q=${encodeURIComponent(query)}&sellable=1`);
            const results = res.data.data || [];

            if (results.length === 0) {
                toast.error(`No product found for "${query}"`);
                setSearchResults([]);
                setShowDropdown(false);
                return;
            }

            const codeMatch = results.find(
                (p: any) => p.barCode === query || p.sku === query || p.qrCode === query,
            );
            // Digits that only start some barcodes: show those items to pick from,
            // never load a near match on Enter or a scan
            if (!codeMatch && /^\d+$/.test(query)) {
                setSearchResults(results);
                setShowDropdown(true);
                return;
            }
            const exactMatch = codeMatch || results[0];

            selectProduct(exactMatch);

            if (results.length > 1 && !exactMatch) {
                toast(`Multiple matches for "${query}" — loaded the closest match.`, {
                    icon: "⚠️",
                });
            }
        } catch (error) {
            showApiError(error, "Barcode lookup failed. Please try again.");
        } finally {
            setIsScanning(false);
            focusSearchInput();
        }
    };

    const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key !== "Enter") return;
        e.preventDefault();

        if (searchResults.length > 0 && isLikelyCode(searchQuery)) {
            const exactMatch = searchResults.find(
                (p: any) =>
                    p.barCode === searchQuery || p.sku === searchQuery || p.qrCode === searchQuery,
            );
            if (exactMatch) {
                selectProduct(exactMatch);
                return;
            }
        }

        // Digits with no exact code match are only the start of a barcode:
        // the scan path lists the items rather than loading the first one
        if (searchResults.length > 0 && !/^\d+$/.test(searchQuery.trim())) {
            selectProduct(searchResults[0]);
            return;
        }

        handleScanSubmit(searchQuery);
    };

    const handleAddDraftProduct = () => {
        if (!draftProduct) {
            toast.error("Please select a product first.");
            return;
        }

        const exists = tableProducts.find((p) => p.id === draftProduct._id);
        if (!exists) {
            const isVariant = draftProduct._type === "variant";
            let initialDis = 0;
            let disType = "percent";
            let isDiscountReadOnly = false;

            // An inactive discount must not reach the line, even from a stale response.
            const activeDiscount =
              draftProduct?.discount?.isActive === false ? null : draftProduct?.discount;

            if (activeDiscount?.discountType === "tk") {
                initialDis = activeDiscount.discountValueByAmount || 0;
                disType = "amount";
                isDiscountReadOnly = true;
            } else if (activeDiscount?.discountType === "percentance") {
                initialDis = activeDiscount.discountValueByPercentance || 0;
                disType = "percent";
                isDiscountReadOnly = true;
            }

            const q = parseInt(draftQty) || 0;
            const gq = parseInt(draftGroupQty) || 0;
            const sr = parseFloat(draftPrice) || draftProduct.wholesalePrice || 0;

            if (q === 0 && gq === 0) {
                toast.error("Please enter QTY or GROUP QTY.");
                return;
            }

            setTableProducts((prev) => [
                ...prev,
                {
                    id: draftProduct._id,
                    productId: isVariant ? null : draftProduct._id,
                    variantId: isVariant ? draftProduct._id : null,
                    barcode: draftProduct.barCode,
                    name: isVariant
                        ? draftProduct.productName
                            ? `${draftProduct.productName} — ${draftProduct.variantName || ""}`
                            : draftProduct.variantName
                        : draftProduct.name,
                    color: draftProduct.color || "",
                    size: draftProduct.size || "",
                    stock: isVariant ? draftProduct.stockVariant : draftProduct.stock,
                    qty: q,
                    groupQty: gq,
                    groupUnit: draftProduct.groupUnit || "",
                    groupUnitQuantity: packSizeOf(draftProduct),
                    unit: draftProduct.unit || "",
                    salesRate: sr,
                    dis: initialDis,
                    disType,
                    isDiscountReadOnly,
                },
            ]);
            setNewRowId(draftProduct._id);
            window.setTimeout(() => setNewRowId(null), 400);
        } else {
            toast.error("Product already added.");
        }

        clearDraft();
        setSearchQuery("");
        focusSearchInput();
    };

    const updateRow = (id: string, field: string, value: any) =>
        setTableProducts((prev) =>
            prev.map((p) => (p.id === id ? { ...p, [field]: value } : p))
        );

    const removeRow = (id: string) =>
        setTableProducts((prev) => prev.filter((p) => p.id !== id));

    // Wipes the whole sale so the next customer starts clean. Loaded lists
    // (customers, employees, accounts) and the cash-account default are kept —
    // they aren't part of this sale.
    const resetForm = () => {
        // Stored draft goes too, otherwise the next sale would reopen carrying
        // this one's items.
        clearStoredDraft(draftKey);
        clearDraft();
        setTableProducts([]);
        setSearchQuery("");
        setSearchResults([]);
        setShowDropdown(false);

        setIsWalking(true);
        setSelectedCustomerId(null);
        setCustomerName("");
        setMobile("");
        setEmail("");
        setAddress("");
        setCustomerSearch("");
        setPrevDues(0);
        setDueLimit(0);

        setDiscount("");
        setVat("");
        setDelivery("");
        setLabour("");
        setLessTaka("");
        setCustomerAdvance(false);
        setCustomerAdvanceAmount(0);
        setPaid("");

        setSalesman("");
        setInvoiceStatus(orderMode ? "Pending" : "Complete");
        setRemarks("");
        setSendSms(true);

        setPaymentType("single");
        setSinglePayment({ amount: "", paymentTo: defaultAccountId.current, remark: "" });
        setMultiplePayments([{ amount: "", paymentTo: "", remark: "" }]);
        setTempMultiplePayments([{ amount: "", paymentTo: "", remark: "" }]);
        setMultiPayError("");

        setDate(new Date().toISOString().split("T")[0]);
        focusSearchInput();
    };

    // ── SAVE HANDLER ──────────────────────────────────────────────────────────
    const handleSave = async (shouldPrint: boolean = false) => {
        // ── Validation ──
        if (!date) {
            toast.error("Date is required.");
            return;
        }

        if (tableProducts.length === 0) {
            toast.error("Please add at least one product.");
            return;
        }

        if (isWalking && !mobile.trim()) {
            toast.error("Mobile number is required for a walking customer.");
            return;
        }

        if (!isWalking && !selectedCustomerId) {
            toast.error("Please select a customer.");
            return;
        }

        if (!salesman) {
            toast.error("Please select a salesman.");
            return;
        }

        // A walking sale cannot leave a due behind — there is no account to bill.
        if (isWalkingUnderpaid) {
            toast.error(
                `A walking customer must pay in full — ৳${presDues.toFixed(2)} still due on a ৳${payable.toFixed(2)} bill.`,
            );
            return;
        }

        // The seller's discount limit; the inputs are capped while typing, so
        // this only catches a quantity raised after the discount was given.
        if (isDiscountLimitExceeded) {
            toast.error(
                `Discount limit exceeded — ${allowedDiscount}% allowed, ${effectiveDiscountPercent.toFixed(2)}% applied.`,
            );
            return;
        }

        // A customer's due limit caps how much they may still owe after this sale.
        if (isDueLimitExceeded) {
            toast.error(
                `Due limit exceeded — balance ৳${balance.toFixed(2)} is over the ৳${dueLimit.toFixed(2)} limit. Collect ৳${(balance - dueLimit).toFixed(2)} more.`,
            );
            return;
        }


        // ── Customer Type object ──
        const customerType = isWalking
            ? {
                type: "walking",
                walking: {
                    customerName,
                    mobileNumber: mobile,
                    email,
                    address,
                },
            }
            : {
                type: "listed",
                customerId: selectedCustomerId,
            };

        // ── searchItem (product rows) ──
        const searchItem = tableProducts.map((p) => {
            const q = totalUnits(p);
            // Rounded the same way the table renders it, so the subtotal sent
            // to the backend is exactly the figure the seller saw on the row.
            const rowTotal = money(
                p.disType === "amount"
                    ? (p.salesRate - p.dis) * q
                    : p.salesRate * q * (1 - p.dis / 100),
            );
            return {
                productId: p.variantId ? null : p.productId ?? p.id ?? null,
                variantId: p.variantId ?? null,
                barcode: p.barcode,
                productDescription: p.name,
                color: p.color,
                size: p.size,
                salesStatus: "sale",
                quantity: q,
                groupQuantity: p.groupQty || 0,
                unit: p.unit || "",
                salesRate: p.salesRate,
                discount: p.dis,
                // Persisted so editing this sale later can tell ৳10 from 10%.
                discountType: p.disType === "percent" ? "percent" : "amount",
                subtotal: rowTotal,
            };
        });

        // ── Payment Method ──
        const paymentMethod =
            paymentType === "single"
                ? {
                    singlePayment: {
                        amount: parseFloat(singlePayment.amount) || 0,
                        paymentTo: singlePayment.paymentTo,
                        remark: singlePayment.remark,
                    },
                }
                : {
                    multiplePayment: multiplePayments.map((mp) => ({
                        amount: parseFloat(mp.amount) || 0,
                        paymentTo: mp.paymentTo,
                        remark: mp.remark,
                    })),
                };

        // ── Payment Status ──
        const paidNum = parseFloat(paid) || 0;
        const paymentStatus =
            paidNum >= payable ? "paid" : paidNum > 0 ? "partial" : "due";

        // ── Full Payload ──
        const payload = {
            date,
            // On edit an empty picker means "clear it": send null so $set removes
      // the stored date. undefined would be dropped from the payload and the
      // old value would survive.
      deliveryDate: deliveryDate || (isEdit ? null : undefined),
            customerType,
            searchItem,
            salesMen: salesman,
            invoiceStatus: invoiceStatus.toLowerCase(),
            remark: remarks,
            sendSms,
            total: money(total),
            discountPercent: parseFloat(discount) || 0,
            vatPercent: parseFloat(vat) || 0,
            deliveryCost: parseFloat(delivery) || 0,
            labourCost: parseFloat(labour) || 0,
            lessTaka: parseFloat(lessTaka) || 0,
            customerAdvancePaymentAdjust: customerAdvance ? customerAdvanceAmount : 0,
            payable: money(payable),
            paid: paidNum,
            changes: money(change),
            presentDue: money(presDues),
            previousDue: prevDues,
            balance: money(balance),
            paymentMethod,
            paymentStatus,
            salesType: orderMode ? "wholesaleorder" : "wholesale",
        };

        setIsSaving(true);
        try {
            if (isEdit && editSale) {
                const res = await axiosSecure.put(`/sales/update-sales/${editSale._id}`, payload);
                toast.success("Sale updated successfully!");
                invalidateStockQueries(queryClient);
                queryClient.invalidateQueries({ queryKey: ["sales"] });
                queryClient.invalidateQueries({ queryKey: ["sale-invoice"] });
                queryClient.invalidateQueries({ queryKey: ["customers"] });
                queryClient.invalidateQueries({ queryKey: ["accounts"] });
                queryClient.invalidateQueries({ queryKey: ["account-transaction-history"] });
                queryClient.invalidateQueries({ queryKey: ["dashboard-accounts-balance-summary"] });
                // Every dashboard widget: a sale moves Total Invoices, Total Sale
                // and the cash boxes, and each is keyed by range, so a prefix
                // match is what refreshes the one on screen.
                queryClient.invalidateQueries({
                  predicate: (query) =>
                    typeof query.queryKey[0] === "string" &&
                    query.queryKey[0].startsWith("dashboard-"),
                });
                onUpdated?.();
                if (shouldPrint) {
                    const invoiceNumber = res?.data?.data?.invoiceNumber || editSale.invoiceNumber;
                    if (invoiceNumber) {
                        navigate(`/sales-receipt-print/${encodeURIComponent(invoiceNumber)}`);
                    }
                }
                return;
            }

            const res = await axiosSecure.post("/sales/create-sales", payload);
            toast.success("Sale created successfully!");
            invalidateStockQueries(queryClient);
            queryClient.invalidateQueries({ queryKey: ["customers"] });
            queryClient.invalidateQueries({ queryKey: ["accounts"] });
            queryClient.invalidateQueries({ queryKey: ["account-transaction-history"] });
            queryClient.invalidateQueries({ queryKey: ["dashboard-accounts-balance-summary"] });
            // Every dashboard widget: a sale moves Total Invoices, Total Sale
            // and the cash boxes, and each is keyed by range, so a prefix
            // match is what refreshes the one on screen.
            queryClient.invalidateQueries({
              predicate: (query) =>
                typeof query.queryKey[0] === "string" &&
                query.queryKey[0].startsWith("dashboard-"),
            });
            resetForm();
            if (shouldPrint) {
                const invoiceNumber = res?.data?.data?.invoiceNumber;
                if (invoiceNumber) {
                    navigate(`/sales-receipt-print/${encodeURIComponent(invoiceNumber)}`);
                }
            }
        } catch (err: any) {
            showApiError(err, isEdit ? "Failed to update sale." : "Failed to create sale.");
        } finally {
            setIsSaving(false);
        }
    };


    return (
        <>
            <div className="flex flex-col lg:flex-row gap-3 lg:gap-0 h-auto lg:h-full min-h-0 flex-1 text-gray-800 dark:text-gray-100 bg-transparent lg:bg-gray-100 dark:bg-transparent dark:lg:bg-gray-900 rounded-xl overflow-visible lg:overflow-hidden lg:border lg:border-gray-200 dark:lg:border-gray-700">

                {/* ── Main Left Area ── */}
                <div className="flex flex-col flex-1 gap-3 lg:gap-2 min-w-0 min-h-0 bg-transparent lg:bg-gray-100 dark:lg:bg-gray-900">
                    {/* Header card: hidden on phones (as the old full-width row was),
                        first in the stack on tablets, top of the main column at lg+. */}
                    {header && (
                        <div className="hidden sm:block flex-shrink-0 rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-sm px-3 py-2 lg:mx-2.5 lg:mt-2.5 lg:rounded-lg lg:px-2.5 lg:py-1.5 lg:shadow-none">
                            {header}
                        </div>
                    )}

                    {/* ── Customer Info Card (mobile) ── */}
                    <div className="flex flex-col gap-2 rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white shadow-sm p-3 lg:rounded-none lg:border-0 lg:bg-transparent lg:dark:bg-transparent lg:shadow-none lg:p-2.5 lg:pb-0">
                    {/* Date + Customer Dropdown */}
                    <div className="flex flex-wrap md:flex-nowrap gap-2">
                        <div className="w-36">
                            <DatePicker
                                id="date-picker-sales"
                                label=""
                                placeholder="Select a date *"
                                defaultDate={date}
                                onChange={(_selectedDates: Date[], dateStr: string) => setDate(dateStr)}
                                isStatic={false}
                                inputClassName={`border rounded-md text-xs h-9 px-2.5 pr-8 bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white outline-none w-36 transition-colors focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20 ${date ? "border-gray-300 dark:border-gray-600" : "border-red-400 dark:border-red-500"
                                    }`}
                            />
                        </div>
                        {/* Delivery date: only on sale orders (delivered later); a direct
                            sale hands the goods over at once. Optional either way. */}
                        {showDeliveryDate && (
                          <div className="w-36">
                              <DatePicker
                                  id="delivery-date-picker-sales-whole"
                                  label=""
                                  placeholder="Delivery date"
                                  defaultDate={deliveryDate}
                                  onChange={(_selectedDates: Date[], dateStr: string) => setDeliveryDate(dateStr)}
                                  isStatic={false}
                                  inputClassName="border border-gray-300 dark:border-gray-600 rounded-md text-xs h-9 px-2.5 pr-8 bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white outline-none w-36 transition-colors focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20"
                              />
                          </div>
                        )}

                        {/* Customer Grouped Dropdown */}
                        <div className="relative flex-1" ref={customerDropdownRef}>
                            <button
                                onClick={() => setCustomerDropdownOpen((prev) => !prev)}
                                className={`w-full h-9 border rounded-md text-xs px-2.5 bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white outline-none text-left flex items-center justify-between transition-colors ${customerDropdownOpen ? "border-accent-500 ring-2 ring-accent-500/20" : "border-gray-300 dark:border-gray-600 hover:border-gray-400"}`}
                            >
                                <span className={selectedCustomerId || isWalking ? "text-gray-800 dark:text-gray-100 font-medium" : "text-gray-400"}>
                                    {isWalking
                                        ? "Walking Customer"
                                        : selectedCustomerId
                                            ? `${customerName} - ${mobile}`
                                            : "Select Customer"}
                                </span>
                                <span className={`text-gray-400 transition-transform ${customerDropdownOpen ? "rotate-180" : ""}`}>▾</span>
                            </button>

                            {customerDropdownOpen && (
                                <div className="absolute top-full left-0 right-0 z-50 mt-1 bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white border border-gray-200 dark:border-gray-700 rounded-lg shadow-xl max-h-64 overflow-y-auto">
                                    <div className="p-2 sticky top-0 bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white border-b border-gray-100 dark:border-gray-700">
                                        <input
                                            autoFocus
                                            placeholder="Search customer..."
                                            value={customerSearch}
                                            onChange={(e) => setCustomerSearch(e.target.value)}
                                            className="w-full border border-gray-300 dark:border-gray-600 rounded-md text-base md:text-xs h-7 px-2 outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20 transition-colors"
                                        />
                                    </div>

                                    {/* Walking Option */}
                                    <div
                                        onClick={handleWalkingSelect}
                                        className="px-3 py-2.5 text-xs cursor-pointer hover:bg-accent-100 dark:hover:bg-accent-500/25 transition-colors border-b border-gray-200 dark:border-gray-700 font-bold text-accent-700 bg-accent-50 dark:bg-accent-500/15"
                                    >
                                        Walking Customer
                                    </div>

                                    {/* Listed Group */}
                                    {filterCustomers(listedCustomers).length > 0 && (
                                        <>
                                            {/* <div className="px-3 py-1 text-xs font-bold text-blue-600 bg-blue-50 tracking-wide">
                        Listed
                      </div> */}
                                            {filterCustomers(listedCustomers).map((c) => (
                                                <div
                                                    key={c.id}
                                                    onClick={() => handleCustomerSelect(c)}
                                                    className="px-3 py-2.5 text-xs cursor-pointer hover:bg-accent-50 dark:hover:bg-accent-500/15 transition-colors border-b border-gray-50 dark:border-gray-800 last:border-b-0"
                                                >
                                                    <span className="font-medium text-gray-800 dark:text-gray-100">{c.fullName}</span>
                                                    <span className="text-gray-400 ml-2">{c.mobileNumber}</span>
                                                </div>
                                            ))}
                                        </>
                                    )}

                                    {filterCustomers(listedCustomers).length === 0 && customerSearch && (
                                        <div className="px-3 py-4 text-xs text-center text-gray-400">No customers found</div>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Customer Info Row */}
                    <div className="flex flex-col sm:flex-row sm:flex-wrap xl:flex-nowrap gap-2 items-stretch sm:items-center bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white border border-gray-200 dark:border-gray-700 rounded-lg p-2">
                        <input
                            placeholder="Customer Name"
                            value={customerName}
                            onChange={(e) => setCustomerName(e.target.value)}
                            className="w-full sm:flex-1 sm:min-w-[140px] border border-gray-300 dark:border-gray-600 rounded-md text-base md:text-xs h-8 px-2.5 bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white outline-none transition-colors focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20"
                        />
                        <input
                            placeholder={isWalking ? "Mobile Number *" : "Mobile Number"}
                            value={mobile}
                            onChange={(e) => setMobile(e.target.value)}
                            className={`w-full sm:flex-1 sm:min-w-[140px] border rounded-md text-base md:text-xs h-8 px-2.5 bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white outline-none transition-colors focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20 ${isWalking && !mobile.trim()
                                ? "border-red-400 dark:border-red-500"
                                : "border-gray-300 dark:border-gray-600"
                                }`}
                        />
                        <input
                            placeholder="youremail@gmail.com"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            className="w-full sm:flex-1 sm:min-w-[140px] border border-gray-300 dark:border-gray-600 rounded-md text-base md:text-xs h-8 px-2.5 bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white outline-none transition-colors focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20"
                        />
                        <div className="flex w-full sm:contents gap-2">
                            <input
                                placeholder="Enter Address Here"
                                value={address}
                                onChange={(e) => setAddress(e.target.value)}
                                className="w-full sm:flex-[2] sm:min-w-[160px] border border-gray-300 dark:border-gray-600 rounded-md text-base md:text-xs h-8 px-2.5 bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white outline-none transition-colors focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20"
                            />
                            <button
                                title="Add new customer"
                                onClick={() => setShowCreateCustomerModal(true)}
                                type="button"
                aria-label="Add new customer"
                className="shine bg-accent-50 hover:bg-accent-100 text-accent-600 dark:bg-accent-500/15 dark:text-accent-400 active:scale-95 rounded w-8 h-8 cursor-pointer text-sm shrink-0 flex justify-center items-center transition-all shadow-sm"
                            >
                                <IoPersonAddSharp size={16} />
                            </button>
                        </div>
                    </div>
                    </div>

                    {/* ── Products Card (mobile) ── */}
                    <div className="flex flex-col gap-2 rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white shadow-sm p-3 flex-1 min-h-0 lg:rounded-none lg:border-0 lg:bg-transparent lg:dark:bg-transparent lg:shadow-none lg:p-2.5 lg:pt-0">
                    {/* Search and Wholesale QTY */}
                    <div className="flex flex-col 2xl:flex-row gap-2 2xl:items-center">
                        <div className="relative flex-1 min-w-0" ref={dropdownRef}>
                            <Input
                                ref={searchInputRef}
                                placeholder="Scan barcode or search product by name…"
                                value={searchQuery}
                                onChange={(e) => handleSearchChange(e.target.value)}
                                onKeyDown={handleSearchKeyDown}
                                onBlur={handleSearchBlur}
                                autoComplete="off"
                                disabled={isScanning}
                                className="w-full border border-gray-300 dark:border-gray-600 rounded-md h-9 pl-9 pr-8 bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white outline-none transition-colors focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20 disabled:bg-gray-100 dark:bg-gray-900 disabled:cursor-wait shadow-sm"
                            />
                            <button
                                type="button"
                                onClick={focusSearchInput}
                                title="Click to resume scanning"
                                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-accent-600 transition-colors"
                            >
                                <MdOutlineQrCodeScanner size={16} />
                            </button>
                            {isSearchLoading && searchQuery.trim() && (
                              <span
                                role="status"
                                aria-label="Searching"
                                className="absolute right-7 top-1/2 size-3.5 -translate-y-1/2 animate-spin rounded-full border-2 border-accent-500/25 border-t-accent-500"
                              />
                            )}
                            {searchQuery && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setSearchQuery("");
                                        setSearchResults([]);
                                        setShowDropdown(false);
                                        focusSearchInput();
                                    }}
                                    title="Clear"
                                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-red-500 transition-colors"
                                >
                                    <FaTimes size={12} />
                                </button>
                            )}
                            {showDropdown && searchQuery.trim() && (
                              <div className={`absolute top-full left-0 right-0 z-50 mt-1 bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white border border-gray-200 dark:border-gray-700 rounded-lg shadow-xl max-h-48 overflow-y-auto transition-opacity duration-150 ${isSearchLoading && searchResults.length > 0 ? "opacity-60" : "opacity-100"}`}>
                                {searchResults.length === 0 && (
                                  <div className="flex items-center gap-2 px-3 py-3 text-xs text-gray-500 dark:text-gray-400">
                                    {isSearchLoading ? (
                                      <>
                                        <span className="size-3.5 animate-spin rounded-full border-2 border-accent-500/25 border-t-accent-500" />
                                        Searching…
                                      </>
                                    ) : (
                                      <>No product found for “{searchQuery.trim()}”</>
                                    )}
                                  </div>
                                )}
                                    {searchResults.map((p) => {
                                        const isVariant = p._type === "variant";
                                        const displayName = isVariant
                                            ? p.productName
                                                ? `${p.productName} — ${p.variantName || ""}`
                                                : p.variantName
                                            : p.name;
                                        const stockQty = isVariant ? p.stockVariant : p.stock;
                                        return (
                                            <div
                                                key={p._id}
                                                onClick={() => selectProduct(p)}
                                                className="flex justify-between items-center px-3 py-2.5 cursor-pointer border-b border-gray-100 dark:border-gray-700 last:border-b-0 text-xs hover:bg-accent-50 dark:hover:bg-accent-500/15 transition-colors"
                                            >
                                                <span>
                                                    <strong className="text-gray-800 dark:text-gray-100">{displayName}</strong>
                                                    <span className="text-gray-400 ml-2">| {p.barCode}</span>
                                                    <span className="text-gray-400 ml-2">| {p.sku}</span>
                                                    <span className="text-gray-400 ml-2">| {p.color}</span>
                                                    <span className="text-gray-400 ml-2">| {p.size}</span>
                                                    <span className="text-gray-400 ml-2">| Stock: {stockQty ?? 0}</span>
                                                    {/* Wholesale price only — this form
                                                        never sells at retail, so falling
                                                        back to retailPrice would show a
                                                        price it will not charge. */}
                                                    <span className="text-accent-600 ml-2 font-semibold">| ৳{p.wholesalePrice}</span>
                                                </span>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        {/* Wholesale Inputs */}
                        <div className="flex flex-wrap items-center bg-accent-600 text-white p-1.5 rounded-md gap-1.5 shadow-md">
                            <div className="bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white/90 text-gray-800 dark:text-gray-100 px-2 h-8 flex items-center justify-center text-[11px] font-bold rounded shadow-sm tracking-wide whitespace-nowrap flex-1 sm:flex-none basis-[calc(33.333%-0.5rem)] sm:basis-auto">GROUP QTY</div>
                            <input
                                placeholder="CTN,BOX"
                                value={draftGroupQty}
                                onChange={(e) => setDraftGroupQty(e.target.value)}
                                className="h-8 px-2 text-base md:text-xs outline-none rounded border border-accent-700/30 text-center text-gray-800 dark:text-gray-100 font-bold shadow-inner bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white focus:ring-2 focus:ring-white/50 transition-shadow flex-1 sm:flex-none basis-[calc(33.333%-0.5rem)] sm:basis-auto sm:w-20"
                            />

                            <input
                                readOnly
                                placeholder={draftProduct?.groupUnit || "Group"}
                                value={draftProduct ? packSizeOf(draftProduct) : ""}
                                title={draftProduct?.groupUnit ? `Units per ${draftProduct.groupUnit}` : "Units per group"}
                                className="h-8 px-2 text-base md:text-xs outline-none rounded border border-accent-700/30 text-center text-gray-600 dark:text-gray-300 font-bold shadow-inner bg-gray-50 dark:bg-gray-700 cursor-not-allowed flex-1 sm:flex-none basis-[calc(33.333%-0.5rem)] sm:basis-auto sm:w-20"
                            />

                            <div className="bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white/90 text-gray-800 dark:text-gray-100 px-2 h-8 flex items-center justify-center text-[11px] font-bold rounded shadow-sm tracking-wide whitespace-nowrap flex-1 sm:flex-none basis-[calc(33.333%-0.5rem)] sm:basis-auto">QTY</div>
                            <input
                                ref={qtyInputRef}
                                placeholder="PCS"
                                value={draftQty}
                                onChange={(e) => setDraftQty(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                        e.preventDefault();
                                        handleAddDraftProduct();
                                    }
                                }}
                                className="h-8 px-2 text-base md:text-xs outline-none rounded border border-accent-700/30 text-center text-gray-800 dark:text-gray-100 font-bold shadow-inner bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white focus:ring-2 focus:ring-white/50 transition-shadow flex-1 sm:flex-none basis-[calc(33.333%-0.5rem)] sm:basis-auto sm:w-16"
                            />

                            <div className="bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white/90 text-gray-800 dark:text-gray-100 px-2 h-8 flex items-center justify-center text-[11px] font-bold rounded shadow-sm tracking-wide whitespace-nowrap flex-1 sm:flex-none basis-[calc(33.333%-0.5rem)] sm:basis-auto">PRICE</div>
                            <input
                                readOnly
                                placeholder="Amount"
                                value={draftPrice}
                                title="Wholesale price — set on the product"
                                className="h-8 px-2 text-base md:text-xs outline-none rounded border border-accent-700/30 text-center text-gray-600 dark:text-gray-300 font-bold shadow-inner bg-gray-50 dark:bg-gray-700 cursor-not-allowed flex-1 sm:flex-none basis-[calc(33.333%-0.5rem)] sm:basis-auto sm:w-20"
                            />

                            <button
                                onClick={handleAddDraftProduct}
                                type="button"
                                className="shine bg-white hover:bg-accent-50 active:scale-95 text-accent-700 dark:bg-gray-900 dark:text-accent-400 dark:hover:bg-gray-800 px-4 h-8 flex items-center justify-center gap-1.5 text-xs font-bold rounded transition-all cursor-pointer shadow-md whitespace-nowrap flex-1 sm:flex-none basis-[calc(33.333%-0.5rem)] sm:basis-auto"
                            >
                                <FaCartPlus size={14} /> Add
                            </button>
                        </div>
                    </div>

                    {/* Table */}
                    <div className="@container flex-1 min-h-[200px] md:min-h-[55vh] lg:min-h-0 overflow-auto bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white rounded-lg border border-gray-200 dark:border-gray-700 shadow-sm">
                        <table className={`w-full min-w-[980px] lg:min-w-0 border-collapse text-xs bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white ${tableProducts.length === 0 ? "h-full" : ""}`}>
                            <thead className="sticky top-0 z-20 bg-accent-600">
                                <tr className="bg-accent-600 text-white">
                                    <th className="px-2 py-2.5 text-center font-bold tracking-wide whitespace-nowrap w-10">SL</th>
                                    <th className="px-2 py-2.5 text-center font-bold tracking-wide whitespace-nowrap">BARCODE</th>
                                    <th className="px-2 py-2.5 text-center font-bold tracking-wide whitespace-nowrap">PRODUCT DESCRIPTION</th>
                                    <th className="px-2 py-2.5 text-center font-bold tracking-wide whitespace-nowrap w-20">COLOR</th>
                                    <th className="px-2 py-2.5 text-center font-bold tracking-wide whitespace-nowrap w-14">SIZE</th>
                                    <th className="px-2 py-2.5 text-center font-bold tracking-wide whitespace-nowrap w-14">STOCK</th>
                                    <th className="px-2 py-2.5 text-center font-bold tracking-wide whitespace-nowrap w-24">GROUP QTY</th>
                                    <th className="px-2 py-2.5 text-center font-bold tracking-wide whitespace-nowrap w-20">QTY</th>
                                    <th className="px-2 py-2.5 text-center font-bold tracking-wide whitespace-nowrap w-24">TOTAL QTY</th>
                                    <th className="px-2 py-2.5 text-center font-bold tracking-wide whitespace-nowrap w-32">SALES RATE</th>
                                    <th className="px-2 py-2.5 text-center font-bold tracking-wide whitespace-nowrap w-14">DIS.</th>
                                    <th className="px-2 py-2.5 text-center font-bold tracking-wide whitespace-nowrap">SUB TOTAL</th>
                                </tr>
                            </thead>
                            <tbody>
                                {tableProducts.map((p, i) => {
                                    const q = totalUnits(p);
                                    // Discounts arrive in two shapes: a flat taka
                                    // amount off each unit, or a percentage of the
                                    // line. Both round to whole taka so the row
                                    // agrees with the invoice total.
                                    const isAmountDis = p.disType === "amount";
                                    const rowTotal = money(
                                        isAmountDis
                                            ? (p.salesRate - p.dis) * q
                                            : p.salesRate * q * (1 - p.dis / 100),
                                    );
                                    // What the discount takes off this line, so a
                                    // % discount shows its taka effect too.
                                    // Hidden per request — keep for easy re-enable alongside the JSX below.
                                    // const disAmount = Math.round(
                                    //     isAmountDis
                                    //         ? p.dis * q
                                    //         : (p.salesRate * q * p.dis) / 100,
                                    // );
                                    // Per-unit rate after discount — what SUB
                                    // TOTAL is actually built from.
                                    const netRate = money(
                                        isAmountDis
                                            ? p.salesRate - p.dis
                                            : p.salesRate * (1 - p.dis / 100),
                                    );
                                    return (
                                        <tr
                                            key={p.id}
                                            className={`border-b border-gray-100 dark:border-gray-700 hover:bg-accent-50 dark:hover:bg-accent-500/10 transition-colors ${i % 2 === 0 ? "bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white" : "bg-gray-50 dark:bg-gray-700/70 dark:bg-gray-700/70"} ${p.id === newRowId ? "animate-row-in" : ""}`}
                                        >
                                            <td className="px-1 py-1 w-10 text-center font-semibold text-gray-500 dark:text-gray-400">{i + 1}</td>
                                            <td className="px-1 py-1 text-center">
                                                <input value={p.barcode} readOnly className={`${readonlyInputCls} w-full text-center font-mono`} />
                                            </td>
                                            <td className="px-1 py-1 text-center">
                                                <input value={p.name} readOnly className={`${readonlyInputCls} w-full text-center`} />
                                            </td>
                                            <td className="px-1 py-1 text-center">
                                                <input value={p.color} readOnly className={`${readonlyInputCls} w-full text-center`} />
                                            </td>
                                            <td className="px-1 py-1 text-center">
                                                <input value={p.size} readOnly className={`${readonlyInputCls} w-full text-center`} />
                                            </td>
                                            <td className="px-1 py-1 text-right">
                                                <input value={p.stock} readOnly className={`${readonlyInputCls} w-full text-right`} />
                                            </td>
                                            <td className="px-1 py-1 text-right">
                                                <input
                                                    type="number"
                                                    value={p.groupQty || ""}
                                                    onChange={(e) => updateRow(p.id, "groupQty", parseInt(e.target.value) || 0)}
                                                    className={`${inputCls} w-full text-right`}
                                                />
                                            </td>
                                            <td className="px-1 py-1 text-right">
                                                <input
                                                    type="number"
                                                    value={p.qty || ""}
                                                    onChange={(e) => updateRow(p.id, "qty", parseInt(e.target.value) || 0)}
                                                    className={`${inputCls} w-full text-right`}
                                                />
                                            </td>
                                            <td className="px-1 py-1 text-right">
                                                <input
                                                    readOnly
                                                    value={q}
                                                    title={`(${p.groupQty || 0} ${p.groupUnit || "group"} x ${p.groupUnitQuantity || 1}) + ${p.qty || 0} ${p.unit || "unit"} = ${q}`}
                                                    className={`${readonlyInputCls} w-full text-right`}
                                                />
                                            </td>
                                            <td className="px-1 py-1 text-right">
                                                {/* Two values in one field: the net
                                                    rate charged, and the original
                                                    struck through beside it. A plain
                                                    input cannot style two values
                                                    differently, so this is a box
                                                    built to match readonlyInputCls.
                                                    Without a discount it stays an
                                                    ordinary editable input. */}
                                                {p.dis > 0 ? (
                                                    <div
                                                        className={`${readonlyInputCls} w-full flex items-center justify-end gap-1.5`}
                                                        title={`Original ${p.salesRate}, net rate ${netRate}`}
                                                    >
                                                        {/* Net rate hidden per request — keep for easy re-enable.
                                                        <span className="text-accent-600 dark:text-accent-400 font-bold">
                                                            {netRate}
                                                        </span>
                                                        */}
                                                        <span className="text-[11px]">
                                                            {p.salesRate}
                                                        </span>
                                                    </div>
                                                ) : (
                                                    <input
                                                        type="number"
                                                        value={p.salesRate}
                                                        onChange={(e) => updateRow(p.id, "salesRate", parseFloat(e.target.value) || 0)}
                                                        className={`${readonlyInputCls} w-full text-right`}
                                                    />
                                                )}
                                            </td>
                                            <td className="px-1 py-1 text-right">
                                                {/* The discount taka amount sits
                                                    beside the rate that produced it,
                                                    so a 5% discount shows both "5%"
                                                    and the taka it takes off. */}
                                                <div className="flex items-center justify-end gap-1">
                                                    <div className="relative flex items-center flex-1">
                                                        <input
                                                            type="number"
                                                            value={p.dis}
                                                            min={0}
                                                            readOnly={p.isDiscountReadOnly}
                                                            disabled={!p.isDiscountReadOnly && lineDiscountLocked}
                                                            title={
                                                                !p.isDiscountReadOnly && lineDiscountLocked
                                                                    ? "A discount % is set — clear it to give an item discount instead."
                                                                    : undefined
                                                            }
                                                            onChange={(e) =>
                                                                updateRow(
                                                                    p.id,
                                                                    "dis",
                                                                    Math.max(
                                                                        0,
                                                                        Math.min(
                                                                            parseFloat(e.target.value) || 0,
                                                                            lineDiscountCeiling({ ...p, qty: q }),
                                                                        ),
                                                                    ),
                                                                )
                                                            }
                                                            className={`${p.isDiscountReadOnly ? readonlyInputCls : inputCls} w-full text-right pr-5 ${
                                                                !p.isDiscountReadOnly && lineDiscountLocked ? "opacity-50 cursor-not-allowed" : ""
                                                            }`}
                                                        />
                                                        <span className="absolute right-2 text-[11px] font-bold text-gray-500 dark:text-gray-400 pointer-events-none">
                                                            {isAmountDis ? "৳" : "%"}
                                                        </span>
                                                    </div>
                                                    {/* Discount taka amount hidden per request — keep the markup for easy re-enable.
                                                    {p.dis > 0 && !isAmountDis && (
                                                        <span className="text-[11px] font-bold text-red-500 whitespace-nowrap">
                                                            ৳{disAmount}
                                                        </span>
                                                    )}
                                                    */}
                                                </div>
                                            </td>
                                            <td className="px-1 py-1 text-right">
                                                <div className="flex items-center justify-end gap-1">
                                                    <input
                                                        value={rowTotal}
                                                        readOnly
                                                        className={`${readonlyInputCls} w-full text-right font-bold`}
                                                    />
                                                    <button
                                                        onClick={() => removeRow(p.id)}
                                                        type="button"
                                                        aria-label="Remove item"
                                                        title="Remove item"
                                                        className="bg-error-50 text-error-600 hover:bg-error-100 dark:bg-error-500/15 dark:text-error-400 dark:hover:bg-error-500/25 active:scale-90 rounded size-6 cursor-pointer text-xs flex-shrink-0 transition-all flex items-center justify-center"
                                                    >
                                                        <MdDelete className="size-3.5" />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                                {tableProducts.length === 0 && (
                                    <tr>
                                        <td colSpan={13} className="h-full p-0">
                                            <SalesEmptyState />
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>

                    {/* Bottom Bar */}
                    <div className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 shadow-sm dark:border-gray-700 dark:bg-gray-800">
                        <div className="flex flex-wrap items-end gap-3">
                            <div className="min-w-52 flex-[2]">
                                <label className="mb-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                                    <FaUserTie className="size-2.5 text-accent-600 dark:text-accent-400" />
                                    Sales Man
                                </label>
                                <PickerSelect
                                    searchable
                                    options={employeeList.map((e) => ({
                                        value: e._id,
                                        label: e.fullName,
                                        sublabel: e?.designation?.name,
                                        badge: e.employeeId,
                                        icon: FaUserTie,
                                    }))}
                                    value={salesman}
                                    onChange={setSalesman}
                                    placeholder="Select Salesman"
                                />
                            </div>

                            <div className="min-w-40 flex-1">
                                <label className="mb-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                                    <FaFileInvoiceDollar className="size-2.5 text-accent-600 dark:text-accent-400" />
                                    Invoice Status
                                </label>
                                <PickerSelect
                                    options={invoiceStatuses.map((st) => ({
                                        value: st,
                                        label: st,
                                        icon: invoiceStatusMeta[st]?.icon,
                                        tone: invoiceStatusMeta[st]?.tone,
                                    }))}
                                    value={invoiceStatus}
                                    onChange={setInvoiceStatus}
                                    placeholder="Select Status"
                                />
                            </div>

                            <div className="min-w-52 flex-[2]">
                                <label className="mb-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                                    <MdOutlineStickyNote2 className="size-3 text-accent-600 dark:text-accent-400" />
                                    Remarks
                                </label>
                                <input
                                    value={remarks}
                                    onChange={(e) => setRemarks(e.target.value)}
                                    placeholder="Optional note for this invoice"
                                    className="h-7 w-full rounded-md border border-gray-300 bg-white px-2 text-base md:text-xs text-gray-700 outline-none transition-colors placeholder:text-gray-400 focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
                                />
                            </div>

                            {/* Send SMS reads as an on/off pill so its state is
                                obvious at a glance from across the counter. */}
                            <button
                                type="button"
                                onClick={() => setSendSms(!sendSms)}
                                aria-pressed={sendSms}
                                className={`flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[11px] font-bold transition-colors cursor-pointer ${
                                    sendSms
                                        ? "border-accent-600 bg-accent-600 text-white"
                                        : "border-gray-300 bg-white text-gray-500 hover:border-gray-400 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-400"
                                }`}
                            >
                                <MdSms className="size-3.5" />
                                Send SMS
                                <span
                                    className={`ml-0.5 rounded-full px-1.5 text-[9px] font-bold ${
                                        sendSms
                                            ? "bg-white/20 text-white"
                                            : "bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400"
                                    }`}
                                >
                                    {sendSms ? "ON" : "OFF"}
                                </span>
                            </button>
                        </div>
                    </div>
                    </div>
                </div>

                {/* ── Right Panel ── */}
                <div className="w-full lg:w-64 rounded-2xl lg:rounded-none border border-gray-200 dark:border-gray-700 lg:border-0 lg:border-t-0 lg:border-l shadow-sm lg:shadow-[-1px_0_3px_rgba(0,0,0,0.03)] bg-white dark:bg-gray-800 dark:bg-gray-200 dark:text-white p-3 lg:p-2.5 flex flex-col gap-0 flex-shrink-0 min-h-0 overflow-y-visible lg:overflow-y-auto">

                    <RightRow label="TOTAL" size="lg">
                        <input value={total.toFixed(2)} readOnly className={`${readonlyInputCls} flex-1 text-right`} />
                    </RightRow>

                    <div className={`${rightRowCls} ${rightRowHeight.md}`}>
                        <span className={`${rightLabelCls} gap-1 whitespace-nowrap text-gray-500 dark:text-gray-400`}>
                            DISCOUNT %
                            <span className="text-[9px] font-semibold normal-case text-accent-600 dark:text-accent-400">
                                (max {allowedDiscount}%)
                            </span>
                        </span>
                        <input
                            type="number"
                            min={0}
                            max={allowedDiscount > 0 ? discountCeiling : undefined}
                            value={discount}
                            onChange={(e) => handleDiscountChange(e.target.value)}
                            disabled={discountLocked}
                            title={
                                hasCatalogueDiscount
                                    ? "An item already has a product discount — extra invoice discount is disabled to prevent double discount."
                                    : hasSellerItemDiscount
                                        ? "An item has a discount — clear it to give a discount % instead."
                                        : allowedDiscount > 0
                                            ? `Max ${allowedDiscount}% allowed`
                                            : undefined
                            }
                            className={`${inputCls} flex-1 text-right ${
                                discountLocked ? "opacity-50 cursor-not-allowed" : ""
                            } ${isDiscountLimitExceeded ? "!border-red-500 !text-red-600" : ""}`}
                        />
                    </div>

                    {/* Everything the bill takes off: line discounts (product
                        and seller), the discount % and less-taka. Display only. */}
                    <RightRow label="DISCOUNT AMOUNT">
                        <input value={discountAmount.toFixed(2)} readOnly className={`${readonlyInputCls} flex-1 text-right`} />
                    </RightRow>

                    {isDiscountLimitExceeded && (
                        <p className="text-[11px] font-bold text-red-600 dark:text-red-400 mb-1.5 text-right">
                            Discount limit exceeded — {allowedDiscount}% allowed, {effectiveDiscountPercent.toFixed(1)}% applied.
                        </p>
                    )}

                    <RightRow label="VAT %">
                        <input
                            type="number"
                            value={vat}
                            onChange={(e) => setVat(e.target.value)}
                            className={`${inputCls} flex-1 text-right`}
                        />
                    </RightRow>

                    <RightRow label="DELIVERY">
                        <input
                            type="number"
                            value={delivery}
                            onChange={(e) => setDelivery(e.target.value)}
                            className={`${inputCls} flex-1 text-right`}
                        />
                    </RightRow>

                    <RightRow label="LABOUR">
                        <input
                            type="number"
                            value={labour}
                            onChange={(e) => setLabour(e.target.value)}
                            className={`${inputCls} flex-1 text-right`}
                        />
                    </RightRow>

                    <RightRow label="LESS TAKA">
                        <input
                            type="number"
                            value={lessTaka}
                            min={0}
                            onChange={(e) => handleLessTakaChange(e.target.value)}
                            disabled={lessTakaLocked}
                            title={
                                hasCatalogueDiscount
                                    ? "An item already has a product discount — less-taka is disabled to prevent double discount."
                                    : undefined
                            }
                            className={`${inputCls} flex-1 text-right ${
                                lessTakaLocked ? "opacity-50 cursor-not-allowed" : ""
                            }`}
                        />
                    </RightRow>

                    <div className={`${rightRowCls} ${rightRowHeight.md}`}>
                        <span className={`${rightLabelCls} gap-1 text-gray-500 dark:text-gray-400`}>
                            CAA Taka
                            <input
                                type="checkbox"
                                checked={customerAdvance}
                                onChange={(e) => handleCustomerAdvanceToggle(e.target.checked)}
                                className="w-3.5 h-3.5 accent-accent-600 cursor-pointer"
                            />
                        </span>
                        <input
                            value={customerAdvance ? customerAdvanceAmount : ""}
                            readOnly
                            className={`${readonlyInputCls} flex-1 text-right`}
                        />
                    </div>

                    <hr className="border-gray-200 dark:border-gray-700 my-2" />

                    <RightRow label="PAYABLE" emphasis size="lg">
                        <input value={payable.toFixed(2)} readOnly className={`${readonlyInputCls} flex-1 !bg-accent-50 dark:bg-accent-500/15 !text-accent-800 !border-accent-200 text-right`} />
                    </RightRow>

                    {/* PAID is the one field the cashier types on every sale, so it
                        gets the full column width and a large centred figure
                        with no label. */}
                    <input
                        type="number"
                        aria-label="Paid"
                        placeholder="PAID 00.00"
                        value={paid}
                        onChange={(e) => setPaid(e.target.value)}
                        className={`${inputCls} !h-[65px] mb-1 flex-shrink-0 text-center !text-[25px] font-bold placeholder:text-gray-400 dark:placeholder:text-gray-500`}
                    />

                    <RightRow label="CHANGE">
                        <input value={change.toFixed(2)} readOnly className={`${readonlyInputCls} flex-1 text-right`} />
                    </RightRow>

                    <RightRow label="PRES. DUES">
                        <input value={presDues.toFixed(2)} readOnly className={`${readonlyInputCls} flex-1 text-right ${presDues > 0 ? "!text-red-600" : ""}`} />
                    </RightRow>

                    <RightRow label="PREV. DUES">
                        <input value={prevDues.toFixed(2)} readOnly className={`${readonlyInputCls} flex-1 text-right ${prevDues > 0 ? "!text-red-600" : ""}`} />
                    </RightRow>

                    <hr className="border-gray-200 dark:border-gray-700 my-2" />

                    <RightRow label="BALANCE" emphasis>
                        <input
                            value={balance.toFixed(2)}
                            readOnly
                            className={`${readonlyInputCls} flex-1 text-right ${isDueLimitExceeded
                                ? "!bg-red-600 !text-white !border-red-700"
                                : "!bg-gray-800 dark:bg-gray-200 !text-white !border-gray-800"
                                }`}
                        />
                    </RightRow>

                    {isDueLimitExceeded && (
                        <p className="text-[11px] font-bold text-red-600 dark:text-red-400 mb-1.5 text-right">
                            Due limit exceeded — ৳{dueLimit.toFixed(2)} allowed, ৳{(balance - dueLimit).toFixed(2)} over.
                        </p>
                    )}

                    {/* Single Pay / Multiple Pay Toggle */}
                    <div className="flex gap-2 mt-2.5">
                        <button
                            onClick={() => setPaymentType("single")}
                            className={`flex-1 min-h-12 text-xs font-bold py-2 rounded-md border-none cursor-pointer transition-colors ${paymentType === "single"
                                ? "bg-accent-700 text-white shadow-sm"
                                : "bg-gray-100 dark:bg-gray-900 text-gray-500 dark:text-gray-400 hover:bg-gray-200"
                                }`}
                        >
                            Single Pay
                        </button>
                        <button
                            onClick={() => {
                                setPaymentType("multiple");
                                setTempMultiplePayments(multiplePayments);
                                setShowMultiplePayModal(true);
                            }}
                            className={`flex-1 min-h-12 text-xs font-bold py-2 rounded-md border-none cursor-pointer transition-colors ${paymentType === "multiple"
                                ? "bg-accent-700 text-white shadow-sm"
                                : "bg-gray-100 dark:bg-gray-900 text-gray-500 dark:text-gray-400 hover:bg-gray-200"
                                }`}
                        >
                            Multiple Pay
                        </button>
                    </div>

                    {/* Single Payment Fields */}
                    {paymentType === "single" && (
                        <div className="mt-2 flex flex-col gap-1">
                            <div className="relative">
                                <input
                                    type="number"
                                    placeholder="Amount"
                                    value={singlePayment.amount}
                                    readOnly
                                    className={`${readonlyInputCls} flex-1 pr-16 hidden`}
                                />
                                <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-accent-600 font-bold bg-accent-50 dark:bg-accent-500/15 px-1 rounded hidden">AUTO</span>
                            </div>
                            <AccountSelect
                                className="[&>button]:!h-[43px] [&>button]:!text-sm"
                                accounts={accountList}
                                value={singlePayment.paymentTo}
                                onChange={(val) => setSinglePayment((p) => ({ ...p, paymentTo: val }))}
                                placeholder="Payment To"
                            />
                            {/* <input
                placeholder="Remark"
                value={singlePayment.remark}
                onChange={(e) => setSinglePayment((p) => ({ ...p, remark: e.target.value }))}
                className={inputCls}
              /> */}
                        </div>
                    )}

                    {paymentType === "multiple" && (
                        <div className="mt-2">
                            <button
                                onClick={() => {
                                    setTempMultiplePayments(multiplePayments);
                                    setShowMultiplePayModal(true);
                                }}
                                  className="w-full min-h-[43px] text-xs font-bold py-2 rounded-md shine text-accent-600 bg-accent-50 hover:bg-accent-100 dark:bg-accent-500/15 dark:text-accent-400 transition-colors cursor-pointer"
                            >
                                {multiplePayments.length} Payment(s) — Click to Edit
                            </button>
                        </div>
                    )}

                    {/* Save Buttons — sit right under the payment fields, not
                        pinned to the bottom of the column. */}
                    <div className="flex gap-2 mt-3">
                        <button
                            onClick={() => handleSave(false)}
                            disabled={isDueLimitExceeded || isWalkingUnderpaid || isDiscountLimitExceeded || isSaving}
                            title={
                                isDueLimitExceeded
                                    ? "Due limit exceeded"
                                    : isDiscountLimitExceeded
                                        ? "Discount limit exceeded"
                                        : isWalkingUnderpaid
                                            ? "Walking customer must pay in full"
                                            : isSaving
                                                ? "Saving..."
                                                : undefined
                            }
                              className="shine flex-1 min-h-12 bg-accent-500 hover:bg-accent-600 active:scale-[0.98] text-white text-xs font-bold py-2.5 rounded-md cursor-pointer transition-all shadow-sm disabled:bg-gray-100 disabled:text-gray-400 disabled:cursor-not-allowed disabled:active:scale-100"
                        >
                            {isSaving ? (isEdit ? "UPDATING..." : "SAVING...") : (isEdit ? "UPDATE" : "SAVE")}
                        </button>
                        <button
                            onClick={() => handleSave(true)}
                            disabled={isDueLimitExceeded || isWalkingUnderpaid || isDiscountLimitExceeded || isSaving}
                            title={
                                isDueLimitExceeded
                                    ? "Due limit exceeded"
                                    : isDiscountLimitExceeded
                                        ? "Discount limit exceeded"
                                        : isWalkingUnderpaid
                                            ? "Walking customer must pay in full"
                                            : isSaving
                                                ? "Saving..."
                                                : undefined
                            }
                              className="shine flex-1 min-h-12 bg-accent-500 hover:bg-accent-600 active:scale-[0.98] text-white text-xs font-bold py-2.5 rounded-md cursor-pointer transition-all shadow-sm disabled:bg-gray-100 disabled:text-gray-400 disabled:cursor-not-allowed disabled:active:scale-100"
                        >
                            {isSaving ? (isEdit ? "UPDATING..." : "SAVING...") : (isEdit ? "UPDATE & PRINT" : "SAVE & PRINT")}
                        </button>
                    </div>

                    {/* A walking customer has no account to bill later, so the
                        counter has to collect the whole bill before saving. */}
                    {isWalkingUnderpaid && (
                        <p className="mt-2 rounded-md bg-red-50 px-2.5 py-2 text-[11px] font-semibold leading-snug text-red-600 dark:bg-red-500/10 dark:text-red-400">
                            Walking customer — no due allowed. Collect the full ৳{payable.toFixed(2)};
                            ৳{presDues.toFixed(2)} is still unpaid.
                        </p>
                    )}
                </div>
            </div>

            {/* Quick Create Customer Modal */}
            <QuickCreateCustomerModal
                isOpen={showCreateCustomerModal}
                onClose={() => setShowCreateCustomerModal(false)}
                initialName={customerName}
                initialMobile={mobile}
                defaultTypeName="Wholesale"
                onCreated={(customer) => {
                    setCustomerList((prev) => [...prev, customer as Customer]);
                    handleCustomerSelect(customer as Customer);
                }}
            />

            {/* Multiple Pay Modal */}
            <Modal
                isOpen={showMultiplePayModal}
                onClose={() => setShowMultiplePayModal(false)}
                className="p-6"
            >
                <h2 className="text-base font-bold text-gray-800 dark:text-gray-100 mb-4">Multiple Payments</h2>
                <div className="flex flex-col gap-3 max-h-96 overflow-y-auto pr-1 py-5">
                    {tempMultiplePayments.map((mp, idx) => (
                        <div key={idx} className="border border-gray-200 dark:border-gray-700 rounded-lg p-3 bg-gray-50 dark:bg-gray-700/50 transition-colors hover:border-gray-300 dark:border-gray-600">
                            <div className="flex items-center justify-between mb-2">
                                <span className="text-xs font-bold text-gray-500 dark:text-gray-400">Payment #{idx + 1}</span>
                                {tempMultiplePayments.length > 1 && (
                                    <button
                                        onClick={() => setTempMultiplePayments((prev) => prev.filter((_, i) => i !== idx))}
                                        className="text-red-500 text-xs font-bold hover:text-red-700 transition-colors cursor-pointer"
                                    >
                                        ✕ Remove
                                    </button>
                                )}
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                <div>
                                    <label className="text-xs text-gray-500 dark:text-gray-400 mb-1 block">Amount</label>
                                    <input
                                        type="number"
                                        placeholder="Amount"
                                        value={mp.amount}
                                        onChange={(e) =>
                                            setTempMultiplePayments((prev) =>
                                                prev.map((item, i) => i === idx ? { ...item, amount: e.target.value } : item)
                                            )
                                        }
                                        className={`${inputCls} text-right`}
                                    />
                                </div>
                                <div>
                                    <label className="text-xs text-gray-500 dark:text-gray-400 mb-1 block">Payment To</label>
                                    <AccountSelect
                                        accounts={accountList}
                                        value={mp.paymentTo}
                                        onChange={(val) =>
                                            setTempMultiplePayments((prev) =>
                                                prev.map((item, i) => i === idx ? { ...item, paymentTo: val } : item)
                                            )
                                        }
                                        placeholder="Select Account"
                                    />
                                </div>
                                <div>
                                    <label className="text-xs text-gray-500 dark:text-gray-400 mb-1 block">Remark</label>
                                    <input
                                        placeholder="Remark"
                                        value={mp.remark}
                                        onChange={(e) =>
                                            setTempMultiplePayments((prev) =>
                                                prev.map((item, i) => i === idx ? { ...item, remark: e.target.value } : item)
                                            )
                                        }
                                        className={inputCls}
                                    />
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
                <button
                    onClick={() => setTempMultiplePayments((prev) => [...prev, { amount: "", paymentTo: "", remark: "" }])}
                      className="w-full min-h-10 lg:min-h-0 mt-3 text-xs font-bold py-2 rounded-md shine text-accent-600 bg-accent-50 hover:bg-accent-100 dark:bg-accent-500/15 dark:text-accent-400 transition-colors cursor-pointer"
                >
                    + Add More Payment
                </button>
                {/* Running total vs paid */}
                {(() => {
                    const totalEntered = tempMultiplePayments.reduce((s, mp) => s + (parseFloat(mp.amount) || 0), 0);
                    const paidNum = parseFloat(paid) || 0;
                    const isOver = totalEntered > paidNum;
                    return (
                        <div className={`flex items-center justify-between mt-3 px-1 py-1.5 rounded text-xs font-semibold ${isOver ? "bg-red-50 text-red-600" : "bg-accent-50 dark:bg-accent-500/15 text-accent-700"
                            }`}>
                            <span>Total entered: <strong>৳{totalEntered.toFixed(2)}</strong></span>
                            <span>Paid: <strong>৳{paidNum.toFixed(2)}</strong></span>
                            {isOver && <span className="text-red-500">⚠ Exceeds paid!</span>}
                        </div>
                    );
                })()}
                <div className="flex gap-2 mt-2">
                    <button
                        onClick={() => {
                            const totalEntered = tempMultiplePayments.reduce((s, mp) => s + (parseFloat(mp.amount) || 0), 0);
                            const paidNum = parseFloat(paid) || 0;
                            if (totalEntered > paidNum) {
                                setMultiPayError(`Total amount (৳${totalEntered.toFixed(2)}) cannot exceed Paid amount (৳${paidNum.toFixed(2)}).`);
                                return;
                            }
                            setMultiPayError("");
                            setMultiplePayments(tempMultiplePayments);
                            setShowMultiplePayModal(false);
                        }}
                          className="shine flex-1 min-h-10 lg:min-h-0 bg-accent-500 hover:bg-accent-600 active:scale-[0.98] text-white text-xs font-bold py-2 rounded-md transition-all cursor-pointer"
                    >
                        Confirm
                    </button>
                    <button
                        onClick={() => { setShowMultiplePayModal(false); setMultiPayError(""); }}
                          className="shine flex-1 min-h-10 lg:min-h-0 bg-gray-100 hover:bg-gray-200 text-gray-700 dark:bg-white/5 dark:text-gray-300 dark:hover:bg-white/10 active:scale-[0.98] text-xs font-bold py-2 rounded-md transition-all cursor-pointer"
                    >
                        Cancel
                    </button>
                </div>
                {multiPayError && (
                    <p className="text-red-500 text-xs mt-2 text-center font-semibold">{multiPayError}</p>
                )}
            </Modal>
        </>
    );
}
