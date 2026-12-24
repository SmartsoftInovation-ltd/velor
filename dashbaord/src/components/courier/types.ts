import type { SectionSchema, SectionValues } from "../../pages/Settings/StoreSettings/types";
// Mirrors the planned Shipment API (internal-api-contracts section 2). Status values match the backend constants.
export type ShipmentStatus = "booking" | "booked" | "unknown_booking" | "failed" | "in_transit" | "on_hold"
  | "awaiting_approval" | "delivered" | "partially_delivered" | "cancelled" | "exception";
export type ShipmentBucket = "booked" | "in_transit" | "awaiting_approval" | "final" | "returning" | "returned" | "exception";
export type SteadfastStatus = "in_review" | "pending" | "hold" | "delivered_approval_pending" | "partial_delivered_approval_pending"
  | "cancelled_approval_pending" | "unknown_approval_pending" | "delivered" | "partial_delivered" | "cancelled" | "exceptional" | "unknown";
// "proccessing" is Steadfast's own spelling; the correct spelling is not recognised
export type SteadfastReturnStatus = "partial_delivered_return_proccessing" | "partial_delivered_return_rider_assigned"
  | "partial_delivered_return_received" | "cancelled_return_proccessing" | "cancelled_return_rider_assigned" | "cancelled_return_received";
export type DeliveryType = "home" | "hub";
export type CourierErrorCode = "SHIPMENT_EXISTS" | "SHIPMENT_NOT_ELIGIBLE" | "COURIER_VALIDATION_FAILED" | "COURIER_AUTH_FAILED"
  | "COURIER_ACCOUNT_RESTRICTED" | "COURIER_RATE_LIMITED" | "COURIER_SUSPENDED" | "COURIER_UNAVAILABLE" | "COURIER_DISABLED"
  | "COURIER_NOT_CONFIGURED" | "RECALL_NOT_ALLOWED" | "ACTION_NOT_SUPPORTED" | "REFRESH_TOO_SOON" | "RATE_LIMITED_LOCAL";
export type ServiceAlert = { code: string | null; message: string };
export type ShipmentActions = { canRefresh: boolean; canRetry: boolean; canCancelRequest: boolean; canRecall: boolean; canReceive: boolean };
export type ProviderCancelRequest = { reason: string | null; note: string | null; verifyStatus: string | null; requestedAt: string | null };
export type ShipmentFlags = { cancelRequested: boolean; providerCancelRequest: ProviderCancelRequest | null;
  returnStatus: "pending" | "approved" | "processing" | "completed" | "cancelled" | null;
  returnProgress: SteadfastReturnStatus | null; stale: boolean };
export type ShipmentError = { code: string; message: string; fields?: Record<string, string | string[]> | null };
export type Shipment = {
  id: string; orderId: string; invoice: string; provider: "steadfast"; status: ShipmentStatus; bucket: ShipmentBucket | null;
  providerStatus: string | null; consignmentId: string | null; trackingCode: string | null; trackingUrl: string | null;
  recipient: { name: string; phone: string; address: string }; codAmount: number; codCollected: number | null;
  deliveryCharge: number | null; deliveryType: DeliveryType; flags: ShipmentFlags; serviceAlert: ServiceAlert | null;
  error: ShipmentError | null; actions: ShipmentActions; lastSyncedAt: string | null; createdAt: string;
  createdBy: { id: string; name: string } | null;
};
export type CourierCapabilities = { cancel: boolean; sandbox: boolean; bulk: "sync" | "async" | "none"; bulkMax: number;
  returnRequest: "recall" | "none"; chargeQuote: boolean; balance: boolean; payouts: boolean;
  webhookAuth: "hmac" | "sharedSecret" | "urlToken" | "signatureUnknown" | "none"; weightUnit: "kg" | "g" | null };
export type CourierHealth = { authStatus: "unknown" | "ok" | "failed" | "restricted"; lastSuccessAt: string | null;
  lastWebhookAt: string | null; lastSignedWebhookAt: string | null; pausedUntil: string | null;
  pauseReason: "auth" | "restricted" | "lockout" | "manual" | null; providerSuspended: string | null };

