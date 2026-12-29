import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import toast from "react-hot-toast";
import { FiCheck, FiLoader, FiRefreshCw } from "react-icons/fi";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { usePermission } from "../../../hooks/usePermission";
import { useAuth } from "../../../context/AuthContext";
import IntegrationForm from "../../../pages/Settings/StoreSettings/IntegrationForm";
import type { MaskedSecret, SectionValues, TestResult } from "../../../pages/Settings/StoreSettings/types";
import { courierErrorOf } from "../api";
import { pathaoApi } from "../pathaoApi";
import { ck } from "../queryKeys";
import ReturnsModal, { FOOT_MAIN, FOOT_QUIET } from "../returns/returnsUi";
import { PILL, TONE_CLASSES, type Tone } from "../shipmentMeta";
import type { PathaoSettingsView, PathaoTestResult } from "../types";
import GoLiveChecklist from "./GoLiveChecklist";
import StorePicker from "./StorePicker";
import WebhookHealthBanner from "./WebhookHealthBanner";
import WebhookPanel from "./WebhookPanel";

// Each form edits only its own fields, so a save sends only what that form changed
const CONNECTION_FIELDS = ["enabled", "environment", "clientId", "clientSecret", "username", "password"];
const DEFAULT_FIELDS = ["defaultWeightKg", "defaultItemType", "defaultDeliverySpeed"];
const WEBHOOK_FIELDS = ["webhookSecret", "webhookIntegrationSecret"];

const ENV_LABEL: Record<string, string> = { live: "Live", sandbox: "Sandbox" };
const DAY = 24 * 60 * 60 * 1000;

const CARD = "overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]";
const FOOTER = "border-t border-gray-100 bg-gray-50/80 px-6 py-4 dark:border-gray-800 dark:bg-white/[0.02]";

const isFuture = (iso: string | null | undefined) => Boolean(iso) && new Date(iso as string).getTime() > Date.now();

const healthOf = (health: PathaoSettingsView["health"]): { label: string; tone: Tone } => {
  if (health.authStatus === "failed") return { label: "Auth failed", tone: "danger" };
  if (isFuture(health.pausedUntil)) return { label: "Paused", tone: "warning" };
  if (health.authStatus === "restricted") return { label: "Restricted", tone: "warning" };
  if (health.authStatus === "ok") return { label: "Connected", tone: "success" };
  return { label: "Not tested yet", tone: "neutral" };
};

const tokenText = (iso: string | null) => {
  if (!iso) return null;
  const left = new Date(iso).getTime() - Date.now();
  if (!(left > 0)) return null;
  const days = Math.floor(left / DAY);
  if (days < 1) return "Token valid for less than a day";
  return `Token valid for ${days} ${days === 1 ? "day" : "days"}`;
};

// configuration-ui §Behaviour: what the seller should do next, per reason
const testCopy = (result: PathaoTestResult): TestResult => {
  if (result.ok) {
    const n = result.detail.storeCount;
    return { ok: true, message: `Connected — store active · ${n} ${n === 1 ? "store" : "stores"}` };
  }
  switch (result.reason) {
    case "AUTH_FAILED":
      return { ok: false, error: "Pathao refused the login. Check the client ID, secret, login email and password." };
    case "RESTRICTED":
      return { ok: false, error: "Pathao has restricted this account." };
    case "RATE_LIMITED":
      return { ok: false, error: "Pathao is limiting requests. Try again later." };
    case "NO_STORE":
      // The login works; only the store is missing, so this is not shown as a failure
      return { ok: true, message: "Connected. Choose a pickup store." };
    case "STORE_MISSING":
      return { ok: false, message: "Check the pickup store", error: "That store is not on this Pathao account." };
    case "STORE_INACTIVE":
      return { ok: false, message: "Check the pickup store", error: "That store is awaiting Pathao approval." };
    default:
      // Missing fields come back without a reason; the server's text names them
      return { ok: false, error: result.error };
  }
};

