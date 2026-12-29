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
export type ShipmentProvider = "steadfast" | "pathao";
export type DeliveryType = "home" | "hub";
export type CourierErrorCode = "SHIPMENT_EXISTS" | "SHIPMENT_NOT_ELIGIBLE" | "COURIER_VALIDATION_FAILED" | "COURIER_AUTH_FAILED"
  | "COURIER_ACCOUNT_RESTRICTED" | "COURIER_RATE_LIMITED" | "COURIER_SUSPENDED" | "COURIER_UNAVAILABLE" | "COURIER_DISABLED"
  | "COURIER_NOT_CONFIGURED" | "RECALL_NOT_ALLOWED" | "ACTION_NOT_SUPPORTED" | "REFRESH_TOO_SOON" | "RATE_LIMITED_LOCAL";
export type ServiceAlert = { code: string | null; message: string };
export type ShipmentActions = { canRefresh: boolean; canRetry: boolean; canCancelRequest: boolean; canRecall: boolean; canReceive: boolean;
  /** Pathao Sprint 3: "Check again" and the found-it / book-again choice on an unconfirmed booking (absent on older answers) */
  canCheck?: boolean; canResolve?: boolean };
export type ProviderCancelRequest = { reason: string | null; note: string | null; verifyStatus: string | null; requestedAt: string | null };
/** The shared return stages (Pathao fills `stage`; Steadfast only has its own providerStatus word) */
export type ReturnProgressStage = "processing" | "in_transit" | "received";
export type ReturnType = "return" | "paid-return" | "exchange" | "partial-delivery";
/** Provider-neutral return progress (backend returnProgressOf). providerStage is the courier's own step (Pathao "created").
 *  Optional fields: flags.returnProgress on older answers is only a word */
export type ReturnProgress = { stage?: ReturnProgressStage | null; providerStage?: string | null; providerStatus?: SteadfastReturnStatus | string | null;
  returnConsignmentId?: string | null; returnType?: ReturnType | string | null; reason?: string | null; at?: string | null };
export type ShipmentFlags = { cancelRequested: boolean; providerCancelRequest: ProviderCancelRequest | null;
  returnStatus: "pending" | "approved" | "processing" | "completed" | "cancelled" | null;
  /** The courier's return word, or (Pathao) the shared stage; read it with returnProgressOf */
  returnProgress: SteadfastReturnStatus | string | null; stale: boolean;
  /** Pathao Sprint 4 status-table flags (absent on Steadfast and older answers) */
  deliveryFailed?: boolean; exchange?: boolean; awaitsReturn?: boolean };
/** The charge quoted before booking beside the one the courier reports (actual == deliveryCharge; difference = actual − quoted).
 *  codPercentage is the quote's fraction (0.01 = 1%). quoted is null when there was no quote */
export type ShipmentFees = { quoted: number | null; quotedAt: string | null; codPercentage: number | null; actual: number | null;
  difference: number | null };
export type ShipmentError = { code: string; message: string; fields?: Record<string, string | string[]> | null };
export type Shipment = {
  id: string; orderId: string; invoice: string; provider: ShipmentProvider; status: ShipmentStatus; bucket: ShipmentBucket | null;
  providerStatus: string | null; consignmentId: string | null; trackingCode: string | null; trackingUrl: string | null;
  recipient: { name: string; phone: string; address: string }; codAmount: number; codCollected: number | null;
  deliveryCharge: number | null; deliveryType: DeliveryType; flags: ShipmentFlags; serviceAlert: ServiceAlert | null;
  error: ShipmentError | null; actions: ShipmentActions; lastSyncedAt: string | null; createdAt: string;
  createdBy: { id: string; name: string } | null;
  /** The courier booked it but saving failed (review H2): confirm it with "I found it", never book again */
  pendingConsignmentId?: string | null;
  /** When staff confirmed the returned parcel back in stock */
  returnReceivedAt: string | null;
  /** Pathao Sprint 4 (optional: absent on older answers) */
  fees?: ShipmentFees | null;
  returnProgress?: ReturnProgress | null;
  /** The courier's payment for this parcel: a Steadfast payout id or a Pathao payment invoice */
  payout?: { reference: string | null; paidAt: string | null } | null;
  /** When the last webhook moved this shipment */
  lastWebhookAt?: string | null;
  /** Checked by the single-shipment read (H9) and the returns list (H17); other lists leave it out */
  orderDeleted?: boolean;
};
export type CourierCapabilities = { cancel: boolean; sandbox: boolean; bulk: "sync" | "async" | "queued" | "none"; bulkMax: number;
  returnRequest: "recall" | "none"; chargeQuote: boolean; balance: boolean; payouts: boolean;
  webhookAuth: "hmac" | "sharedSecret" | "urlToken" | "signatureUnknown" | "none"; weightUnit: "kg" | "g" | null;
  statusSource: "poll" | "webhook"; locations: boolean; stores: boolean; invoiceLookup: boolean };
