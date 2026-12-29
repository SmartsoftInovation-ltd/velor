import PageBreadcrumb from "../../components/common/PageBreadCrumb";
import PageMeta from "../../components/common/PageMeta";
import CourierHelp from "../../components/courier/CourierHelp";
import SteadfastSettings from "../../components/courier/SteadfastSettings";
import PathaoSettings from "../../components/courier/pathao/PathaoSettings";

// /courier/settings for courierV2 stores (route added in Task 13). The legacy
// /courier page renders SteadfastSettings without the v2 cards.
const CourierSettingsPage = () => (
  <>
    <PageMeta title="Courier Settings | Baig Ecommerce Admin Dashboard" description="Connect Steadfast and Pathao and set the booking defaults" />
    <PageBreadcrumb pageTitle="Courier Settings" />
    <div className="mb-4">
      <CourierHelp />
    </div>
    <SteadfastSettings showV2Cards />
    <section aria-labelledby="pathao-settings-title" className="mt-10">
      <h2 id="pathao-settings-title" className="mb-4 text-lg font-semibold text-gray-900 dark:text-white/90">Pathao</h2>
      <PathaoSettings />
    </section>
  </>
);

export default CourierSettingsPage;
