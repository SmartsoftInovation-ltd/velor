import { useEffect, useReducer, useState } from "react";
import toast from "react-hot-toast";
import { FiActivity, FiRefreshCw, FiTruck } from "react-icons/fi";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { usePermission } from "../../hooks/usePermission";
import { useAuth } from "../../context/AuthContext";
import IntegrationForm from "../../pages/Settings/StoreSettings/IntegrationForm";
import { StatusPill } from "../../pages/Settings/StoreSettings/IntegrationGrid";
import type { SectionValues, TestResult } from "../../pages/Settings/StoreSettings/types";
import { takaRounded } from "./money";
import { courierApi, courierErrorOf } from "./api";
import BookingDefaultsCard, { BOOKING_DEFAULT_FIELDS } from "./BookingDefaultsCard";
import Tooltip from "../ui/tooltip/Tooltip";
import { ck } from "./queryKeys";
import WebhookPanel from "./WebhookPanel";
import { PILL, TONE_CLASSES, type Tone } from "./shipmentMeta";
import type { CourierHealth, CourierSettingsView, CourierTestResult } from "./types";

// The connection form only edits these; the booking defaults have their own card
const CONNECTION_FIELDS = ["enabled", "apiKey", "secretKey"];

const pad = (n: number) => String(n).padStart(2, "0");
const hhmm = (iso: string) => {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const dateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });

// Steadfast locks a key for 60 minutes after repeated failures; another call extends it
const activeLockout = (health: CourierHealth): string | null =>
  health.pauseReason === "lockout" && health.pausedUntil && new Date(health.pausedUntil).getTime() > Date.now()
    ? health.pausedUntil
    : null;

const healthLabel = (view: CourierSettingsView): { label: string; tone: Tone; tip?: string } => {
  const { health, values, connected } = view;
  const lockedUntil = activeLockout(health);
  if (!connected) return { label: "Not connected", tone: "neutral" };
  if (values.enabled === false) return { label: "Disabled", tone: "neutral" };
  if (health.providerSuspended) return { label: "Steadfast suspended", tone: "danger" };
  // A lock-out leaves authStatus "failed" behind, but the keys may be fine: the pause is Steadfast's, so it comes first
  if (lockedUntil) return { label: "Paused", tone: "warning", tip: `Steadfast paused this key after failed attempts. It reopens at ${hhmm(lockedUntil)}.` };
  if (health.authStatus === "failed") return { label: "Auth failed", tone: "danger" };
  if (health.authStatus === "restricted") return { label: "Restricted (KYC)", tone: "warning" };
  if (health.authStatus === "ok") return { label: "Connected", tone: "success" };
  return { label: "Not tested yet", tone: "neutral" };
};

const HealthBadge = ({ view }: { view: CourierSettingsView }) => {
  const { label, tone, tip } = healthLabel(view);
  const { lastSuccessAt, providerSuspended } = view.health;
  const pill = (
    <span className={`${PILL} ${TONE_CLASSES[tone].pill}`} tabIndex={tip ? 0 : undefined}>
      <span aria-hidden className={`size-1.5 rounded-full ${TONE_CLASSES[tone].dot}`} />
      {label}
      {tip ? <span className="sr-only">. {tip}</span> : null}
    </span>
  );
  return (
    <section
      aria-labelledby="steadfast-health-title"
      className="rounded-2xl border border-gray-200 bg-white px-5 py-5 dark:border-gray-800 dark:bg-white/[0.03]"
    >
      <h3 id="steadfast-health-title" className="mb-4 flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white/90">
        <FiActivity aria-hidden className="size-4 text-gray-500 dark:text-gray-400" />
        Health
      </h3>
      {/* Socket pushes patch the cached view; this region announces the change */}
      <div data-testid="courier-health" aria-live="polite" className="space-y-3 text-sm">
        <div className="flex items-center justify-between gap-3">
          <span className="text-gray-500 dark:text-gray-400">Status</span>
          {tip ? <Tooltip text={tip}>{pill}</Tooltip> : pill}
        </div>
        {providerSuspended && <p className="text-error-700 dark:text-error-400">{providerSuspended}</p>}
        {lastSuccessAt && (
          <p className="flex items-start justify-between gap-3 text-gray-500 dark:text-gray-400">
            <span>Last successful call</span>
            <time dateTime={lastSuccessAt} className="text-right tabular-nums text-gray-700 dark:text-gray-300">{dateTime(lastSuccessAt)}</time>
          </p>
        )}
      </div>
    </section>
  );
};

// configuration-ui §Behaviour: what the seller should do next, per failure
const testCopy = (result: CourierTestResult): TestResult => {
  if (result.ok) {
    const balance = result.detail?.current_balance;
    return { ok: true, message: balance === null || balance === undefined ? "Connected" : `Connected · Balance ${takaRounded(balance)}` };
  }
  switch (result.reason) {
    case "AUTH_FAILED":
      return { ok: false, error: "Steadfast rejected these keys. Re-copy them from the portal. Repeated failures can lock the key for an hour." };
    case "RESTRICTED":
      return { ok: false, error: "Steadfast has restricted this account (inactive or KYC needed). Finish KYC in the Steadfast portal." };
    case "RATE_LIMITED":
      return { ok: false, error: result.retryAt ? `Locked by Steadfast until ${hhmm(result.retryAt)}` : "Locked by Steadfast for up to an hour" };
    default:
      return { ok: false, error: result.error };
  }
};

