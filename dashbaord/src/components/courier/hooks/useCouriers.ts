import { useQuery } from "@tanstack/react-query";
import { courierApi } from "../api";
import { ck } from "../queryKeys";
import { scopedStorageKey } from "../../../lib/session";
import type { ConnectedCourier } from "../types";

// The courier staff last booked with, per store (scopedStorageKey), so the Book modal and Ready to Ship reopen on it
export const LAST_PROVIDER_KEY = "courier:lastProvider";

export const rememberedProvider = (): string | null => {
  try {
    return localStorage.getItem(scopedStorageKey(LAST_PROVIDER_KEY));
  } catch {
    return null;
  }
};

export const rememberProvider = (provider: string) => {
  try {
    localStorage.setItem(scopedStorageKey(LAST_PROVIDER_KEY), provider);
  } catch {
    // Storage blocked: the choice is simply not remembered
  }
};

// The remembered courier while it is still connected, else the server's default, else the first one
export const pickDefaultProvider = (couriers: ConnectedCourier[], remembered: string | null): string | null => {
  if (remembered && couriers.some((c) => c.provider === remembered)) return remembered;
  return (couriers.find((c) => c.isDefault) ?? couriers[0])?.provider ?? null;
};

const EMPTY: ConnectedCourier[] = [];

export function useCouriers() {
  const { data, isLoading, error, failureCount } = useQuery({
    queryKey: ck.couriers(),
    queryFn: courierApi.couriers,
    staleTime: 5 * 60_000,
  });
  const couriers = data ?? EMPTY;
  return {
    couriers,
    defaultProvider: pickDefaultProvider(couriers, rememberedProvider()),
    isLoading,
    // Known, or failed at least once: a caller waiting to pick a courier stops waiting on a failing list
    settled: data !== undefined || failureCount > 0 || Boolean(error),
    error: error ?? null,
  };
}
