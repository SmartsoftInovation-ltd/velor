import { lazy } from "react";
import { Route } from "react-router";
import ProtectedRoute from "../components/routes/ProtectedRoute";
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
        <ProtectedRoute module="courier-delivery" action="view">
          <FeatureGate feature="courierV2" label="Steadfast shipping"><ReadyToShip /></FeatureGate>
        </ProtectedRoute>
      }
    />
    <Route
      path="/courier/shipments"
      element={
        <ProtectedRoute module="courier-delivery" action="view">
          <FeatureGate feature="courierV2" label="Steadfast shipping"><Shipments /></FeatureGate>
        </ProtectedRoute>
      }
    />
    <Route
      path="/courier/attention"
      element={
        <ProtectedRoute module="courier-delivery" action="edit">
          <FeatureGate feature="courierV2" label="Steadfast shipping"><NeedsAttention /></FeatureGate>
        </ProtectedRoute>
      }
    />
    <Route
      path="/courier/returns"
      element={
        <ProtectedRoute module="courier-return" action="view">
          <FeatureGate feature="courierV2" label="Steadfast shipping"><Returns /></FeatureGate>
        </ProtectedRoute>
      }
    />
    <Route
      path="/courier/overview"
      element={
        <ProtectedRoute module="courier-delivery" action="view">
          <FeatureGate feature="courierV2" label="Steadfast shipping"><Overview /></FeatureGate>
        </ProtectedRoute>
      }
    />
    <Route
      path="/courier/payouts"
      element={
        <ProtectedRoute module="courier-delivery" action="view">
          <FeatureGate feature="courierV2" label="Steadfast shipping"><Payouts /></FeatureGate>
        </ProtectedRoute>
      }
    />
    <Route
      path="/courier/settings"
      element={
        <ProtectedRoute module="courier-merchant" action="view">
          <FeatureGate feature="courierV2" label="Steadfast shipping"><CourierSettingsPage /></FeatureGate>
        </ProtectedRoute>
      }
    />
    <Route
      path="/courier/logs"
      element={
        <ProtectedRoute module="courier-merchant" action="view">
          <FeatureGate feature="courierV2" label="Steadfast shipping"><IntegrationLogs /></FeatureGate>
        </ProtectedRoute>
      }
    />
  </>
);