// Pathao pickup store, destination (city, zone, area) and price quote, as the planned Pathao endpoints return them
export type PathaoStore = { storeId: number; name: string | null; address: string | null; active: boolean;
  cityId: number | null; zoneId: number | null; isDefault: boolean; isDefaultReturn: boolean };
/** source: who picked it — staff in the form, the customer's last parcel (history) or the city matched from the address (auto) */
export type DestinationSource = "staff" | "history" | "auto";
export type PathaoDestination = { cityId: number; zoneId: number | null; areaId: number | null;
  cityName: string | null; zoneName: string | null; areaName: string | null; source: DestinationSource };
/** One city, zone or area from GET /courier-locations/:provider/...; the two flags come on areas only */
export type CourierLocation = { id: number; name: string; homeDelivery?: boolean; pickup?: boolean };
export type LocationLevel = "city" | "zone" | "area";
export type PathaoItemType = "parcel" | "document";
export type PathaoDeliverySpeed = "normal" | "on_demand";
/** POST /shipments/quote (PH1). cityId/zoneId are checked by the server, so a missing one comes back as a 422 */
export type QuoteInput = { provider: string; storeId?: string; itemType: PathaoItemType; deliverySpeed: PathaoDeliverySpeed;
  weightKg: number; cityId: number; zoneId: number; codAmount?: number };
/** codFeeEstimate = codAmount × codPercentage, computed on every call (codAmount is not part of the cache key) */
export type ChargeQuote = { finalPrice: number | null; price: number | null; discount: number | null; promoDiscount: number | null;
  additionalCharge: number | null; codPercentage: number | null; codEnabled: boolean; planId: number | null;
  codFeeEstimate: number | null; cachedAt: string };
/** GET /shipments/couriers: the couriers this store can book with. defaults only for couriers with capabilities.stores */
export type ConnectedCourier = { provider: string; label: string; capabilities: CourierCapabilities; environment: string | null;
  isDefault: boolean;
  defaults: { storeId: string | null; weightKg: number; itemType: PathaoItemType; deliverySpeed: PathaoDeliverySpeed } | null };
/** The preview's booking block for a courier with stores (Pathao): what will be sent unless staff change it */
export type PathaoBookingDefaults = { storeId: string | null; weightKg: number; itemType: PathaoItemType;
  deliverySpeed: PathaoDeliverySpeed; itemQuantity: number; destination: PathaoDestination | null };
/** Store-wide choices for every order of a Pathao bulk batch */
export type BulkOptions = { storeId?: string; weightKg?: number; itemType?: PathaoItemType; deliverySpeed?: PathaoDeliverySpeed };
export type HealthAlert = { code: "NO_SUCCESS_2H" | "BULK_FAILURE_RATE" | "WEBHOOK_UNSIGNED" | "WEBHOOK_SILENT" | "UNKNOWN_BOOKING_24H"; at: string };
export type CourierHealth = { authStatus: "unknown" | "ok" | "failed" | "restricted"; lastSuccessAt: string | null;
  lastWebhookAt: string | null; lastSignedWebhookAt: string | null; pausedUntil: string | null;
  pauseReason: "auth" | "restricted" | "lockout" | "manual" | null; providerSuspended: string | null;
  /** At most four, newest state of each kind */
  alerts: HealthAlert[];
  /** Pathao Sprint 4: the last webhook that could not be processed; cleared once one goes through */
  lastWebhookError?: WebhookHealthError | null };
export type WebhookHealthError = { code: string | null; message: string | null; at: string | null };

// Sprint 3 dashboard client (api.ts / queryKeys.ts / useCourierSocket)
export type EligibilityReason = { code: string; message: string };
export type FieldErrors = Record<string, string | string[]>;
export type ReadyOrder = { orderId: string; invoiceId: string | null; orderStatus: string; paymentStatus: string | null;
  recipient: { name: string | null; phone: string | null; address: string | null }; codAmount: number | null; itemsCount: number;
  createdAt: string | null; eligible: boolean; reasons: EligibilityReason[]; fields: FieldErrors; retryShipmentId: string | null };
export type ReadyQuery = { q?: string; from?: string; to?: string; status?: "Confirmed" | "Packaging" | "CourierPending";
  payment?: "cod" | "paid"; sort?: "newest" | "oldest"; limit?: number; cursor?: string; provider?: string };
