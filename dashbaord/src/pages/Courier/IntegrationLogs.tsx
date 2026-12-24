import PageBreadcrumb from "../../components/common/PageBreadCrumb";
import PageMeta from "../../components/common/PageMeta";
import IntegrationLogs from "../../components/courier/logs/IntegrationLogs";

// /courier/logs for courierV2 stores: what we sent to Steadfast and what it sent back
const IntegrationLogsPage = () => (
  <>
    <PageMeta title="Integration Logs | Baig Ecommerce Admin Dashboard" description="Steadfast API calls and webhook deliveries" />
    <PageBreadcrumb pageTitle="Integration Logs" />
    <IntegrationLogs />
  </>
);

export default IntegrationLogsPage;
