import PageBreadcrumb from "../../components/common/PageBreadCrumb";
import PageMeta from "../../components/common/PageMeta";
import CourierHelp from "../../components/courier/CourierHelp";
import SteadfastSettings from "../../components/courier/SteadfastSettings";

// /courier/settings for courierV2 stores (route added in Task 13). The legacy
// /courier page renders SteadfastSettings without the v2 cards.
const CourierSettingsPage = () => (
  <>
    <PageMeta title="Courier Settings | Baig Ecommerce Admin Dashboard" description="Connect Steadfast and set the booking defaults" />
    <PageBreadcrumb pageTitle="Courier Settings" />
    <div className="mb-4">
      <CourierHelp />
    </div>
    <SteadfastSettings showV2Cards />
  </>
);

export default CourierSettingsPage;