export type Paged<T> = { items: T[]; nextCursor: string | null };
export type BookOverrides = { codAmount?: number; codReason?: string; note?: string; deliveryType?: DeliveryType; address?: string; phone?: string;
  /** Pathao only */
  storeId?: string; weightKg?: number; itemType?: PathaoItemType; deliverySpeed?: PathaoDeliverySpeed; itemQuantity?: number;
  /** null: none, Pathao matches the address */
  destination?: PathaoDestination | null };
export type BookingPreview = { eligible: boolean; reasons: EligibilityReason[]; invoice: string | null; codAmount: number | null;
  codOriginal: number | null; payload: Record<string, unknown> | null; fields: FieldErrors; warnings: string[];
  /** The failed booking to retry, when RETRY_EXISTING blocks the order */
  retryShipmentId?: string | null;
  /** Pathao Sprint 3: the courier this preview is for (absent on answers from before it) */
  provider?: string; label?: string; capabilities?: CourierCapabilities;
  /** Only for a courier with capabilities.stores */
  booking?: PathaoBookingDefaults };
export type CourierTestResult = { ok: true; detail: { current_balance: number | null } }
  | { ok: false; error: string; reason?: "AUTH_FAILED" | "RESTRICTED" | "RATE_LIMITED" | "UNREACHABLE"; retryAt?: string };
export type CourierSettingsView = { schema: SectionSchema; values: SectionValues; connected: boolean; health: CourierHealth;
  capabilities: CourierCapabilities; editable: string[];
  /** The address to paste into Steadfast; null when the store has no webhook key yet */
  webhookUrl: string | null;
  /** Masked: whether a token is set and its last four characters ("" when none); never the token */
  webhookToken: { isSet: boolean; last4: string; updatedAt: string | null } };
export type PathaoTestResult =
  | { ok: true; detail: { tokenIssued: boolean; storeFound: boolean; storeActive: boolean; storeCount: number } }
  | { ok: false; error: string;
      reason?: "AUTH_FAILED" | "RESTRICTED" | "RATE_LIMITED" | "NO_STORE" | "STORE_MISSING" | "STORE_INACTIVE" | "UNREACHABLE" | "NOT_CONFIGURED";
      retryAt?: string };
/** tokenExpiresAt: when the cached access token expires; null with no token. Never the token. */
export type PathaoSettingsView = CourierSettingsView & { health: CourierHealth & { tokenExpiresAt: string | null } };
/** P1: one store's courier health as the Platform Console reads it */
export type PlatformCourierHealth = { health: CourierHealth;
  webhook: { lastWebhookAt: string | null; lastSignedWebhookAt: string | null; rejected24h: number };
  counts: { active: number; attention: number; unknownBooking: number }; lastPollAt: string | null; courierV2: boolean; enabled: boolean };
export type ShipmentUpdatedEvent = { shipmentId: string; orderId: string; status: ShipmentStatus; providerStatus: string | null; trackingCode: string | null };
export type IntegrationStatusEvent = { provider: "steadfast" | "pathao" }
  & Pick<CourierHealth, "authStatus" | "pausedUntil" | "pauseReason" | "providerSuspended"> & Partial<Pick<CourierHealth, "alerts">>;
export type BookResult = { shipment: Shipment; httpStatus: 200 | 201 | 202; message: string };

// Sprint 4: bulk batches, shipment lists, attention queue, timeline
export type BatchStatus = "queued" | "running" | "completed" | "completed_with_errors" | "failed" | "cancelled";
export type BatchCounts = { booked: number; failed: number; skipped: number; pending: number; checking: number };
export type BulkStart = { batchId: string; total: number; accepted: number; skipped: { orderId: string; reason: string; message?: string }[]; round: number };
export type BatchFailure = { orderId: string; invoice: string | null; shipmentId: string | null; code: string | null; message: string | null };
export type BatchView = { id: string; status: BatchStatus; total: number; round: number; counts: BatchCounts; failed: BatchFailure[];
  skipped: { orderId: string; code: string | null }[]; checking: { orderId: string; invoice: string | null; shipmentId: string | null }[];
  startedAt: string | null; finishedAt: string | null; createdAt: string;
  /** The courier the batch books with (absent on batches from before Pathao) */
  provider?: string };
export type ShipmentQuery = { status?: string; q?: string; from?: string; to?: string; batch?: string; cursor?: string; limit?: number };
export type AttentionReason = "failed" | "stalled" | "unknown" | "exception" | "provider-cancel-request" | "stale";
export type ShipmentCounts = { all: number; byStatus: Record<ShipmentStatus, number>; attention: number;
  attentionByReason: Record<AttentionReason, number> };
