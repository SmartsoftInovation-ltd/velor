import type { ReactNode } from "react";
import { useAuth } from "../../context/AuthContext";
import NotFound from "../../pages/OtherPage/NotFound";
import { isCourierEnabled } from "./FeatureGate";

// The platform's courier kill switch (backend COURIER_ENABLED). While it is off a courier
// page does not exist: the app's 404 screen, as for any unknown path.
export default function CourierEnabledRoute({ children }: { children: ReactNode }) {
  const { features, isLoading } = useAuth();
  if (isLoading) return null;
  if (!isCourierEnabled(features)) return <NotFound />;
  return <>{children}</>;
}
