import PageBreadcrumb from "../../components/common/PageBreadCrumb";
import PageMeta from "../../components/common/PageMeta";
import CourierAuthBanner from "../../components/courier/CourierAuthBanner";
import CourierOverview from "../../components/courier/overview/CourierOverview";

// /courier/overview for courierV2 stores: the store's own Steadfast numbers for a date range
const Overview = () => (
  <>
    <PageMeta title="Courier Overview | Baig Ecommerce Admin Dashboard" description="Shipment counts, success rate and COD for a date range" />
    <PageBreadcrumb pageTitle="Overview" />
    <CourierAuthBanner />
    <CourierOverview />
  </>
);

export default Overview;
