import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import moment from "moment";
import { Link } from "react-router";
import { MdDelete, MdOutlineLocalShipping } from "react-icons/md";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "../../ui/table";
import Input from "../../form/input/InputField";
import Button from "../../ui/button/Button";
import Badge from "../../ui/badge/Badge";
import { Modal } from "../../ui/modal";
import ShippingInfo from "../OrderTable/ShippingInfo";
import MobileCardList from "../../common/MobileCardList";
import MobileCardRow from "../../common/MobileCardRow";
import axiosSecure from "../../../hooks/useAxiosSecure";
import useIsMobile from "../../../hooks/useIsMobile";
import { initSocket } from "../../../socket/socket";
import { showApiError } from "../../../utils/apiError";
import { scopedStorageKey } from "../../../lib/session";
import { takaRounded } from "../../courier/money";

interface Order {
  createdAt: string;
  totalAmount: string | number;
  items: any[];
  _id: any;
  guestId?: string | null;
  shippingInfo: any;
  invoiceId: string;
  finalAmount: number;
  discountAmount: number;
  deliveryCharge: { deliveryCharge: number };
  orderStatus: string;
}

const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-gray-900";
const headCell = "px-5 py-3 text-start text-theme-xs font-medium uppercase text-gray-500 dark:text-gray-400";

// Packers pick by SKU: a single-variant item carries the product's SKU, any other the variant's
const itemSku = (item: any): string =>
  (item?.orderType === "singlevariant" ? item?.product?.sku : item?.variant?.sku) || "—";

