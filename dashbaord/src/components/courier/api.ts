import axiosSecure from "../../hooks/useAxiosSecure";
import { getApiErrorMessage } from "../../utils/apiError";
import type {
  ApiLog, AttentionItem, AttentionQuery, BatchView, BookOverrides, BookResult, BookingPreview, BulkStart, CancelResult, CheckResult,
  CodReport, CodReportQuery, CourierHealth, CourierSettingsView, CourierTestResult, EventsView, LogsQuery, Overview, OverviewQuery, Paged,
  Payout, PayoutDetail, PayoutsQuery, ReadyOrder, ReadyQuery, ReceiveLine, RecallResult, RefreshResult, ReturnsQuery, ReturnsView, Shipment,
  ShipmentCounts, ShipmentQuery, WebhookLog,
} from "./types";

const SETTINGS = "/courier/settings/steadfast";
const FINANCE = "/courier-finance";

// The backend wraps every success as { statusCode, message, data }.
// unreconciled: the amount the file's closing note says was left out of Outstanding (null: no note)
export type CsvDownload = { blob: Blob; truncated: boolean; unreconciled: number | null };

const unwrap = <T>(res: { data: { data: T } }): T => res.data.data;

const toBookResult = (res: { status: number; data: { message: string; data: Shipment } }): BookResult => ({
  shipment: res.data.data,
  httpStatus: res.status as BookResult["httpStatus"],
  message: res.data.message,
});

const toCheckResult = (res: { status: number; data: { message: string; data: { result?: string; shipment?: Shipment } } }): CheckResult => ({
  // a 202 ("already being checked") carries no result: another run owns the outcome
  result: res.data.data.result ?? "checking",
  shipment: res.data.data.shipment,
  httpStatus: res.status as CheckResult["httpStatus"],
  message: res.data.message,
});

