import { useCallback } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";

/** The query param that opens a shipment's detail, so the back button closes it */
export const SHIPMENT_PARAM = "shipment";

type OpenedHere = { shipmentOpenedHere?: boolean } | null;

/**
 * Reads and writes `?shipment=<id>`. Opening pushes a history entry; closing goes back
 * when this screen pushed it, and otherwise (a pasted link) drops the param in place.
 */
export function useShipmentParam() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const openedHere = Boolean((location.state as OpenedHere)?.shipmentOpenedHere);

  const open = useCallback((id: string) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set(SHIPMENT_PARAM, id);
      return next;
    }, { state: { shipmentOpenedHere: true } });
  }, [setParams]);

  const close = useCallback(() => {
    if (openedHere) {
      navigate(-1);
      return;
    }
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete(SHIPMENT_PARAM);
      return next;
    }, { replace: true });
  }, [openedHere, navigate, setParams]);

  return { shipmentId: params.get(SHIPMENT_PARAM), open, close };
}