interface Props {
  /** Courier Settings page (courierV2 stores): health badge, booking defaults, new test copy and the lock-out guard */
  showV2Cards?: boolean;
}

/**
 * The store's own Steadfast account: the seller types the API key and secret
 * key from the Steadfast portal (Tools > API), saves, then tests them. The
 * keys are saved as typed and never come back to the browser. The legacy
 * /courier page renders this without showV2Cards and looks as it did.
 */
const SteadfastSettings = ({ showV2Cards = false }: Props) => {
  const canEdit = usePermission("courier-merchant", "edit");
  const { refreshAuth } = useAuth();
  const queryClient = useQueryClient();
  const [version, setVersion] = useState(0);
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ck.settings(), queryFn: courierApi.settings });

  const lockedUntil = showV2Cards && data ? activeLockout(data.health) : null;

  // Re-enable Test the moment the lock-out ends, without waiting for a refetch
  useEffect(() => {
    if (!lockedUntil) return;
    const timer = setTimeout(rerender, Math.max(0, new Date(lockedUntil).getTime() - Date.now()) + 500);
    return () => clearTimeout(timer);
  }, [lockedUntil]);

  const saveConnection = async (patch: Record<string, unknown>) => {
    queryClient.setQueryData(ck.settings(), await courierApi.saveSettings(patch));
    // New keys reset the server's health; the banner reads this other cache
    queryClient.invalidateQueries({ queryKey: ck.health() });
    setVersion((v) => v + 1);
    toast.success("Steadfast settings saved");
    // Booking pages are gated on the store's connected couriers
    refreshAuth().catch(() => {});
  };

  const saveDefaults = async (patch: Record<string, unknown>) => {
    queryClient.setQueryData(ck.settings(), await courierApi.saveSettings(patch));
  };

  const test = async (): Promise<TestResult> => {
    try {
      const result = await courierApi.test();
      return showV2Cards ? testCopy(result) : (result as TestResult);
    } catch (error) {
      const { status, message } = courierErrorOf(error);
      if (showV2Cards && status === 429) return { ok: false, error: "Too many tests. Try again in a few minutes." };
      return { ok: false, error: message || "The connection test could not run" };
    } finally {
      // The test updates authStatus, lastSuccessAt and the lock-out on the server
      queryClient.invalidateQueries({ queryKey: ck.settings() });
      queryClient.invalidateQueries({ queryKey: ck.health() });
    }
  };

  if (isLoading) return <div className="h-64 animate-pulse rounded-2xl bg-gray-100 dark:bg-white/[0.03]" aria-busy="true" />;
  if (isError || !data) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-gray-200 bg-white px-6 py-5 text-sm dark:border-gray-800 dark:bg-white/[0.03]">
        <span className="text-error-600 dark:text-error-400">Could not load the Steadfast settings.</span>
        <button
          type="button"
          onClick={() => refetch()}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-gray-200 px-3 font-medium text-gray-700 transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/20 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/5"
        >
          <FiRefreshCw aria-hidden className="size-3.5" />
          Try again
        </button>
      </div>
    );
  }

  const connectionSchema = { ...data.schema, fields: data.schema.fields.filter((field) => CONNECTION_FIELDS.includes(field.name)) };
  const connectionValues: SectionValues = Object.fromEntries(
    Object.entries(data.values).filter(([name]) => CONNECTION_FIELDS.includes(name)),
  );
  const defaultsEditable = BOOKING_DEFAULT_FIELDS.every((name) => data.editable?.includes(name));

  const connectionCard = (
    <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]">
      <div className="flex items-start justify-between gap-4 border-b border-gray-100 px-6 py-5 dark:border-gray-800">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-50 text-lg text-accent-600 dark:bg-accent-500/15 dark:text-accent-400">
            <FiTruck aria-hidden />
          </span>
          <div>
            <h3 className="text-base font-semibold text-gray-900 dark:text-white/90">Steadfast</h3>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              Paste the API key and secret key from the Steadfast portal (Tools &gt; API), save, then test the connection.
            </p>
          </div>
        </div>
        {/* On the settings page the health panel carries the status */}
        {!showV2Cards && <StatusPill connected={data.connected} />}
      </div>
      <IntegrationForm
        key={version}
        schema={connectionSchema}
        values={connectionValues}
        canEdit={canEdit}
        onSave={saveConnection}
        onTest={test}
        testBlockedReason={lockedUntil ? `Locked by Steadfast until ${hhmm(lockedUntil)}. Testing now would extend the lock-out.` : null}
      />
    </div>
  );

  if (!showV2Cards) return connectionCard;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
      {/* Health first in reading order, so a phone shows the status before the form */}
      <aside className="lg:col-start-2 lg:row-start-1">
        <HealthBadge view={data} />
      </aside>
      <div className="space-y-6 lg:col-start-1 lg:row-start-1">
        {connectionCard}
        {defaultsEditable && (
          <BookingDefaultsCard
            values={data.values}
            canEdit={canEdit}
            onSave={saveDefaults}
            showAutoStatus={data.editable?.includes("autoUpdateOrderStatus")}
          />
        )}
        <WebhookPanel view={data} canEdit={canEdit} />
      </div>
    </div>
  );
};

export default SteadfastSettings;