const pick = (view: PathaoSettingsView, fields: string[], testable: boolean) => ({
  schema: { ...view.schema, testable, fields: view.schema.fields.filter((field) => fields.includes(field.name)) },
  values: Object.fromEntries(Object.entries(view.values).filter(([name]) => fields.includes(name))) as SectionValues,
});

const isSet = (value: unknown) => Boolean((value as MaskedSecret | undefined)?.isSet);

const Card = ({ title, text, side, children }: { title: string; text: string; side?: ReactNode; children: ReactNode }) => {
  const id = useId();
  return (
    <section aria-labelledby={id} className={CARD}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-100 px-6 py-5 dark:border-gray-800">
        <div className="min-w-0">
          <h3 id={id} className="text-base font-semibold text-gray-900 dark:text-white/90">{title}</h3>
          <p className="text-sm text-gray-500 dark:text-gray-400">{text}</p>
        </div>
        {side}
      </div>
      {children}
    </section>
  );
};

type EnvConfirm = { to: string; from: string; resolve: (confirmed: boolean) => void };

/**
 * The store's own Pathao account on Courier Settings: login, pickup store, booking defaults,
 * webhook secrets, the callback address and the go-live checklist. Secrets are typed and saved
 * here and only ever come back masked.
 */
const PathaoSettings = () => {
  const canEdit = usePermission("courier-merchant", "edit");
  const { refreshAuth } = useAuth();
  const queryClient = useQueryClient();
  const [versions, setVersions] = useState({ connection: 0, defaults: 0, webhook: 0 });
  const [envConfirm, setEnvConfirm] = useState<EnvConfirm | null>(null);
  const [storeDraft, setStoreDraft] = useState<string | null>(null);
  const [storeSaving, setStoreSaving] = useState(false);
  const [storeNote, setStoreNote] = useState<{ ok: boolean; text: string } | null>(null);
  const refocusEnv = useRef(false);

  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ck.pathaoSettings(), queryFn: pathaoApi.settings });
  // Same query as the picker (shared cache): tells whether the saved store is still on the account
  const storesQuery = useQuery({ queryKey: ck.pathaoStores(), queryFn: pathaoApi.stores, retry: false, enabled: Boolean(data) });

  // The confirm dialog hands focus back to Save, which is disabled while saving: land on the field instead
  useEffect(() => {
    if (envConfirm || !refocusEnv.current) return;
    refocusEnv.current = false;
    document.getElementById("pathao-environment")?.focus();
  }, [envConfirm]);

  const store = (view: PathaoSettingsView) => queryClient.setQueryData(ck.pathaoSettings(), view);
  const bump = (form: keyof typeof versions) => setVersions((v) => ({ ...v, [form]: v[form] + 1 }));

  const saveConnection = async (patch: Record<string, unknown>) => {
    let body = patch;
    if ("environment" in patch) {
      const from = String(data?.values.environment ?? "");
      const confirmed = await new Promise<boolean>((resolve) => setEnvConfirm({ to: String(patch.environment), from, resolve }));
      if (!confirmed) {
        // IntegrationForm shows this and keeps the typed changes
        throw { response: { data: { message: `Not saved. Pathao still uses ${ENV_LABEL[from] ?? from}.` } } };
      }
      // A new environment is a new account: the old store id means nothing there
      body = { ...patch, storeId: null, enabled: false };
    }
    store(await pathaoApi.saveSettings(body));
    bump("connection");
    toast.success("Pathao settings saved");
    // New login, new store list; the banner reads the health cache
    queryClient.invalidateQueries({ queryKey: ck.pathaoStores() });
    // The prefix also covers the courier pages' Pathao health
    queryClient.invalidateQueries({ queryKey: ck.health() });
    // Booking pages are gated on the store's connected couriers
    refreshAuth().catch(() => {});
  };

  const saveSection = (form: "defaults" | "webhook") => async (patch: Record<string, unknown>) => {
    store(await pathaoApi.saveSettings(patch));
    bump(form);
  };

  const closeEnvConfirm = (confirmed: boolean) => {
    envConfirm?.resolve(confirmed);
    refocusEnv.current = true;
    setEnvConfirm(null);
  };

  const test = async (): Promise<TestResult> => {
    try {
      return testCopy(await pathaoApi.test());
    } catch (error) {
      const { status, message } = courierErrorOf(error);
      if (status === 429) return { ok: false, error: "Too many tests. Try again in a few minutes." };
      return { ok: false, error: message || "The connection test could not run" };
    } finally {
      // The test updates the health and may have fetched a fresh store list
      queryClient.invalidateQueries({ queryKey: ck.pathaoSettings() });
      queryClient.invalidateQueries({ queryKey: ck.pathaoStores() });
    }
  };

  const toggleGoLive = async (field: "goLiveReturnEvents" | "goLiveTestPressed", value: boolean) => {
    store(await pathaoApi.saveSettings({ [field]: value }));
  };

  if (isLoading) return <div className="h-64 animate-pulse rounded-2xl bg-gray-100 dark:bg-white/[0.03]" aria-busy="true" />;
  if (isError || !data) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-gray-200 bg-white px-6 py-5 text-sm dark:border-gray-800 dark:bg-white/[0.03]">
        <span className="text-error-600 dark:text-error-400">Could not load the Pathao settings.</span>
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

  const { health, values } = data;
  const { label, tone } = healthOf(health);
  const token = tokenText(health.tokenExpiresAt);
  const connection = pick(data, CONNECTION_FIELDS, true);
  const defaults = pick(data, DEFAULT_FIELDS, false);
  const webhook = pick(data, WEBHOOK_FIELDS, false);

  const savedStore = values.storeId === null || values.storeId === undefined ? "" : String(values.storeId);
  const storeValue = storeDraft ?? savedStore;
  const storeUnchanged = storeValue === "" || storeValue === savedStore;
  const storeGone = Boolean(savedStore) && Boolean(storesQuery.data)
    && !storesQuery.data!.stores.some((s) => String(s.storeId) === savedStore);

  const saveStore = async () => {
    // aria-disabled, not disabled: the button keeps focus after the save
    if (!canEdit || storeUnchanged || storeSaving) return;
    setStoreSaving(true);
    setStoreNote(null);
    try {
      store(await pathaoApi.saveSettings({ storeId: storeValue }));
      setStoreDraft(null);
      setStoreNote({ ok: true, text: "Pickup store saved" });
    } catch (error) {
      setStoreNote({ ok: false, text: courierErrorOf(error).message || "Could not save the store" });
    } finally {
      setStoreSaving(false);
    }
  };

  const healthSide = (
    // Socket pushes patch the cached view; this region announces the change
    <div aria-live="polite" className="flex flex-col items-end gap-1 text-right">
      <span className={`${PILL} ${TONE_CLASSES[tone].pill}`}>
        <span aria-hidden className={`size-1.5 rounded-full ${TONE_CLASSES[tone].dot}`} />
        {label}
      </span>
      {token && <span className="text-xs tabular-nums text-gray-500 dark:text-gray-400">{token}</span>}
    </div>
  );

  return (
    <div className="space-y-6">
      {/* "None received yet" only once Pathao is switched on; rejected or silent webhooks always */}
      <WebhookHealthBanner health={health} courier="Pathao" includeNever={values.enabled === true} className="" />
      <Card
        title="Connection"
        text="Paste the client ID and secret from Pathao (Developer's API) with your Pathao login, save, then test the connection."
        side={healthSide}
      >
        {health.providerSuspended && (
          <p className="border-b border-gray-100 px-6 py-3 text-sm text-error-700 dark:border-gray-800 dark:text-error-400">{health.providerSuspended}</p>
        )}
        <IntegrationForm
          key={versions.connection}
          schema={connection.schema}
          values={connection.values}
          canEdit={canEdit}
          onSave={saveConnection}
          onTest={test}
        />
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
        <Card title="Pickup store" text="Where Pathao collects your parcels.">
          <div className="space-y-3 px-6 py-6">
            <StorePicker
              value={storeValue}
              disabled={!canEdit}
              onChange={(id) => {
                setStoreDraft(id);
                setStoreNote(null);
              }}
            />
            {storeGone && (
              <p className="text-sm text-warning-700 dark:text-warning-400">
                The saved store is no longer on this Pathao account. Pick a store again.
              </p>
            )}
          </div>
          {canEdit && (
            <div className={`${FOOTER} flex flex-wrap items-center justify-end gap-3`}>
              <p role="status" aria-live="polite" className={`mr-auto text-sm ${storeNote && !storeNote.ok ? "text-error-700 dark:text-error-400" : "text-gray-500 dark:text-gray-400"}`}>
                {storeNote?.text}
              </p>
              <button
                type="button"
                onClick={saveStore}
                aria-disabled={storeUnchanged || storeSaving || undefined}
                className="inline-flex h-11 items-center gap-2 rounded-xl bg-accent-500 px-5 text-sm font-semibold text-white transition-colors hover:bg-accent-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-accent-500"
              >
                {storeSaving ? <FiLoader aria-hidden className="size-4 animate-spin" /> : <FiCheck aria-hidden className="size-4" />}
                {storeSaving ? "Saving…" : "Save store"}
              </button>
            </div>
          )}
        </Card>

        <Card title="Booking defaults" text="Filled in on every new Pathao booking. You can change them per parcel.">
          <IntegrationForm
            key={versions.defaults}
            schema={defaults.schema}
            values={defaults.values}
            canEdit={canEdit}
            onSave={saveSection("defaults")}
            onTest={test}
          />
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
        <Card title="Webhook secrets" text="From Pathao → Webhook Integration. Both are needed before Pathao accepts the callback URL.">
          <IntegrationForm
            key={versions.webhook}
            schema={webhook.schema}
            values={webhook.values}
            canEdit={canEdit}
            onSave={saveSection("webhook")}
            onTest={test}
          />
        </Card>
        <WebhookPanel
          url={data.webhookUrl}
          // Only a webhook that passed the secret check counts as received
          lastWebhookAt={health.lastSignedWebhookAt}
          lastWebhookEvent={health.lastWebhookEvent}
          rejected24h={health.rejected24h}
          lastWebhookError={health.lastWebhookError}
          secretsSet={{ secret: isSet(values.webhookSecret), integration: isSet(values.webhookIntegrationSecret) }}
        />
      </div>

      <GoLiveChecklist
        state={{
          // Only a webhook that passed the secret check proves Pathao has our address
          callbackSeen: Boolean(health.lastSignedWebhookAt),
          secretSaved: isSet(values.webhookSecret) && isSet(values.webhookIntegrationSecret),
          returnEventsTicked: values.goLiveReturnEvents === true,
          testPressed: values.goLiveTestPressed === true,
        }}
        canEdit={canEdit}
        onToggle={toggleGoLive}
      />

      {envConfirm && (
        <ReturnsModal title={`Switch to ${ENV_LABEL[envConfirm.to] ?? envConfirm.to}?`} onClose={() => closeEnvConfirm(false)} view="confirm">
          <p className="text-sm text-gray-600 dark:text-gray-300">
            {`Switching to ${ENV_LABEL[envConfirm.to] ?? envConfirm.to} drops the ${(ENV_LABEL[envConfirm.from] ?? envConfirm.from).toLowerCase()} token and the store choice. Pick a store again, then turn Pathao back on.`}
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => closeEnvConfirm(false)} className={FOOT_QUIET}>Cancel</button>
            <button type="button" onClick={() => closeEnvConfirm(true)} className={FOOT_MAIN}>
              {`Switch to ${ENV_LABEL[envConfirm.to] ?? envConfirm.to}`}
            </button>
          </div>
        </ReturnsModal>
      )}
    </div>
  );
};

export default PathaoSettings;
