import PageBreadcrumb from "../../components/common/PageBreadCrumb";
import PageMeta from "../../components/common/PageMeta";
import ComponentCard from "../../components/common/ComponentCard";
import PathaoBookingTable from "../../components/tables/CourierTable/PathaoBookingTable";

// Pathao is the only courier still booked from its own page; Steadfast lives
// under Courier → Ready to ship.
const CreateCourierDelivery = () => (
  <>
    <PageMeta
      title="Pathao delivery | Baig Ecommerce Admin Dashboard"
      description="Send pending web orders to Pathao"
    />
    <PageBreadcrumb pageTitle="Pathao delivery" className="mb-3" />
    <div className="space-y-6">
      <ComponentCard>
        <PathaoBookingTable />
      </ComponentCard>
    </div>
  </>
);

export default CreateCourierDelivery;