export type AttentionItem = Shipment & { reason: AttentionReason; since: string; tries: number };
export type AttentionQuery = { reason?: AttentionReason; cursor?: string; limit?: number };
export type ShipmentEvent = { id: string; type: string; source: "dashboard" | "bulk" | "webhook" | "poll" | "tracking" | "system" | "staff";
  status: string | null; providerStatus: string | null; text: string | null; occurredAt: string; actor: { id: string | null; name: string | null } | null };
export type EventsView = { items: ShipmentEvent[]; trackingFetchedAt: string | null };
export type RefreshResult = { shipment: Shipment; eventsAdded: number; trackingFetchedAt: string | null };
export type CheckResult = { result: string; shipment?: Shipment; httpStatus: 200 | 202; message: string };
export type BatchProgressEvent = { batchId: string; status: BatchStatus; counts: BatchCounts };

// Sprint 5: cancel and recall, returns, overview, finance, integration logs
export type CancelResult = { shipment: Shipment; instructions: { portalUrl: string; phone: string } };
export type RecallResult = { shipment: Shipment; outcome: "requested" | "unconfirmed" };
export type ReturnsTab = "recalls" | "coming-back" | "to-receive" | "received";
export type ReturnItem = Shipment & { type: "recall" | "cancelled" | "partial" | "exchange"; stage: string | null };
export type ReturnsView = Paged<ReturnItem> & { counts: Record<ReturnsTab, number> };
export type ReturnsQuery = { tab: ReturnsTab; from?: string; to?: string; cursor?: string; limit?: number; provider?: string };
export type ReceiveLine = { productId: string; variantId: string | null; quantity: number };
export type Overview = {
  counts: { booked: number; inTransit: number; awaitingApproval: number; delivered: number; partiallyDelivered: number;
    cancelled: number; exception: number; failed: number };
  successRate: number | null; avgHoursToDeliver: number | null;
  cod: { booked: number; awaitingApproval: number; delivered: number; paidOut: number; outstanding: number; deliveryCharges: number;
    /** Delivered COD left out of outstanding: parcels finished before payout tracking started (migrated) */
    unreconciled?: number;
    /** Pathao Sprint 4: what the quotes said the delivery charges would be */
    quotedCharges?: number };
  daily: { date: string; booked: number; delivered: number; cancelled: number }[];
  attention: number;
  recentDelivered: { id: string; invoice: string; recipientName: string | null; codAmount: number; finalAt: string }[];
};
export type OverviewQuery = { from: string; to: string };
export type Payout = { paymentId: string; amount: number | null; charges: number | null; total: number | null; method: string | null;
  statusLabel: string | null; status: "ready" | "paid"; readyAt: string | null; paidAt: string | null; matchedShipments: number };
export type PayoutParcel = { invoice: string | null; consignmentId: string | null; codAmount: number | null; charge: number | null; shipment: Shipment | null };
export type PayoutDetail = { payout: Payout; parcels: PayoutParcel[] };
export type PayoutsQuery = { status?: "ready" | "paid"; from?: string; to?: string; cursor?: string; limit?: number };
export type CodRow = { id: string; invoice: string; consignmentId: string | null; status: ShipmentStatus; cod: number; collected: number | null;
  deliveryCharge: number | null; payment: string | null; paidAt: string | null;
  /** Pathao Sprint 4 (absent on older answers) */
  quotedCharge?: number | null; provider?: string };
export type CodReport = {
  summary: Overview["cod"] & { counts: { booked: number; delivered: number; paidOut: number } };
  items: CodRow[]; nextCursor: string | null;
};
export type CodReportQuery = { from?: string; to?: string; cursor?: string; limit?: number; provider?: string };
export type ApiLog = { id: string; operation: string; method: string | null; path: string | null; httpStatus: number | null; ok: boolean;
  durationMs: number | null; errorCode: string | null; shipmentId: string | null; invoice: string | null; createdAt: string;
  request: unknown; response: unknown };
export type WebhookLog = { id: string; receivedAt: string; authOk: boolean | null; signatureOk: boolean | null; result: string | null;
  parsed: { notificationType: string | null; consignmentId: string | null; invoice: string | null; status: string | null; updatedAt: string | null };
  shipmentId: string | null;
  /** Masked; only the owner role sees it */
  body: unknown };
export type LogsQuery = { type: "api" | "webhook"; ok?: boolean; from?: string; to?: string; shipmentId?: string; cursor?: string; limit?: number };
