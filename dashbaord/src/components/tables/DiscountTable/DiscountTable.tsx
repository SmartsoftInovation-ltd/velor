import { useState, useRef, ReactNode } from "react";
import { createPortal } from "react-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useQueryClient } from "@tanstack/react-query";
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
} from "../../ui/table";
import Badge from "../../ui/badge/Badge";
import StatusPill from "../../common/StatusPill";
import Button from "../../ui/button/Button";
import { Modal } from "../../ui/modal";
import toast from "react-hot-toast";
import { Link } from "react-router";
import axiosSecure from "../../../hooks/useAxiosSecure";
import { FaEdit, FaSearch, FaTimes, FaToggleOn, FaToggleOff, FaEye } from "react-icons/fa";
import { MdDelete } from "react-icons/md";
import { usePermission } from "../../../hooks/usePermission";
import useIsMobile from "../../../hooks/useIsMobile";
import MobileCardList from "../../common/MobileCardList";
import MobileCardRow from "../../common/MobileCardRow";
import { showApiError } from "../../../utils/apiError";

// Portal-based Tooltip
const Tooltip = ({ text, children }: { text: string; children: ReactNode }) => {
  const [visible, setVisible] = useState(false);
  const [coords, setCoords] = useState({ x: 0, y: 0 });
  const ref = useRef<HTMLDivElement>(null);

  const handleMouseEnter = () => {
    if (ref.current) {
      const rect = ref.current.getBoundingClientRect();
      setCoords({ x: rect.left + rect.width / 2, y: rect.top });
      setVisible(true);
    }
  };

  return (
    <div ref={ref} className="inline-flex" onMouseEnter={handleMouseEnter} onMouseLeave={() => setVisible(false)}>
      {children}
      {visible && createPortal(
        <div
          className="fixed z-[99999] pointer-events-none"
          style={{ left: coords.x, top: coords.y - 8, transform: "translate(-50%, -100%)" }}
        >
          <div className="px-2.5 py-1 bg-gray-900 text-white text-[11px] font-medium rounded-lg whitespace-nowrap shadow-lg">
            {text}
            <div className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-gray-900" />
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

interface Discount {
  discountSerialId?: string;
  discountValidFrom: string;
  discountValidTo: string;
  discountName: string;
  discountType: string;
  discountValueByAmount: number;
  discountValueByPercentance: number;
  discountPlan: string;
  _id: string;
  isActive: boolean;
  slug: string;
  category?: { name: string } | null;
  subCategory?: { name: string } | null;
  product?: { name: string } | null;
}

interface DiscountTableProps {
  discounts: Discount[] | null;
  fetchDiscounts: () => void;
}

// The list is virtualized: only the rows near the viewport are in the DOM, so
// with automatic table layout every scroll re-measured the columns from a new
// set of rows and the headings jumped sideways. Fixed layout sizes the columns
// from these shares of the table width alone, so the headings never move.
// Cells are one line (long values truncate, full text on hover) so rows stay
// one height.
const COLUMN_WIDTHS = [
  "7%", // Serial ID
  "12%", // Dis Name
  "8%", // Plan
  "12%", // Applicable
  "7%", // Type
  "8%", // From
  "8%", // To
  "7%", // Value (Tk)
  "7%", // Value (%)
  "8%", // Status
  "16%", // Actions (four 40px buttons)
];
// Below this the columns would be too narrow to read; the table scrolls instead
const TABLE_MIN_WIDTH = 1300;

const DiscountTable = ({ discounts, fetchDiscounts }: DiscountTableProps) => {
  const queryClient = useQueryClient();
  const canAdd    = usePermission("discount", "add");
  const canEdit   = usePermission("discount", "edit");
  const canDelete = usePermission("discount", "delete");
  const canToggle = usePermission("discount", "toggle");
  const [selectedDiscountSlug, setSelectedDiscountSlug] = useState<string | null>(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [isToggling, setIsToggling] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  
  // Toggle Status State
  const [showToggleModal, setShowToggleModal] = useState(false);
  const [pendingToggle, setPendingToggle] = useState<{ slug: string; currentStatus: boolean } | null>(null);

  const [searchTerm, setSearchTerm] = useState("");
  const parentRef = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile();

  // Client side search filtering
  const tableData: Discount[] = Array.isArray(discounts) 
    ? discounts.filter(d => d.discountName.toLowerCase().includes(searchTerm.toLowerCase()))
    : [];

  const virtualizer = useVirtualizer({
    count: tableData.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 65, // a one-line row; each rendered row is then measured
    overscan: 5,
  });

  const virtualRows = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();

  const paddingTop = virtualRows.length > 0 ? virtualRows?.[0]?.start || 0 : 0;
  const paddingBottom =
    virtualRows.length > 0
      ? totalSize - (virtualRows?.[virtualRows.length - 1]?.end || 0)
      : 0;

  const handleToggleModal = (slug: string, currentStatus: boolean) => {
    setPendingToggle({ slug, currentStatus });
    setShowToggleModal(true);
  };

  const handleToggleStatus = async () => {
    // Guard against a second click while the first request is still running.
    if (isToggling) return;
    if (!pendingToggle) return;
    setIsToggling(true);
    try {
      const { slug, currentStatus } = pendingToggle;
      const endpoint = currentStatus ? `/discount/deactive?slug=${slug}` : `/discount/active?slug=${slug}`;
      await axiosSecure.post(endpoint);
      toast.success(`Discount ${!currentStatus ? "activated" : "deactivated"} successfully.`);
      queryClient.invalidateQueries({ queryKey: ["discounts"] });
      fetchDiscounts();
    } catch (error) {
      showApiError(error, "Failed to update status.");
    } finally {
      setIsToggling(false);
      setShowToggleModal(false);
      setPendingToggle(null);
    }
  };

  const handleDeleteModal = (slug: string) => {
    setSelectedDiscountSlug(slug);
    setShowDeleteModal(true);
  };

  const closeModal = () => setShowDeleteModal(false);

  const handleDelete = async () => {
    // Guard against a second click while the first request is still running.
    if (isDeleting) return;

    setIsDeleting(true);
    try {
      await axiosSecure.delete(`/discount/${selectedDiscountSlug}`);
      toast.success("Discount deleted successfully.");

      // Remove the row immediately instead of waiting on the refetch round-trip.
      queryClient.setQueryData<Discount[]>(["discounts"], (old) =>
        Array.isArray(old)
          ? old.filter((d) => d.slug !== selectedDiscountSlug)
          : old,
      );
      await queryClient.invalidateQueries({ queryKey: ["discounts"] });
    } catch (error) {
      showApiError(error, "Failed to delete the discount. Please try again.");
    } finally {
      setIsDeleting(false);
      setShowDeleteModal(false);
      setSelectedDiscountSlug(null);
    }
  };

  return (
    <div>
      <div className="flex items-center mb-6">
        <div className="w-full max-w-md relative group">
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search discounts by name..."
            className="w-full shadow-theme-xs h-12 pr-12 pl-11 bg-white dark:bg-white/[0.03] border border-gray-200 dark:border-white/[0.1] rounded-xl text-base md:text-sm focus:outline-none focus:ring-2 focus:ring-accent-500/20 focus:border-accent-500 transition-all placeholder:text-gray-400"
          />
          <FaSearch className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 size-4 group-focus-within:text-accent-500 transition-colors" />
          
          {searchTerm && (
            <button 
              onClick={() => setSearchTerm("")}
              aria-label="Clear search"
              className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 hover:text-red-500 transition-colors p-1"
              title="Clear search"
            >
              <FaTimes className="size-4" />
            </button>
          )}
        </div>
      </div>

      {isMobile ? (
        <MobileCardList
          items={tableData}
          getKey={(discount) => discount._id}
          emptyMessage={searchTerm ? `No discounts found matching "${searchTerm}"` : "No discounts available"}
          renderCard={(discount, index) => (
            <div className="space-y-1">
              <div className="flex items-center justify-between pb-2 mb-2 border-b border-gray-100 dark:border-white/[0.05]">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-gray-800 dark:text-white/90 truncate">{discount.discountName}</p>
                  <p className="text-xs font-semibold text-accent-600 dark:text-accent-400">{discount.discountSerialId || `#${index + 1}`}</p>
                </div>
                <StatusPill isActive={discount.isActive} />
              </div>
              <MobileCardRow label="Plan">
                {discount.discountPlan.charAt(0).toUpperCase() + discount.discountPlan.slice(1)}
              </MobileCardRow>
              <MobileCardRow label="Applicable">
                {discount.discountPlan === "category" ? discount.category?.name || "N/A" :
                 discount.discountPlan === "subCategory" ? discount.subCategory?.name || "N/A" :
                 discount.discountPlan === "product" ? discount.product?.name || "N/A" :
                 discount.discountPlan === "flat" ? "All Products" :
                 "N/A"}
              </MobileCardRow>
              <MobileCardRow label="Value">
                {discount.discountValueByAmount > 0
                  ? `${discount.discountValueByAmount} Tk`
                  : discount.discountValueByPercentance > 0
                    ? `${discount.discountValueByPercentance}%`
                    : "-"}
              </MobileCardRow>
              <MobileCardRow label="Valid">
                {new Date(discount.discountValidFrom).toLocaleDateString()} - {new Date(discount.discountValidTo).toLocaleDateString()}
              </MobileCardRow>
              <div className="flex items-center justify-end gap-2 pt-3 mt-2 border-t border-gray-100 dark:border-white/[0.05]">
                <Link to={`/discount-view/${discount.slug}`}>
                  <Button size="sm" variant="outline" className="max-md:size-11 size-10 p-0 !rounded border-none transition-all active:scale-90 !bg-gray-100 !text-gray-600 hover:!bg-gray-200 hover:!text-gray-900 dark:!bg-white/5 dark:!text-gray-400 dark:hover:!bg-white/10"
                    aria-label="View discount"
                  >
                    <FaEye className="size-4" />
                  </Button>
                </Link>
                {canToggle && (
                  <Button
                    onClick={() => handleToggleModal(discount.slug, discount.isActive)}
                    size="sm"
                    variant="outline"
                    className={`max-md:size-11 size-10 p-0 !rounded border-none transition-all active:scale-90 ${
                      discount.isActive
                        ? "!bg-accent-50 !text-accent-600 hover:!bg-accent-100 dark:!bg-accent-500/15 dark:!text-accent-400 dark:hover:!bg-accent-500/25"
                        : "!bg-gray-100 !text-gray-400 hover:!bg-gray-200 hover:!text-gray-500 dark:!bg-white/5 dark:!text-gray-500 dark:hover:!bg-white/10"
                    }`}
                    aria-label={discount.isActive ? "Deactivate discount" : "Activate discount"}
                  >
                    {discount.isActive ? <FaToggleOn className="size-6" /> : <FaToggleOff className="size-6" />}
                  </Button>
                )}
                {canEdit && (
                  <Link to={`/update-discount/${discount.slug}`}>
                    <Button size="sm" variant="outline" className="max-md:size-11 size-10 p-0 !rounded border-none transition-all active:scale-90 !bg-warning-50 !text-warning-600 hover:!bg-warning-100 hover:!text-warning-700 dark:!bg-warning-500/15 dark:!text-warning-400 dark:hover:!bg-warning-500/25"
                    aria-label="Edit discount"
                  >
                      <FaEdit className="size-4" />
                    </Button>
                  </Link>
                )}
                {canDelete && (
                  <Button onClick={() => handleDeleteModal(discount.slug)} size="sm" className="max-md:size-11 size-10 p-0 !rounded border-none transition-all active:scale-90 !bg-error-50 !text-error-600 hover:!bg-error-100 dark:!bg-error-500/15 dark:!text-error-400 dark:hover:!bg-error-500/25"
                    aria-label="Delete discount"
                  >
                    <MdDelete className="size-4" />
                  </Button>
                )}
              </div>
            </div>
          )}
        />
      ) : (
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]">
        <div
          ref={parentRef}
          className="no-scrollbar max-w-full overflow-auto max-h-[600px]"
        >
          {/* w-full matters: browsers ignore table-fixed while the width is auto */}
          <Table className="w-full table-fixed" style={{ minWidth: TABLE_MIN_WIDTH }}>
            <colgroup>
              {COLUMN_WIDTHS.map((width, i) => (
                <col key={i} style={{ width }} />
              ))}
            </colgroup>
            <TableHeader className="sticky top-0 z-10 bg-gray-50 dark:bg-gray-900 border-b border-gray-100 dark:border-white/[0.05]">
              <TableRow className="uppercase">
                <TableCell isHeader className="px-2 py-5 truncate font-bold text-gray-500 text-start text-[11px] dark:text-gray-400" title="Serial ID">Serial ID</TableCell>
                <TableCell isHeader className="px-2 py-5 truncate font-bold text-gray-500 text-start text-[11px] dark:text-gray-400" title="Dis Name">Dis Name</TableCell>
                <TableCell isHeader className="px-2 py-5 truncate font-bold text-gray-500 text-center text-[11px] dark:text-gray-400" title="Plan">Plan</TableCell>
                <TableCell isHeader className="px-2 py-5 truncate font-bold text-gray-500 text-center text-[11px] dark:text-gray-400" title="Applicable">Applicable</TableCell>
                <TableCell isHeader className="px-2 py-5 truncate font-bold text-gray-500 text-center text-[11px] dark:text-gray-400" title="Type">Type</TableCell>
                <TableCell isHeader className="px-2 py-5 truncate font-bold text-gray-500 text-center text-[11px] dark:text-gray-400" title="From">From</TableCell>
                <TableCell isHeader className="px-2 py-5 truncate font-bold text-gray-500 text-center text-[11px] dark:text-gray-400" title="To">To</TableCell>
                <TableCell isHeader className="px-2 py-5 truncate font-bold text-gray-500 text-center text-[11px] dark:text-gray-400" title="Value (Tk)">Value (Tk)</TableCell>
                <TableCell isHeader className="px-2 py-5 truncate font-bold text-gray-500 text-center text-[11px] dark:text-gray-400" title="Value (%)">Value (%)</TableCell>
                <TableCell isHeader className="px-2 py-5 truncate font-bold text-gray-500 text-center text-[11px] dark:text-gray-400" title="Status">Status</TableCell>
                <TableCell isHeader className="px-2 py-5 truncate font-bold text-gray-500 text-center text-[11px] dark:text-gray-400" title="Actions">Actions</TableCell>
              </TableRow>
            </TableHeader>

            <TableBody 
              className="relative w-full divide-y divide-gray-100 dark:divide-white/[0.05]"
              style={{ height: tableData.length === 0 ? "400px" : "auto" }}
            >
              {tableData.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={11} className="p-0 border-none">
                    <div className="absolute inset-0 flex flex-col items-center justify-center p-10 text-center bg-white dark:bg-gray-900 rounded-b-xl">
                      <div className="size-20 rounded-full bg-gray-50 dark:bg-gray-800/50 flex items-center justify-center mb-6 animate-in zoom-in duration-300">
                        <FaSearch className="size-8 text-gray-300 dark:text-gray-600" />
                      </div>
                      <h3 className="text-xl font-bold text-gray-800 dark:text-white mb-2">
                        {searchTerm ? "No Discounts Found" : "No Discounts Available"}
                      </h3>
                      <p className="text-sm text-gray-500 dark:text-gray-400 mb-8 max-w-[380px] leading-relaxed">
                        {searchTerm ? (
                          <>
                            We couldn't find any discounts matching <span className="font-bold text-accent-500">"{searchTerm}"</span>.
                          </>
                        ) : (
                          "You haven't added any discounts yet. Create one to get started!"
                        )}
                      </p>
                      <div className="flex items-center gap-3">
                        {searchTerm && (
                          <Button 
                            onClick={() => setSearchTerm("")} 
                            variant="outline" 
                            className="rounded-xl px-6 py-2.5 border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800 transition-all active:scale-95 font-semibold text-sm"
                          >
                            Clear Search
                          </Button>
                        )}
                        {canAdd && (
                        <Link to="/create-discount">
                          <Button className="!bg-accent-500 hover:!bg-accent-600 !text-white rounded-xl px-6 py-2.5 shadow-lg shadow-accent-500/20 active:scale-95 transition-all font-semibold text-sm border-none flex items-center gap-2">
                            Create Discount
                          </Button>
                        </Link>
                        )}
                      </div>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                <>
                  {paddingTop > 0 && (
                    <TableRow>
                      <TableCell colSpan={11} style={{ height: paddingTop }}>{null}</TableCell>
                    </TableRow>
                  )}
                  {virtualRows.map((virtualRow) => {
                    const discount = tableData[virtualRow.index];
                    return (
                      <tr
                        key={discount._id}
                        // A plain row so the virtualizer can measure its real height
                        ref={virtualizer.measureElement}
                        data-index={virtualRow.index}
                        className="dark:text-gray-400"
                      >
                        <TableCell className="px-2 py-3 text-theme-sm truncate text-start">
                          {discount.discountSerialId ? (
                            <span className="rounded-md bg-accent-50 px-2 py-0.5 font-mono text-xs font-semibold text-accent-700 dark:bg-accent-500/15 dark:text-accent-400">{discount.discountSerialId}</span>
                          ) : (
                            <span className="font-medium text-gray-500 dark:text-gray-400">#{virtualRow.index + 1}</span>
                          )}
                        </TableCell>
                        <TableCell className="px-2 py-3 text-theme-sm truncate font-medium text-gray-800 dark:text-gray-200 text-start" title={discount.discountName}>
                          {discount.discountName}
                        </TableCell>
                        <TableCell className="px-2 py-3 text-theme-sm truncate text-center">
                          <div className="flex justify-center">
                            <Badge
                              size="sm"
                              color={
                                discount.discountPlan === "category"
                                  ? "warning"
                                  : discount.discountPlan === "flat"
                                  ? "info"
                                  : "success"
                              }
                            >
                              {discount.discountPlan.charAt(0).toUpperCase() +
                                discount.discountPlan.slice(1)}
                            </Badge>
                          </div>
                        </TableCell>
                        <TableCell
                          className="px-2 py-3 text-theme-sm truncate text-center font-medium text-gray-700 dark:text-gray-300"
                          title={
                            discount.discountPlan === "category" ? discount.category?.name :
                            discount.discountPlan === "subCategory" ? discount.subCategory?.name :
                            discount.discountPlan === "product" ? discount.product?.name :
                            undefined
                          }
                        >
                          {discount.discountPlan === "category" ? discount.category?.name || "N/A" :
                           discount.discountPlan === "subCategory" ? discount.subCategory?.name || "N/A" :
                           discount.discountPlan === "product" ? discount.product?.name || "N/A" :
                           discount.discountPlan === "flat" ? "All Products" :
                           "N/A"}
                        </TableCell>
                        <TableCell className="px-2 py-3 text-theme-sm truncate text-center">
                          <div className="flex justify-center">
                            <Badge
                              size="sm"
                              color={discount.discountType === "tk" ? "info" : "success"}
                            >
                              {discount.discountType === "tk" ? "Tk" : "Percent"}
                            </Badge>
                          </div>
                        </TableCell>
                        <TableCell className="px-2 py-3 text-theme-sm truncate text-center">
                          {new Date(discount.discountValidFrom).toLocaleDateString()}
                        </TableCell>
                        <TableCell className="px-2 py-3 text-theme-sm truncate text-center">
                          {new Date(discount.discountValidTo).toLocaleDateString()}
                        </TableCell>
                        <TableCell className="px-2 py-3 text-theme-sm truncate text-center">
                          {discount.discountValueByAmount > 0
                            ? `${discount.discountValueByAmount} Tk`
                            : "-"}
                        </TableCell>
                        <TableCell className="px-2 py-3 text-theme-sm truncate text-center">
                          {discount.discountValueByPercentance > 0
                            ? `${discount.discountValueByPercentance}%`
                            : "-"}
                        </TableCell>
                        <TableCell className="px-2 py-3 text-theme-sm truncate text-center">
                          <div className="flex justify-center">
                            <StatusPill isActive={discount.isActive} />
                          </div>
                        </TableCell>
                        <TableCell className="px-2 py-3 text-theme-sm">
                          <div className="flex flex-nowrap items-center gap-2 justify-center">
                            {/* View Action */}
                            <Tooltip text="View Discount">
                              <Link to={`/discount-view/${discount.slug}`}>
                                <Button size="sm" variant="outline" className="size-10 p-0 !rounded border-none transition-all active:scale-90 !bg-gray-100 !text-gray-600 hover:!bg-gray-200 hover:!text-gray-900 dark:!bg-white/5 dark:!text-gray-400 dark:hover:!bg-white/10"
                    aria-label="View discount"
                  >
                                  <FaEye className="size-4" />
                                </Button>
                              </Link>
                            </Tooltip>

                            {/* Status Toggle Action */}
                            {canToggle && (
                            <Tooltip text={discount.isActive ? "Deactivate" : "Activate"}>
                              <Button
                                onClick={() => handleToggleModal(discount.slug, discount.isActive)}
                                size="sm"
                                variant="outline"
                                className={`size-10 p-0 !rounded border-none transition-all active:scale-90 ${
                      discount.isActive
                        ? "!bg-accent-50 !text-accent-600 hover:!bg-accent-100 dark:!bg-accent-500/15 dark:!text-accent-400 dark:hover:!bg-accent-500/25"
                        : "!bg-gray-100 !text-gray-400 hover:!bg-gray-200 hover:!text-gray-500 dark:!bg-white/5 dark:!text-gray-500 dark:hover:!bg-white/10"
                    }`}
                    aria-label={discount.isActive ? "Deactivate discount" : "Activate discount"}
                  >
                                {discount.isActive ? <FaToggleOn className="size-6" /> : <FaToggleOff className="size-6" />}
                              </Button>
                            </Tooltip>
                            )}

                            {canEdit && (
                            <Tooltip text="Edit Discount">
                              <Link to={`/update-discount/${discount.slug}`}>
                                <Button size="sm" variant="outline" className="size-10 p-0 !rounded border-none transition-all active:scale-90 !bg-warning-50 !text-warning-600 hover:!bg-warning-100 hover:!text-warning-700 dark:!bg-warning-500/15 dark:!text-warning-400 dark:hover:!bg-warning-500/25"
                    aria-label="Edit discount"
                  >
                                  <FaEdit className="size-4" />
                                </Button>
                              </Link>
                            </Tooltip>
                            )}

                            {canDelete && (
                            <Tooltip text="Delete Discount">
                              <Button onClick={() => handleDeleteModal(discount.slug)} size="sm" className="size-10 p-0 !rounded border-none transition-all active:scale-90 !bg-error-50 !text-error-600 hover:!bg-error-100 dark:!bg-error-500/15 dark:!text-error-400 dark:hover:!bg-error-500/25"
                    aria-label="Delete discount"
                  >
                                <MdDelete className="size-4" />
                              </Button>
                            </Tooltip>
                            )}
                          </div>
                        </TableCell>
                      </tr>
                    );
                  })}
                  {paddingBottom > 0 && (
                    <TableRow>
                      <TableCell colSpan={11} style={{ height: paddingBottom }}>{null}</TableCell>
                    </TableRow>
                  )}
                </>
              )}
            </TableBody>
          </Table>
        </div>
      </div>
      )}

      {/* Delete Modal */}
      <Modal isOpen={showDeleteModal} onClose={closeModal} className="!w-full !max-w-sm">
        <div className="p-8">
          <div className="flex items-center justify-center size-16 rounded-full bg-red-50 dark:bg-red-500/10 text-red-500 mb-5 mx-auto">
            <MdDelete className="text-3xl" />
          </div>
          <h2 className="text-xl font-bold text-center text-gray-800 dark:text-gray-100">Delete Discount?</h2>
          <p className="mt-2 text-gray-500 dark:text-gray-400 text-center text-sm leading-relaxed">
            Are you sure you want to <span className="font-bold text-red-500">delete</span> this discount? This action cannot be undone.
          </p>
          <div className="flex items-center gap-3 mt-8">
            <Button onClick={closeModal} variant="outline" className="flex-1 rounded-xl py-2.5">Cancel</Button>
            <Button onClick={handleDelete} disabled={isDeleting} className="flex-1 !bg-error-500 hover:!bg-error-600 !text-white rounded-xl py-2.5 font-semibold border-none shadow-lg transition-all active:scale-95 disabled:active:scale-100">
              {isDeleting ? (
                <span className="flex items-center justify-center gap-2">
                  <span className="size-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                  Deleting...
                </span>
              ) : (
                "Yes, Delete"
              )}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Toggle Status Confirmation Modal */}
      <Modal 
        isOpen={showToggleModal} 
        onClose={() => { setShowToggleModal(false); setPendingToggle(null); }}
        className="!w-full !max-w-sm"
      >
        <div className="p-8">
          <div className={`flex items-center justify-center size-16 rounded-full mb-5 mx-auto ${
            pendingToggle?.currentStatus ? "bg-red-50 dark:bg-red-500/10" : "bg-green-50 dark:bg-green-500/10"
          }`}>
            {pendingToggle?.currentStatus
              ? <FaToggleOn className="size-8 text-red-500" />
              : <FaToggleOff className="size-8 text-green-500" />
            }
          </div>
          <h2 className="text-xl font-bold text-center text-gray-800 dark:text-gray-100">
            {pendingToggle?.currentStatus ? "Deactivate Discount?" : "Activate Discount?"}
          </h2>
          <p className="mt-2 text-gray-500 dark:text-gray-400 text-center text-sm leading-relaxed">
            Are you sure you want to{" "}
            <span className={`font-bold ${pendingToggle?.currentStatus ? "text-red-500" : "text-green-500"}`}>
              {pendingToggle?.currentStatus ? "deactivate" : "activate"}
            </span>{" "}
            this discount?
          </p>
          <div className="flex gap-3 mt-8">
            <Button
              onClick={() => { setShowToggleModal(false); setPendingToggle(null); }}
              variant="outline"
              className="flex-1 rounded-xl py-2.5"
            >
              Cancel
            </Button>
            <Button
              onClick={handleToggleStatus}
              disabled={isToggling}
                className="flex-1 rounded-xl py-2.5 font-semibold transition-all shadow-lg border-none !bg-accent-500 hover:!bg-accent-600 !text-white shadow-lg"
            >
              {isToggling ? (
                <span className="flex items-center justify-center gap-2">
                  <span className="size-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                  Updating...
                </span>
              ) : (
                pendingToggle?.currentStatus ? "Yes, Deactivate" : "Yes, Activate"
              )}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default DiscountTable;