const OrderItems = ({ items }: { items: any[] | undefined }) =>
  items?.length ? (
    <ul className="space-y-2">
      {items.map((item: any, i: number) => {
        const images: string[] = [...(item?.product?.image ?? []), ...(item?.variant?.image ? [item.variant.image] : [])];
        const lineTotal = Number(item.totalPrice ?? (Number(item.quantity) || 0) * (Number(item.retailPrice) || 0));
        return (
          <li key={item._id ?? i} className="flex items-start gap-2">
            {images.length > 0 && (
              <span className="flex shrink-0 gap-1">
                {images.map((src, idx) => (
                  <img key={idx} src={src} alt="" className="size-10 rounded object-cover" />
                ))}
              </span>
            )}
            <span>
              <span className="font-medium">
                {item?.product?.name || ""} {item?.variant?.variantName || ""}
              </span>
              <span className="block text-xs text-gray-600 dark:text-gray-400">SKU: {itemSku(item)}</span>
              <span className="block text-xs text-gray-500">
                {[item?.color, item?.size].filter(Boolean).join(" · ") || "—"} · {item.quantity} × {takaRounded(Number(item.retailPrice) || 0)} = {takaRounded(lineTotal || 0)}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  ) : (
    <p className="italic text-gray-500">No items found.</p>
  );

// Pending web orders, sent to Pathao one at a time. Pathao is the only courier
// here: Steadfast is booked from Courier → Ready to ship.
export default function PathaoBookingTable() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [query, setQuery] = useState("");
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [notConfigured, setNotConfigured] = useState(false);
  const isMobile = useIsMobile();

  const fetchOrders = async () => {
    try {
      const { data } = await axiosSecure.get(`/order/getallcourierpendingorder`);
      setOrders(data.data ?? []);
    } catch (error) {
      showApiError(error, "Error fetching orders");
    }
  };

  useEffect(() => {
    fetchOrders();
    const socket = initSocket();
    // Named handlers, removed by reference: a bare off("orderPlaced") would also drop the
    // header notifications' and the order list's listeners on the shared socket.
    // Most emitters send { invoiceId, finalAmount } without the order, and only CourierPending
    // orders belong here, so the list is reloaded rather than the payload prepended.
    const onOrderPlaced = (data: any) => {
      toast.success(data?.message || "New order received!");
      fetchOrders();
    };
    // A reconnect may have missed orders: reload then too (no toast)
    const onConnect = () => {
      fetchOrders();
    };
    socket.on("orderPlaced", onOrderPlaced);
    socket.on("connect", onConnect);
    return () => {
      socket.off("orderPlaced", onOrderPlaced);
      socket.off("connect", onConnect);
    };
  }, []);

  const handleDelete = async () => {
    if (isDeleting) return;
    setIsDeleting(true);
    try {
      await axiosSecure.delete(`/order/delete-Order/${deleteId}`);
      toast.success("Order deleted successfully.");
      fetchOrders();
    } catch (error) {
      showApiError(error, "Failed to delete the order. Please try again.");
    } finally {
      setIsDeleting(false);
      setDeleteId(null);
    }
  };

  const handleSend = async (orderId: string) => {
    if (!orderId) return toast.error("Invalid order ID!");
    if (sendingId) return;
    setSendingId(orderId);
    // The server books with the store's Pathao settings. A merchant id an old dashboard saved
    // in this browser is still sent for older servers; a missing one never blocks the send.
    const merchantId = localStorage.getItem(scopedStorageKey("merchantId_pathao"));
    try {
      const { data } = await axiosSecure.post("/courier/pathao-create-order", merchantId ? { merchantId, orderId } : { orderId });
      setNotConfigured(false);
      toast.success(data.message || "Order sent to courier successfully!");
      fetchOrders();
    } catch (error: any) {
      if (error?.response?.data?.code === "COURIER_NOT_CONFIGURED") {
        setNotConfigured(true);
        toast.error("Pathao is not set up — open Courier Settings");
      } else {
        toast.error(error.response?.data?.message || "Failed to send order to courier!");
      }
    } finally {
      setSendingId(null);
    }
  };

  const needle = query.trim().toLowerCase();
  const rows = needle
    ? orders.filter((o) =>
        [o.invoiceId, o.shippingInfo?.fullName, o.shippingInfo?.phone].some((v) => String(v ?? "").toLowerCase().includes(needle)),
      )
    : orders;

  const sendButton = (order: Order, className: string) => (
    <Button
      className={`${className} ${focusRing}`}
      onClick={() => handleSend(order._id.toString())}
      disabled={sendingId !== null}
      size="sm"
      aria-label={`Send ${order.invoiceId} to Pathao`}
      title="Send to Pathao"
    >
      <MdOutlineLocalShipping aria-hidden="true" className="text-brand-700" />
    </Button>
  );
  const deleteButton = (order: Order, className: string) => (
    <Button
      onClick={() => setDeleteId(order._id)}
      size="sm"
      className={`${className} !bg-error-500 !text-white hover:!bg-error-600 ${focusRing}`}
      aria-label={`Delete order ${order.invoiceId}`}
      title="Delete order"
    >
      <MdDelete aria-hidden="true" />
    </Button>
  );

  return (
    <div>
      <div className="mb-5 grid grid-cols-1 gap-4 md:grid-cols-2 md:items-end">
        <div>
          <label htmlFor="pathao-order-search" className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">
            Find an order
          </label>
          <Input
            id="pathao-order-search"
            placeholder="Invoice, customer name or phone"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {notConfigured && (
          <p role="alert" className="rounded-md bg-warning-50 px-3 py-2 text-sm text-warning-700 dark:bg-warning-500/15 dark:text-warning-400 md:col-span-2">
            Pathao is not set up for this store. Open{" "}
            <Link to="/courier/settings" className={`font-medium underline underline-offset-2 ${focusRing} rounded`}>
              Courier Settings
            </Link>{" "}
            to add it.
          </p>
        )}
      </div>

      {isMobile ? (
        <MobileCardList
          items={rows}
          getKey={(order) => order._id}
          emptyMessage="No orders found"
          renderCard={(order) => (
            <div>
              <div className="mb-2 flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-gray-800 dark:text-white/90">{order.invoiceId}</h3>
                  <span className="text-xs text-gray-500">{moment(order.createdAt).format("YYYY-MM-DD HH:mm")}</span>
                </div>
                <Badge color="orange">{order.orderStatus}</Badge>
              </div>
              <div className="mb-2">
                <ShippingInfo order={order} />
              </div>
              <MobileCardRow label="Customer Type">
                <Badge color={order.guestId ? "orange" : "info"}>{order.guestId ? "Guest" : "User"}</Badge>
              </MobileCardRow>
              <div className="mb-2">
                <OrderItems items={order.items} />
              </div>
              <MobileCardRow label="Total">{takaRounded(Number(order.totalAmount) || 0)}</MobileCardRow>
              <MobileCardRow label="Discount">-{takaRounded(order.discountAmount || 0)}</MobileCardRow>
              <MobileCardRow label="Delivery">+{takaRounded(order.deliveryCharge?.deliveryCharge || 0)}</MobileCardRow>
              <MobileCardRow label="Final">{takaRounded(order.finalAmount || 0)}</MobileCardRow>
              <div className="mt-3 flex items-center justify-end gap-2 border-t border-gray-100 pt-3 dark:border-white/5">
                {sendButton(order, "max-md:size-11 p-0")}
                {deleteButton(order, "max-md:size-11 p-0")}
              </div>
            </div>
          )}
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]">
          <div className="max-w-full overflow-x-auto">
            <Table>
              <TableHeader className="border-b border-gray-100 dark:border-white/[0.05]">
                <TableRow>
                  <TableCell isHeader className={headCell}>Invoice</TableCell>
                  <TableCell isHeader className={headCell}>Customer</TableCell>
                  <TableCell isHeader className={headCell}>Products</TableCell>
                  <TableCell isHeader className={headCell}>Amount</TableCell>
                  <TableCell isHeader className={headCell}>Status</TableCell>
                  <TableCell isHeader className={headCell}>Actions</TableCell>
                </TableRow>
              </TableHeader>
              <TableBody className="divide-y divide-gray-200 dark:divide-white/[0.05]">
                {rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="px-5 py-8 text-center text-sm text-gray-500">
                      No orders found
                    </TableCell>
                  </TableRow>
                )}
                {rows.map((order) => (
                  <TableRow key={order._id} className="hover:bg-gray-50 dark:text-gray-400 dark:hover:bg-white/[0.03]">
                    <TableCell className="px-5 py-3 text-theme-sm">
                      <p className="font-medium text-gray-800 dark:text-white/90">{order.invoiceId}</p>
                      <p className="text-gray-600 dark:text-gray-400">{moment(order.createdAt).format("YYYY-MM-DD HH:mm")}</p>
                      <p className="text-xs italic text-gray-500">{moment(order.createdAt).fromNow()}</p>
                    </TableCell>
                    <TableCell className="px-5 py-3 text-theme-sm">
                      <ShippingInfo order={order} />
                      <Badge color={order.guestId ? "orange" : "info"}>{order.guestId ? "Guest" : "User"}</Badge>
                    </TableCell>
                    <TableCell className="px-5 py-3 text-theme-sm">
                      <OrderItems items={order.items} />
                    </TableCell>
                    <TableCell className="px-5 py-3 text-theme-sm">
                      <dl className="space-y-0.5">
                        <div className="flex justify-between gap-4"><dt>Total</dt><dd>{takaRounded(Number(order.totalAmount) || 0)}</dd></div>
                        <div className="flex justify-between gap-4"><dt>Discount</dt><dd>-{takaRounded(order.discountAmount || 0)}</dd></div>
                        <div className="flex justify-between gap-4"><dt>Delivery</dt><dd>+{takaRounded(order.deliveryCharge?.deliveryCharge || 0)}</dd></div>
                        <div className="flex justify-between gap-4 border-t pt-1 font-semibold"><dt>Final</dt><dd>{takaRounded(order.finalAmount || 0)}</dd></div>
                      </dl>
                    </TableCell>
                    <TableCell className="px-5 py-3 text-theme-sm">
                      <Badge color="orange">{order.orderStatus}</Badge>
                    </TableCell>
                    <TableCell className="px-5 py-3 text-theme-sm">
                      <div className="flex items-center gap-2">
                        {sendButton(order, "")}
                        {deleteButton(order, "")}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      <Modal isOpen={deleteId !== null} onClose={() => setDeleteId(null)} ariaLabelledBy="pathao-delete-title">
        <div className="rounded-lg bg-white p-6 shadow-lg">
          <h2 id="pathao-delete-title" className="text-lg font-bold">Delete this order?</h2>
          <p className="mt-2 text-gray-600">This removes the order for good.</p>
          <div className="mt-4 flex justify-end gap-x-2">
            <Button onClick={handleDelete} disabled={isDeleting} className={`!bg-error-500 !text-white hover:!bg-error-600 ${focusRing}`}>
              {isDeleting ? "Deleting…" : "Delete"}
            </Button>
            <Button onClick={() => setDeleteId(null)} className={focusRing}>
              Keep
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