export const courierApi = {
  settings: async () => unwrap<CourierSettingsView>(await axiosSecure.get(SETTINGS)),
  saveSettings: async (patch: Record<string, unknown>) => unwrap<CourierSettingsView>(await axiosSecure.patch(SETTINGS, patch)),
  test: async () => unwrap<CourierTestResult>(await axiosSecure.post(`${SETTINGS}/test`)),
  ready: async (q: ReadyQuery) => unwrap<Paged<ReadyOrder>>(await axiosSecure.get("/shipments/ready", { params: q })),
  // shipmentId: preview the retry of that failed shipment instead of a new booking
  preview: async (orderId: string, overrides?: BookOverrides, shipmentId?: string | null) =>
    unwrap<BookingPreview>(await axiosSecure.post(
      "/shipments/preview",
      shipmentId ? { orderId, shipmentId, overrides } : { orderId, overrides },
    )),
  book: async (orderId: string, overrides?: BookOverrides) =>
    toBookResult(await axiosSecure.post("/shipments", { orderId, overrides })),
  retry: async (shipmentId: string, overrides?: BookOverrides) =>
    toBookResult(await axiosSecure.post(`/shipments/${shipmentId}/retry`, { overrides })),
  byOrder: async (orderId: string) => unwrap<{ items: Shipment[] }>(await axiosSecure.get(`/shipments/by-order/${orderId}`)),
  shipment: async (id: string) => unwrap<Shipment>(await axiosSecure.get(`/shipments/${id}`)),
  bulk: async (orderIds: string[]) => unwrap<BulkStart>(await axiosSecure.post("/shipments/bulk", { orderIds })),
  batch: async (id: string) => unwrap<BatchView>(await axiosSecure.get(`/shipments/batches/${id}`)),
  retryFailed: async (id: string) => unwrap<BulkStart>(await axiosSecure.post(`/shipments/batches/${id}/retry-failed`)),
  shipments: async (q: ShipmentQuery) => unwrap<Paged<Shipment>>(await axiosSecure.get("/shipments", { params: q })),
  counts: async (q: Omit<ShipmentQuery, "status" | "q" | "cursor" | "limit">) =>
    unwrap<ShipmentCounts>(await axiosSecure.get("/shipments/counts", { params: q })),
  attention: async (q: AttentionQuery) => unwrap<Paged<AttentionItem>>(await axiosSecure.get("/shipments/attention", { params: q })),
  events: async (id: string) => unwrap<EventsView>(await axiosSecure.get(`/shipments/${id}/events`)),
  refresh: async (id: string) => unwrap<RefreshResult>(await axiosSecure.post(`/shipments/${id}/refresh`)),
  check: async (id: string) => toCheckResult(await axiosSecure.post(`/shipments/${id}/check`)),

  // Sprint 5. Health is readable by booking staff (courier-delivery:view), unlike settings.
  health: async () => unwrap<{ health: CourierHealth }>(await axiosSecure.get("/shipments/health")).health,
  cancelRequest: async (id: string, reason: string) =>
    unwrap<CancelResult>(await axiosSecure.post(`/shipments/${id}/cancel-request`, { reason })),
  recall: async (id: string, reason: string) =>
    unwrap<RecallResult>(await axiosSecure.post(`/shipments/${id}/return-request`, { reason })),
  returns: async (q: ReturnsQuery) => unwrap<ReturnsView>(await axiosSecure.get("/shipments/returns", { params: q })),
  // nothingBack (F7): close the parcel with nothing restocked; sent only when true
  receive: async (id: string, lines: ReceiveLine[], note?: string, nothingBack?: boolean) =>
    unwrap<{ shipment: Shipment; received: ReceiveLine[]; units?: number }>(
      await axiosSecure.post(`/shipments/${id}/receive`, nothingBack ? { lines, note, nothingBack: true } : { lines, note }),
    ),
  overview: async (q: OverviewQuery) => unwrap<Overview>(await axiosSecure.get("/shipments/overview", { params: q })),
  balance: async () => unwrap<{ balance: number; cachedAt: string }>(await axiosSecure.get(`${FINANCE}/steadfast/balance`)),
  payouts: async (q: PayoutsQuery) =>
    unwrap<Paged<Payout> & { lastSyncedAt: string | null }>(await axiosSecure.get(`${FINANCE}/steadfast/payouts`, { params: q })),
  payout: async (paymentId: string) =>
    unwrap<PayoutDetail>(await axiosSecure.get(`${FINANCE}/steadfast/payouts/${encodeURIComponent(paymentId)}`)),
  codReport: async (q: CodReportQuery) => unwrap<CodReport>(await axiosSecure.get(`${FINANCE}/cod-report`, { params: q })),
  // The CSV is not wrapped in { data }: the file itself, up to a server cap. When the cap cut it short the server
  // sets X-Truncated and the file's last line says so; the name is built by the caller from its dates.
  codReportCsv: async (q: Omit<CodReportQuery, "cursor" | "limit">): Promise<CsvDownload> => {
    const res = await axiosSecure.get<Blob>(`${FINANCE}/cod-report`, { params: { ...q, format: "csv" }, responseType: "blob" });
    const headers = (res.headers ?? {}) as Record<string, unknown>;
    const left = Number(headers["x-unreconciled"]);
    return {
      blob: res.data,
      truncated: String(headers["x-truncated"] ?? "").toLowerCase() === "true",
      unreconciled: headers["x-unreconciled"] !== undefined && Number.isFinite(left) ? left : null,
    };
  },
  logs: async (q: LogsQuery) => unwrap<Paged<ApiLog | WebhookLog>>(await axiosSecure.get(`${SETTINGS}/logs`, { params: q })),
  // The new token is in this answer only; the previous one keeps working until previousValidUntil
  rotateWebhookToken: async () =>
    unwrap<{ token: string; previousValidUntil: string | null }>(await axiosSecure.post(`${SETTINGS}/webhook-token`)),
};

export type CourierError = { status: number | null; code: string | null; message: string; data: Record<string, unknown> | null };

// Reads the backend's error envelope: { statusCode, message, code?, data? }
export const courierErrorOf = (error: unknown): CourierError => {
  const res = (error as { response?: { status?: number; data?: { code?: unknown; data?: unknown } } })?.response;
  const body = res?.data;
  const data = body && typeof body === "object" && body.data && typeof body.data === "object" && !Array.isArray(body.data)
    ? (body.data as Record<string, unknown>) : null;
  return {
    status: typeof res?.status === "number" ? res.status : null,
    code: typeof body?.code === "string" ? body.code : null,
    message: getApiErrorMessage(error),
    data,
  };
};
