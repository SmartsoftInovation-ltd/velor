import PageBreadcrumb from "../../components/common/PageBreadCrumb";
import PageMeta from "../../components/common/PageMeta";
import CourierAuthBanner from "../../components/courier/CourierAuthBanner";
import NeedsAttentionTable from "../../components/tables/CourierTable/NeedsAttentionTable";

// /courier/attention for courierV2 stores: shipments that need a person, grouped by why
const NeedsAttention = () => (
  <>
    <PageMeta title="Needs Attention | Baig Ecommerce Admin Dashboard" description="Shipments that need staff action" />
    <PageBreadcrumb pageTitle="Needs Attention" />
    <CourierAuthBanner />
    <NeedsAttentionTable />
  </>
);

export default NeedsAttention;
