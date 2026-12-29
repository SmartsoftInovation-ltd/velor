import type { ReactNode } from "react";
import { useAuth, type Features } from "../../context/AuthContext";

type FeaturePath =
  | "sms"
  | "email"
  | "sslcommerz"
  | "cloudinary"
  | "courierEnabled"
  | "couriers"
  | "couriers.pathao"
  | "couriers.steadfast"
  | "courierV2";

// The platform's courier kill switch (backend COURIER_ENABLED), the one flag every courier
// screen, menu, card and order action reads. Off unless the API says exactly true.
export const isCourierEnabled = (features: Features | null | undefined): boolean => features?.courierEnabled === true;

// No feature list means an API without multi-tenant settings: nothing is gated, courier aside
export const isFeatureEnabled = (features: Features | null | undefined, feature: FeaturePath): boolean => {
  if (feature === "courierEnabled" || feature.startsWith("courier")) {
    if (!isCourierEnabled(features)) return false;
    if (feature === "courierEnabled") return true;
  }
  // A new-flow screen must not appear on an API that never sent the flag
  if (feature === "courierV2") return features?.courierV2 === true;
  if (!features) return true;
  if (feature === "couriers") return features.couriers.pathao || features.couriers.steadfast;
  return Boolean(feature.split(".").reduce<unknown>((value, key) => (value as Record<string, unknown>)?.[key], features));
};

export const useFeature = (feature: FeaturePath): boolean => isFeatureEnabled(useAuth().features, feature);

interface FeatureGateProps {
  feature: FeaturePath;
  label: string;
  children: ReactNode;
}

// Pages that depend on an integration the platform has not configured for this store
const FeatureGate = ({ feature, label, children }: FeatureGateProps) => {
  if (useFeature(feature)) return <>{children}</>;

  return (
    <div className="mx-auto mt-10 max-w-lg rounded-2xl border border-gray-200 bg-white p-8 text-center dark:border-gray-800 dark:bg-white/[0.03]">
      <h2 className="mb-2 text-lg font-semibold text-gray-800 dark:text-white/90">{label} is not configured</h2>
      <p className="text-sm text-gray-500 dark:text-gray-400">
        This store does not have {label} set up yet. Contact support to connect your account.
      </p>
    </div>
  );
};

export default FeatureGate;
