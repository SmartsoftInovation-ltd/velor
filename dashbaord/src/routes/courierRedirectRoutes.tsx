import { lazy } from "react";
import { Navigate, Route } from "react-router";
import ProtectedRoute from "../components/routes/ProtectedRoute";
import FeatureGate, { useFeature } from "../components/routes/FeatureGate";

const CreateCourierDelivery = lazy(() => import("../pages/Courier/CreateCourierDelivery"));

// The Pathao page where Pathao is set up; every other store has nothing left
// there and goes to the Steadfast booking screen.
const PathaoDelivery = () =>
  useFeature("couriers.pathao") ? (
    <ProtectedRoute module="courier-delivery" action="add">
      <FeatureGate feature="couriers.pathao" label="Pathao delivery"><CreateCourierDelivery /></FeatureGate>
    </ProtectedRoute>
  ) : (
    <Navigate to="/courier/ready" replace />
  );

// The pre-courierV2 screens are gone. Their old addresses stay as permanent
// redirects for every store, so a bookmark lands on the screen that replaced it.
export const courierRedirectRoutes = (
  <>
    <Route path="/courier" element={<Navigate to="/courier/settings" replace />} />
    <Route path="/courier-merchant-list" element={<Navigate to="/courier/settings" replace />} />
    <Route path="/update-merchant/:id" element={<Navigate to="/courier/settings" replace />} />
    <Route path="/courier-return-list" element={<Navigate to="/courier/returns" replace />} />
    <Route path="/create-courier-delivery" element={<PathaoDelivery />} />
  </>
);
