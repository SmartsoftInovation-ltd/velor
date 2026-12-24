import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { initSocket } from "../../../socket/socket";
import { useAuth } from "../../../context/AuthContext";
import { ck } from "../queryKeys";
import type { CourierSettingsView, IntegrationStatusEvent, ShipmentUpdatedEvent } from "../types";

const SHIPMENT_UPDATED = "courier:shipment-updated";
const INTEGRATION_STATUS = "courier:integration-status";
const LIST_DEBOUNCE_MS = 1000;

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
      // Lists change in bursts (bulk sync): one refetch after the burst settles
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        queryClient.invalidateQueries({ queryKey: ck.readyAll() });
        queryClient.invalidateQueries({ queryKey: ["orders"] });
      }, LIST_DEBOUNCE_MS);
    };

    const onIntegration = (e: IntegrationStatusEvent) => {
      const { authStatus, pausedUntil, pauseReason, providerSuspended } = e;
      queryClient.setQueryData<CourierSettingsView>(ck.settings(), (old) =>
        old && { ...old, health: { ...old.health, authStatus, pausedUntil, pauseReason, providerSuspended } });
    };

    socket.on(SHIPMENT_UPDATED, onShipment);
    socket.on(INTEGRATION_STATUS, onIntegration);
    return () => {
      socket.off(SHIPMENT_UPDATED, onShipment);
      socket.off(INTEGRATION_STATUS, onIntegration);
      if (timer) clearTimeout(timer);
    };
  }, [enabled, queryClient]);
}

export const CourierSocketBridge = () => {
  useCourierSocket(Boolean(useAuth().features?.courierV2));
  return null;
};
