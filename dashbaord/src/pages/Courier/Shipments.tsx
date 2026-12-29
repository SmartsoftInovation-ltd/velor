import PageBreadcrumb from "../../components/common/PageBreadCrumb";
import PageMeta from "../../components/common/PageMeta";
import CourierAuthBanner from "../../components/courier/CourierAuthBanner";
import ShipmentsTable from "../../components/tables/CourierTable/ShipmentsTable";

// /courier/shipments for courierV2 stores: every Steadfast shipment, by status
const Shipments = () => (
  <>
    <PageMeta title="Shipments | Baig Ecommerce Admin Dashboard" description="Track Steadfast shipments by status" />
    <PageBreadcrumb pageTitle="Shipments" />
    <CourierAuthBanner />
    <ShipmentsTable />
  </>
);

export default Shipments;
