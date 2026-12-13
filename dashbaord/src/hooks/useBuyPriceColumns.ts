import { useMemo } from "react";
import { useAuth } from "../context/AuthContext";

/**
 * Hides a report's purchase-price columns from a user without the
 * "Allow to Buy price" option (the owner always sees them). Frontend only.
 *
 * - `visible`: the user's column choices with the buy-price keys forced off
 * - `columnDefs`: the column list for the settings drawer, without those keys
 * - `canSeeBuyPrice`: for summary tiles and thermal lines coded outside the columns
 */
export function useBuyPriceColumns<K extends string, D extends { key: K }>(
  prefs: Record<K, boolean>,
  defs: readonly D[],
  buyKeys: readonly K[],
) {
  const { canSeeBuyPrice } = useAuth();

  const visible = useMemo(() => {
    if (canSeeBuyPrice) return prefs;
    const next = { ...prefs };
    for (const key of buyKeys) next[key] = false;
    return next;
    // buyKeys is a module constant at every call site
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs, canSeeBuyPrice]);

  const columnDefs = useMemo(
    () => (canSeeBuyPrice ? defs : defs.filter((d) => !buyKeys.includes(d.key))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [defs, canSeeBuyPrice],
  );

  return { visible, columnDefs, canSeeBuyPrice };
}
