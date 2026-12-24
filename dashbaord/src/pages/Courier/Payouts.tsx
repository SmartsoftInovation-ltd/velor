import PageBreadcrumb from "../../components/common/PageBreadCrumb";
import PageMeta from "../../components/common/PageMeta";
import CourierAuthBanner from "../../components/courier/CourierAuthBanner";
import PayoutsAndCod from "../../components/courier/finance/PayoutsAndCod";

// /courier/payouts for courierV2 stores: Steadfast payments, COD owed and the CSV export
const Payouts = () => (
  <>
    <PageMeta title="Payouts & COD | Baig Ecommerce Admin Dashboard" description="Steadfast payouts, COD owed and CSV export" />
    <PageBreadcrumb pageTitle="Payouts & COD" />
    <CourierAuthBanner />
    <PayoutsAndCod />
  </>
);

export default Payouts;
