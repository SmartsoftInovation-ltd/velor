import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { initSocket } from "../../../socket/socket";
import { useAuth } from "../../../context/AuthContext";
import { ck } from "../queryKeys";
import type { BatchCounts, BatchProgressEvent, BatchView, CourierHealth, CourierSettingsView, IntegrationStatusEvent, PathaoSettingsView, ShipmentUpdatedEvent } from "../types";

const SHIPMENT_UPDATED = "courier:shipment-updated";
const BATCH_PROGRESS = "courier:batch-progress";
const INTEGRATION_STATUS = "courier:integration-status";
const LIST_DEBOUNCE_MS = 1000;

// Everything no longer waiting for its chunk: the same measure the progress bar uses
const doneOf = (c: BatchCounts) => c.booked + c.failed + c.skipped + c.checking;

// Keeps the courier caches fresh from the server's push events. Handlers are
// removed by the same reference they were added with.
export function useCourierSocket(enabled: boolean): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled) return;
    const socket = initSocket();
    let timer: ReturnType<typeof setTimeout> | null = null;

    const onShipment = (e: ShipmentUpdatedEvent) => {
      queryClient.invalidateQueries({ queryKey: ck.shipment(e.shipmentId) });
      queryClient.invalidateQueries({ queryKey: ck.byOrder(e.orderId) });
      queryClient.invalidateQueries({ queryKey: ["order", e.orderId] });
      queryClient.invalidateQueries({ queryKey: ck.events(e.shipmentId) });
      // Lists change in bursts (bulk sync): one refetch after the burst settles
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        queryClient.invalidateQueries({ queryKey: ck.readyAll() });
        queryClient.invalidateQueries({ queryKey: ck.shipmentsAll() });
        queryClient.invalidateQueries({ queryKey: ck.countsAll() });
        queryClient.invalidateQueries({ queryKey: ck.attentionAll() });
        queryClient.invalidateQueries({ queryKey: ck.returnsAll() });
        queryClient.invalidateQueries({ queryKey: ck.overviewAll() });
        queryClient.invalidateQueries({ queryKey: ck.codReportAll() });
        queryClient.invalidateQueries({ queryKey: ["orders"] });
      }, LIST_DEBOUNCE_MS);
    };

    const onIntegration = (e: IntegrationStatusEvent) => {
      const { authStatus, pausedUntil, pauseReason, providerSuspended, alerts } = e;
      // An event that carries no alerts leaves the cached ones alone
      const patch = { authStatus, pausedUntil, pauseReason, providerSuspended, ...(alerts && { alerts }) };
      // Each courier has its own caches. Pathao's view also carries tokenExpiresAt, which the event does not:
      // spreading the old health keeps it. An empty cache stays empty.
      if (e.provider === "pathao") {
        queryClient.setQueryData<PathaoSettingsView>(ck.pathaoSettings(), (old) => old && { ...old, health: { ...old.health, ...patch } });
        // The courier pages' Pathao banner (webhook fields are not in the event, so they stay as read)
        queryClient.setQueryData<CourierHealth | null>(ck.health("pathao"), (old) => old && { ...old, ...patch });
        return;
      }
      queryClient.setQueryData<CourierHealth>(ck.health(), (old) => old && { ...old, ...patch });
      queryClient.setQueryData<CourierSettingsView>(ck.settings(), (old) => old && { ...old, health: { ...old.health, ...patch } });
    };

    // Patch status and counts at once; the failed/skipped lists come from the refetch.
    // Events can arrive out of order: one that reports less work done than the cache already shows
    // is stale and is skipped. The invalidate still follows, so the refetch settles the truth.
    const onBatch = (e: BatchProgressEvent) => {
      queryClient.setQueryData<BatchView>(ck.batch(e.batchId), (old) =>
        old && doneOf(e.counts) >= doneOf(old.counts) ? { ...old, status: e.status, counts: e.counts } : old);
      queryClient.invalidateQueries({ queryKey: ck.batch(e.batchId) });
    };

    socket.on(SHIPMENT_UPDATED, onShipment);
    socket.on(BATCH_PROGRESS, onBatch);
    socket.on(INTEGRATION_STATUS, onIntegration);
    return () => {
      socket.off(SHIPMENT_UPDATED, onShipment);
      socket.off(BATCH_PROGRESS, onBatch);
      socket.off(INTEGRATION_STATUS, onIntegration);
      if (timer) clearTimeout(timer);
    };
  }, [enabled, queryClient]);
}

export const CourierSocketBridge = () => {
  useCourierSocket(Boolean(useAuth().features?.courierV2));
  return null;
};