// Sprint 3 dashboard client (api.ts / queryKeys.ts / useCourierSocket)
export type EligibilityReason = { code: string; message: string };
export type FieldErrors = Record<string, string | string[]>;
export type ReadyOrder = { orderId: string; invoiceId: string | null; orderStatus: string; paymentStatus: string | null;
  recipient: { name: string | null; phone: string | null; address: string | null }; codAmount: number | null; itemsCount: number;
  createdAt: string | null; eligible: boolean; reasons: EligibilityReason[]; fields: FieldErrors; retryShipmentId: string | null };
export type ReadyQuery = { q?: string; from?: string; to?: string; status?: "Confirmed" | "Packaging" | "CourierPending";
  payment?: "cod" | "paid"; sort?: "newest" | "oldest"; limit?: number; cursor?: string };
export type Paged<T> = { items: T[]; nextCursor: string | null };
export type BookOverrides = { codAmount?: number; codReason?: string; note?: string; deliveryType?: DeliveryType; address?: string; phone?: string };
export type BookingPreview = { eligible: boolean; reasons: EligibilityReason[]; invoice: string | null; codAmount: number | null;
  codOriginal: number | null; payload: Record<string, unknown> | null; fields: FieldErrors; warnings: string[];
  /** The failed booking to retry, when RETRY_EXISTING blocks the order */
  retryShipmentId?: string | null };
export type CourierTestResult = { ok: true; detail: { current_balance: number | null } }
  | { ok: false; error: string; reason?: "AUTH_FAILED" | "RESTRICTED" | "RATE_LIMITED" | "UNREACHABLE"; retryAt?: string };
export type CourierSettingsView = { schema: SectionSchema; values: SectionValues; connected: boolean; health: CourierHealth;
  capabilities: CourierCapabilities; editable: string[] };
export type ShipmentUpdatedEvent = { shipmentId: string; orderId: string; status: ShipmentStatus; providerStatus: string | null; trackingCode: string | null };
export type IntegrationStatusEvent = { provider: "steadfast" } & Pick<CourierHealth, "authStatus" | "pausedUntil" | "pauseReason" | "providerSuspended">;
export type BookResult = { shipment: Shipment; httpStatus: 200 | 201 | 202; message: string };

// Sprint 4: bulk batches, shipment lists, attention queue, timeline
export type BatchStatus = "queued" | "running" | "completed" | "completed_with_errors" | "failed" | "cancelled";
export type BatchCounts = { booked: number; failed: number; skipped: number; pending: number; checking: number };
export type BulkStart = { batchId: string; total: number; accepted: number; skipped: { orderId: string; reason: string; message?: string }[]; round: number };
export type BatchFailure = { orderId: string; invoice: string | null; shipmentId: string | null; code: string | null; message: string | null };
export type BatchView = { id: string; status: BatchStatus; total: number; round: number; counts: BatchCounts; failed: BatchFailure[];
  skipped: { orderId: string; code: string | null }[]; checking: { orderId: string; invoice: string | null; shipmentId: string | null }[];
  startedAt: string | null; finishedAt: string | null; createdAt: string };
export type ShipmentQuery = { status?: string; q?: string; from?: string; to?: string; batch?: string; cursor?: string; limit?: number };
export type ShipmentCounts = { all: number; byStatus: Record<ShipmentStatus, number>; attention: number };
export type AttentionReason = "failed" | "stalled" | "unknown" | "exception" | "provider-cancel-request" | "stale";
export type AttentionItem = Shipment & { reason: AttentionReason; since: string; tries: number };
export type AttentionQuery = { reason?: AttentionReason; cursor?: string; limit?: number };
export type ShipmentEvent = { id: string; type: string; source: "dashboard" | "bulk" | "webhook" | "poll" | "tracking" | "system" | "staff";
  status: string | null; providerStatus: string | null; text: string | null; occurredAt: string; actor: { id: string | null; name: string | null } | null };
export type EventsView = { items: ShipmentEvent[]; trackingFetchedAt: string | null };
export type RefreshResult = { shipment: Shipment; eventsAdded: number; trackingFetchedAt: string | null };
export type CheckResult = { result: string; shipment?: Shipment; httpStatus: 200 | 202; message: string };
export type BatchProgressEvent = { batchId: string; status: BatchStatus; counts: BatchCounts };
