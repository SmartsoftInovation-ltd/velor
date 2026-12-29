import PageBreadcrumb from "../../components/common/PageBreadCrumb";
import PageMeta from "../../components/common/PageMeta";
import CourierAuthBanner from "../../components/courier/CourierAuthBanner";
import ReadyToShipTable from "../../components/tables/CourierTable/ReadyToShipTable";

// /courier/ready for courierV2 stores: orders that can be booked with Steadfast
const ReadyToShip = () => (
  <>
    <PageMeta title="Ready to Ship | Baig Ecommerce Admin Dashboard" description="Book confirmed orders with Steadfast" />
    <PageBreadcrumb pageTitle="Ready to Ship" />
    <CourierAuthBanner />
    <ReadyToShipTable />
  </>
);

export default ReadyToShip;
