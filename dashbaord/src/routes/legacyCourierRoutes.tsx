import { lazy, type ReactNode } from "react";
import { Route } from "react-router";
import ProtectedRoute from "../components/routes/ProtectedRoute";
import CourierEnabledRoute from "../components/routes/CourierEnabledRoute";
import FeatureGate, { useFeature } from "../components/routes/FeatureGate";
import LegacyCourierRoute from "../components/routes/LegacyCourierRoute";

const CourierMerchantList = lazy(() => import("../components/courier/CourierMerchantList"));
const CourierUpdate = lazy(() => import("../components/courier/CourierUpdate"));
const CourierReturnList = lazy(() => import("../components/courier/CourierReturnList.tsx"));
const Courier = lazy(() => import("../pages/Courier/Courier"));
const CreateCourierDelivery = lazy(() => import("../pages/Courier/CreateCourierDelivery"));

// Booking through Pathao still lives on the old screen, so a courierV2 store
// that has Pathao keeps it; one without Pathao has nothing left there.
const KeepForPathao = ({ children }: { children: ReactNode }) => (
  <LegacyCourierRoute to="/courier/ready" keep={useFeature("couriers.pathao")}>
    {children}
  </LegacyCourierRoute>
);

// The five pre-courierV2 routes. Stores without courierV2 get them exactly as before.
export const legacyCourierRoutes = (
  <>
    <Route
      path="/courier"
      element={
        <CourierEnabledRoute>
          <LegacyCourierRoute to="/courier/settings">
            <ProtectedRoute module="courier-merchant" action="view">
              <Courier />
            </ProtectedRoute>
          </LegacyCourierRoute>
        </CourierEnabledRoute>
      }
    />
    <Route
      path="/update-merchant/:id"
      element={
        <CourierEnabledRoute>
          <LegacyCourierRoute to="/courier/settings">
            <CourierUpdate />
          </LegacyCourierRoute>
        </CourierEnabledRoute>
      }
    />
    <Route
      path="/courier-merchant-list"
      element={
        <CourierEnabledRoute>
          <LegacyCourierRoute to="/courier/settings">
            <CourierMerchantList />
          </LegacyCourierRoute>
        </CourierEnabledRoute>
      }
    />
    <Route
      path="/create-courier-delivery"
      element={
        <CourierEnabledRoute>
          <KeepForPathao>
            <FeatureGate feature="couriers" label="Courier delivery"><CreateCourierDelivery /></FeatureGate>
          </KeepForPathao>
        </CourierEnabledRoute>
      }
    />
    <Route
      path="/courier-return-list"
      element={
        <CourierEnabledRoute>
          <LegacyCourierRoute to="/courier/returns">
            <CourierReturnList />
          </LegacyCourierRoute>
        </CourierEnabledRoute>
      }
    />
  </>
);
