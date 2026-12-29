import { useId } from "react";
import { useQuery } from "@tanstack/react-query";
import { courierApi } from "../api";
import { ck } from "../queryKeys";
import type { CourierLocation, PathaoDestination } from "../types";

type Props = {
  provider: string;
  value: PathaoDestination | null;
  onChange: (v: PathaoDestination | null) => void;
  /** The order's own city text, named in the hint when the city was matched from it */
  suggestedCityName?: string | null;
  disabled?: boolean;
};

// The lists change rarely (the server caches them for 7 days)
const DAY = 24 * 60 * 60_000;

const selectClass =
  "h-11 w-full rounded-xl border border-gray-200 bg-white px-3.5 text-sm text-gray-800 shadow-theme-xs transition-colors focus:border-accent-400 focus:outline-none focus:ring-3 focus:ring-accent-500/15 disabled:cursor-not-allowed disabled:opacity-60 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90";
const labelClass = "mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300";

const nameOf = (list: CourierLocation[] | undefined, id: number) => list?.find((l) => l.id === id)?.name ?? null;

// The chosen id is shown by its stored name until its list arrives (or when the list no longer has it)
const Missing = ({ id, name, list }: { id: number | null; name: string | null; list: CourierLocation[] | undefined }) =>
  id !== null && !list?.some((l) => l.id === id) ? <option value={String(id)}>{name ?? `#${id}`}</option> : null;

const LocationPicker = ({ provider, value, onChange, suggestedCityName, disabled }: Props) => {
  const id = useId();
  const cityId = value?.cityId ?? null;
  const zoneId = value?.zoneId ?? null;

  const cities = useQuery({
    queryKey: ck.locations(provider, "city"),
    queryFn: () => courierApi.locations(provider, "city"),
    staleTime: DAY,
  });
  const zones = useQuery({
    queryKey: ck.locations(provider, "zone", cityId),
    queryFn: () => courierApi.locations(provider, "zone", cityId),
    enabled: cityId !== null,
    staleTime: DAY,
  });
  const areas = useQuery({
    queryKey: ck.locations(provider, "area", zoneId),
    queryFn: () => courierApi.locations(provider, "area", zoneId),
    enabled: zoneId !== null,
    staleTime: DAY,
  });

  const failedQueries = [cities, zones, areas].filter((q) => q.isError);
  const retrying = failedQueries.some((q) => q.isFetching);

  const pickCity = (raw: string) => {
    if (raw === "") return onChange(null);
    const next = Number(raw);
    onChange({ cityId: next, zoneId: null, areaId: null, cityName: nameOf(cities.data, next), zoneName: null, areaName: null, source: "staff" });
  };
  const pickZone = (raw: string) => {
    if (!value) return;
    const next = raw === "" ? null : Number(raw);
    onChange({ ...value, zoneId: next, zoneName: next === null ? null : nameOf(zones.data, next), areaId: null, areaName: null, source: "staff" });
  };
  const pickArea = (raw: string) => {
    if (!value) return;
    const next = raw === "" ? null : Number(raw);
    onChange({ ...value, areaId: next, areaName: next === null ? null : nameOf(areas.data, next), source: "staff" });
  };

  let hint: string | null = null;
  if (value?.source === "auto") hint = suggestedCityName ? `Matched from “${suggestedCityName}”` : "Matched from the address";
  else if (value?.source === "history") hint = "From this customer's last parcel";

  const hintId = `${id}-hint`;
  const statusId = `${id}-status`;
  const describedBy = [hint ? hintId : null, statusId].filter(Boolean).join(" ");

  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="min-w-0">
          <label htmlFor={`${id}-city`} className={labelClass}>City</label>
          <select
            id={`${id}-city`}
            value={cityId === null ? "" : String(cityId)}
            aria-busy={cities.isPending}
            aria-describedby={describedBy}
            disabled={disabled}
            onChange={(e) => pickCity(e.target.value)}
            className={selectClass}
          >
            <option value="">{cities.isPending ? "Loading…" : "Select a city"}</option>
            <Missing id={cityId} name={value?.cityName ?? null} list={cities.data} />
            {cities.data?.map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
          </select>
        </div>

        <div className="min-w-0">
          <label htmlFor={`${id}-zone`} className={labelClass}>Zone</label>
          <select
            id={`${id}-zone`}
            value={zoneId === null ? "" : String(zoneId)}
            aria-busy={cityId !== null && zones.isPending}
            aria-describedby={statusId}
            disabled={disabled || cityId === null}
            onChange={(e) => pickZone(e.target.value)}
            className={selectClass}
          >
            <option value="">{cityId !== null && zones.isPending ? "Loading…" : "Select a zone"}</option>
            <Missing id={zoneId} name={value?.zoneName ?? null} list={zones.data} />
            {zones.data?.map((z) => <option key={z.id} value={String(z.id)}>{z.name}</option>)}
          </select>
        </div>

        <div className="min-w-0">
          <label htmlFor={`${id}-area`} className={labelClass}>Area (optional)</label>
          <select
            id={`${id}-area`}
            value={value?.areaId == null ? "" : String(value.areaId)}
            aria-busy={zoneId !== null && areas.isPending}
            aria-describedby={statusId}
            disabled={disabled || zoneId === null}
            onChange={(e) => pickArea(e.target.value)}
            className={selectClass}
          >
            <option value="">{zoneId !== null && areas.isPending ? "Loading…" : "No area"}</option>
            <Missing id={value?.areaId ?? null} name={value?.areaName ?? null} list={areas.data} />
            {areas.data?.map((a) => (
              <option key={a.id} value={String(a.id)} disabled={a.homeDelivery === false}>
                {a.homeDelivery === false ? `${a.name} (no home delivery)` : a.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {hint && <p id={hintId} className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">{hint}</p>}
      <div id={statusId} aria-live="polite">
        {failedQueries.length > 0 && (
          <p className="mt-1.5 text-sm text-error-700 dark:text-error-400">
            Could not load Pathao locations.
            <button
              type="button"
              // aria-disabled, not disabled: a disabled button drops focus to the page
              onClick={() => { if (!retrying) failedQueries.forEach((q) => q.refetch()); }}
              aria-disabled={retrying || undefined}
              className="ml-2 rounded font-medium text-accent-700 underline underline-offset-2 hover:text-accent-800 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-accent-500 aria-disabled:cursor-wait aria-disabled:opacity-60 dark:text-accent-400"
            >
              Try again
            </button>
          </p>
        )}
      </div>
    </div>
  );
};

export default LocationPicker;
