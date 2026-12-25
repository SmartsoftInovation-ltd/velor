import type { ReactNode } from "react";
import { Navigate } from "react-router";
import { useFeature } from "./FeatureGate";

// A courierV2 store follows an old bookmark to the new screen; every other
// store (and a route that still has legacy work to do, `keep`) sees the
// legacy page unchanged.
export default function LegacyCourierRoute({
  to,
  keep = false,
  children,
}: {
  to: string;
  keep?: boolean;
  children: ReactNode;
}) {
  const courierV2 = useFeature("courierV2");
  if (courierV2 && !keep) return <Navigate to={to} replace />;
  return <>{children}</>;
}
