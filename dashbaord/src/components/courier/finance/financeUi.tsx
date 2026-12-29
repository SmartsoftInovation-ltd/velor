import { PILL, SHIPMENT_STATUS_LABELS, SHIPMENT_STATUS_TONES, TONE_CLASSES, type Tone } from "../shipmentMeta";
import type { ShipmentStatus } from "../types";

export const PANEL = "rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]";
export const HEAD = "text-xs font-semibold text-gray-500 dark:text-gray-400";
export const MONO = "truncate font-mono text-sm font-semibold text-gray-800 dark:text-white/90";
export const NUM = "text-sm tabular-nums text-gray-800 dark:text-white/90";

export const Pill = ({ tone, children }: { tone: Tone; children: string }) => (
  <span className={`${PILL} ${TONE_CLASSES[tone].pill}`}>
    <span className={`size-1.5 rounded-full ${TONE_CLASSES[tone].dot}`} aria-hidden="true" />
    {children}
  </span>
);

export const StatusPill = ({ status }: { status: ShipmentStatus }) => (
  <Pill tone={SHIPMENT_STATUS_TONES[status] ?? "neutral"}>{SHIPMENT_STATUS_LABELS[status] ?? "Unknown"}</Pill>
);
