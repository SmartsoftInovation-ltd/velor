import { useId, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { pathaoApi } from "../pathaoApi";
import { courierErrorOf } from "../api";
import { ck } from "../queryKeys";
import type { PathaoStore } from "../types";

type Props = {
  value: string;
  onChange: (storeId: string) => void;
  disabled?: boolean;
  /** Booking staff read the stores through /shipments/couriers/:provider/stores; settings keep the default */
  queryKey?: readonly unknown[];
  queryFn?: () => Promise<{ stores: PathaoStore[] }>;
  /** A form or server message about the chosen store */
  error?: string | null;
};

const optionText = (s: PathaoStore) => {
  const label = [s.name, s.address].filter(Boolean).join(" — ") || `Store ${s.storeId}`;
  return s.active ? label : `${label} (awaiting approval)`;
};

const StorePicker = ({ value, onChange, disabled, queryKey, queryFn, error: fieldError = null }: Props) => {
  const id = useId();
  const noteId = `${id}-note`;
  const errorId = `${id}-error`;
  const { data, isPending, isError, error, refetch, isFetching } = useQuery({
    queryKey: queryKey ?? ck.pathaoStores(),
    queryFn: queryFn ?? pathaoApi.stores,
    retry: false,
  });

  // A refetch from the error state puts the query back to pending and clears `error`; keep the
  // last error until stores arrive, so the Try again button (and its focus) stays put
  const lastError = useRef<unknown>(null);
  if (error) lastError.current = error;
  else if (data) lastError.current = null;
  const failed = isError || (isFetching && !data && lastError.current !== null);
  const failure = error ?? lastError.current;

  const stores = data?.stores ?? [];
  const notConfigured = failed && courierErrorOf(failure).code === "COURIER_NOT_CONFIGURED";
  const empty = !isPending && !failed && stores.length === 0;

  let note: string | null = null;
  if (notConfigured) note = "Save your Pathao login first, then pick a store.";
  else if (failed) note = "Could not load your Pathao stores.";
  else if (empty) note = "No stores on this Pathao account yet.";

  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">
        Pickup store
      </label>
      <select
        id={id}
        value={value}
        aria-busy={isPending || (isFetching && !data)}
        aria-describedby={fieldError ? `${noteId} ${errorId}` : noteId}
        aria-invalid={fieldError ? true : undefined}
        disabled={disabled || isPending || failed || empty}
        onChange={(e) => onChange(e.target.value)}
        className="h-11 w-full rounded-lg border border-gray-300 bg-transparent px-4 text-sm text-gray-800 focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 disabled:cursor-not-allowed disabled:opacity-60 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90"
      >
        <option value="">{isPending ? "Loading stores…" : "Select a store"}</option>
        {stores.map((s) => (
          <option key={s.storeId} value={String(s.storeId)} disabled={!s.active}>
            {optionText(s)}
          </option>
        ))}
      </select>
      {fieldError && <p id={errorId} className="mt-1.5 text-xs text-error-600 dark:text-error-400">{fieldError}</p>}
      <div id={noteId} aria-live="polite" className="mt-1.5 space-y-1 text-sm text-gray-500 dark:text-gray-400">
        {note && (
          <p className={failed && !notConfigured ? "text-error-700 dark:text-error-400" : undefined}>
            {note}
            {failed && !notConfigured && (
              <button
                type="button"
                // aria-disabled, not disabled: a disabled button drops focus to the page
                onClick={() => { if (!isFetching) refetch(); }}
                aria-disabled={isFetching || undefined}
                className="ml-2 rounded font-medium text-brand-600 underline underline-offset-2 hover:text-brand-700 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-500 aria-disabled:cursor-wait aria-disabled:opacity-60 dark:text-brand-400"
              >
                Try again
              </button>
            )}
          </p>
        )}
        <p>New stores need about an hour of Pathao approval.</p>
      </div>
    </div>
  );
};

export default StorePicker;
