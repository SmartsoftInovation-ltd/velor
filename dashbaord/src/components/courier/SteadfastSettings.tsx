import { useState } from "react";
import toast from "react-hot-toast";
import { FiTruck } from "react-icons/fi";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import axiosSecure from "../../hooks/useAxiosSecure";
import { usePermission } from "../../hooks/usePermission";
import { useAuth } from "../../context/AuthContext";
import IntegrationForm from "../../pages/Settings/StoreSettings/IntegrationForm";
import { StatusPill } from "../../pages/Settings/StoreSettings/IntegrationGrid";
import type { SectionSchema, SectionValues, TestResult } from "../../pages/Settings/StoreSettings/types";

interface CourierSettingsView {
  schema: SectionSchema;
  values: SectionValues;
  connected: boolean;
}

const QUERY_KEY = ["courier-settings", "steadfast"];

/**
 * The store's own Steadfast account: the seller types the API key and secret
 * key from the Steadfast portal (Tools > API), saves, then tests them. The
 * keys are saved as typed and never come back to the browser.
 */
const SteadfastSettings = () => {
  const canEdit = usePermission("courier-merchant", "edit");
  const { refreshAuth } = useAuth();
  const queryClient = useQueryClient();
  const [version, setVersion] = useState(0);

  const { data, isLoading, isError } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: async () => (await axiosSecure.get("/courier/settings/steadfast")).data.data as CourierSettingsView,
  });

  const save = async (patch: Record<string, unknown>) => {
    const res = await axiosSecure.patch("/courier/settings/steadfast", patch);
    queryClient.setQueryData(QUERY_KEY, res.data.data);
    setVersion((v) => v + 1);
    toast.success("Steadfast settings saved");
    // Booking pages are gated on the store's connected couriers
    refreshAuth().catch(() => {});
  };

  const test = async (): Promise<TestResult> => {
    try {
      return (await axiosSecure.post("/courier/settings/steadfast/test")).data.data as TestResult;
    } catch (error) {
      const message = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
      return { ok: false, error: message || "The connection test could not run" };
    }
  };

  if (isLoading) return <div className="h-64 animate-pulse rounded-2xl bg-gray-100 dark:bg-white/[0.03]" aria-busy="true" />;
  if (isError || !data) return <p className="text-sm text-error-600">Could not load the Steadfast settings.</p>;

  return (
    <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]">
      <div className="flex items-start justify-between gap-4 border-b border-gray-100 px-6 py-5 dark:border-gray-800">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-50 text-lg text-accent-600 dark:bg-accent-500/15 dark:text-accent-400">
            <FiTruck />
          </span>
          <div>
            <h3 className="text-base font-semibold text-gray-900 dark:text-white/90">Steadfast</h3>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              Paste the API key and secret key from the Steadfast portal (Tools &gt; API), save, then test the connection.
            </p>
          </div>
        </div>
        <StatusPill connected={data.connected} />
      </div>
      <IntegrationForm
        key={version}
        schema={data.schema}
        values={data.values}
        canEdit={canEdit}
        onSave={save}
        onTest={test}
      />
    </div>
  );
};

export default SteadfastSettings;
