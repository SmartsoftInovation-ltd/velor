import axiosSecure from "../../hooks/useAxiosSecure";
import { getApiErrorMessage } from "../../utils/apiError";
import type {
  BookOverrides, BookResult, BookingPreview, CourierSettingsView, CourierTestResult, Paged, ReadyOrder, ReadyQuery, Shipment,
} from "./types";

const SETTINGS = "/courier/settings/steadfast";

// The backend wraps every success as { statusCode, message, data }.
const unwrap = <T>(res: { data: { data: T } }): T => res.data.data;

const toBookResult = (res: { status: number; data: { message: string; data: Shipment } }): BookResult => ({
  shipment: res.data.data,
  httpStatus: res.status as BookResult["httpStatus"],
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
