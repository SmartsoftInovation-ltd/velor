import Button from "../../components/ui/button/Button";
import { Link } from "react-router";
import ComponentCard from "../../components/common/ComponentCard";
import PageBreadcrumb from "../../components/common/PageBreadCrumb";
import PageMeta from "../../components/common/PageMeta";
// import Button from "../../components/ui/button/Button";
import { useFeature } from "../../components/routes/FeatureGate";
import CourierTable from "../../components/tables/CourierTable/CourierTable";

const CreateCourierDelivery = () => {
  const courierV2 = useFeature("courierV2");
  return (
    <>
      <PageMeta
        title="Baig Ecommerce Admin Dashboard"
        description="This is React.js Ecommerce Dashboard page for Baig Digital"
      />
      {/* Header row is just the trail and the list button — the card carries no
          second heading of its own. */}
      <PageBreadcrumb
        pageTitle="Courier Delivery"
        className="mb-3"
        hideTitle
        actions={
          <Link to="/courier-merchant-list">
            <Button className="!bg-[#D5F0E3] hover:!bg-[#B8E4CF] !text-[#0A6B43] font-normal text-sm px-4 py-2 rounded">
              Courier Merchant List
            </Button>
          </Link>
        }
      />
      <div className="space-y-6">
        <ComponentCard>
          {courierV2 && (
            <p className="mb-4 text-sm text-gray-600 dark:text-gray-400">
              Steadfast parcels are booked from{" "}
              <Link
                to="/courier/ready"
                className="font-medium text-accent-600 underline underline-offset-2 hover:text-accent-700 focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 dark:text-accent-400"
              >
                Courier → Ready to ship
              </Link>
              .
            </p>
          )}
          <CourierTable steadfastHidden={courierV2} />
        </ComponentCard>
      </div>
    </>
  );
};

export default CreateCourierDelivery;
