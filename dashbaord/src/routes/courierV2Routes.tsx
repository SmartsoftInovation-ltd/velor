import { lazy } from "react";
import { Route } from "react-router";
import ProtectedRoute from "../components/routes/ProtectedRoute";
import CourierEnabledRoute from "../components/routes/CourierEnabledRoute";
import FeatureGate from "../components/routes/FeatureGate";

const ReadyToShip = lazy(() => import("../pages/Courier/ReadyToShip"));
const Shipments = lazy(() => import("../pages/Courier/Shipments"));
const NeedsAttention = lazy(() => import("../pages/Courier/NeedsAttention"));
const Returns = lazy(() => import("../pages/Courier/Returns"));
const Overview = lazy(() => import("../pages/Courier/Overview"));
const Payouts = lazy(() => import("../pages/Courier/Payouts"));
const IntegrationLogs = lazy(() => import("../pages/Courier/IntegrationLogs"));
const CourierSettingsPage = lazy(() => import("../pages/Courier/CourierSettingsPage"));

// Steadfast v2 screens: each needs the courierV2 flag and its own permission.
// Its own module so App.tsx stays component-only and the gates are tested
// without loading the whole app.
export const courierV2Routes = (
  <>
    <Route
      path="/courier/ready"
      element={
        <CourierEnabledRoute>
          <ProtectedRoute module="courier-delivery" action="view">
            <FeatureGate feature="courierV2" label="Steadfast shipping"><ReadyToShip /></FeatureGate>
          </ProtectedRoute>
        </CourierEnabledRoute>
      }
    />
    <Route
      path="/courier/shipments"
      element={
        <CourierEnabledRoute>
          <ProtectedRoute module="courier-delivery" action="view">
            <FeatureGate feature="courierV2" label="Steadfast shipping"><Shipments /></FeatureGate>
          </ProtectedRoute>
        </CourierEnabledRoute>
      }
    />
    <Route
      path="/courier/attention"
      element={
        <CourierEnabledRoute>
          <ProtectedRoute module="courier-delivery" action="edit">
            <FeatureGate feature="courierV2" label="Steadfast shipping"><NeedsAttention /></FeatureGate>
          </ProtectedRoute>
        </CourierEnabledRoute>
      }
    />
    <Route
      path="/courier/returns"
      element={
        <CourierEnabledRoute>
          <ProtectedRoute module="courier-return" action="view">
            <FeatureGate feature="courierV2" label="Steadfast shipping"><Returns /></FeatureGate>
          </ProtectedRoute>
        </CourierEnabledRoute>
      }
    />
    <Route
      path="/courier/overview"
      element={
        <CourierEnabledRoute>
          <ProtectedRoute module="courier-delivery" action="view">
            <FeatureGate feature="courierV2" label="Steadfast shipping"><Overview /></FeatureGate>
          </ProtectedRoute>
        </CourierEnabledRoute>
      }
    />
    <Route
      path="/courier/payouts"
      element={
        <CourierEnabledRoute>
          <ProtectedRoute module="courier-delivery" action="view">
            <FeatureGate feature="courierV2" label="Steadfast shipping"><Payouts /></FeatureGate>
          </ProtectedRoute>
        </CourierEnabledRoute>
      }
    />
    <Route
      path="/courier/settings"
      element={
        <CourierEnabledRoute>
          <ProtectedRoute module="courier-merchant" action="view">
            <FeatureGate feature="courierV2" label="Steadfast shipping"><CourierSettingsPage /></FeatureGate>
          </ProtectedRoute>
        </CourierEnabledRoute>
      }
    />
    <Route
      path="/courier/logs"
      element={
        <CourierEnabledRoute>
          <ProtectedRoute module="courier-merchant" action="view">
            <FeatureGate feature="courierV2" label="Steadfast shipping"><IntegrationLogs /></FeatureGate>
          </ProtectedRoute>
        </CourierEnabledRoute>
      }
    />
  </>
);
