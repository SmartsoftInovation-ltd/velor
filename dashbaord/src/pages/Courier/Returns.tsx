import PageBreadcrumb from "../../components/common/PageBreadCrumb";
import PageMeta from "../../components/common/PageMeta";
import CourierAuthBanner from "../../components/courier/CourierAuthBanner";
import ReturnsTable from "../../components/tables/CourierTable/ReturnsTable";

// /courier/returns for courierV2 stores: parcels coming back, and the stock-in once they arrive
const Returns = () => (
  <>
    <PageMeta title="Returns | Baig Ecommerce Admin Dashboard" description="Recalled, cancelled and partly delivered parcels coming back" />
    <PageBreadcrumb pageTitle="Returns" />
    <CourierAuthBanner />
    <ReturnsTable />
  </>
);

export default Returns;
