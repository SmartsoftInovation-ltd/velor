import { Link } from "react-router";
import ComponentCard from "../../components/common/ComponentCard";
import PageBreadcrumb from "../../components/common/PageBreadCrumb";
import PageMeta from "../../components/common/PageMeta";
import Button from "../../components/ui/button/Button";
import CreateRetailSaleOrderForm from "../../components/sales/CreateRetailSaleOrderForm";

const CreateRetailSaleOrder = () => {
  // The trail and the list button live in a header card at the top of the
  // form's main column, so the summary column can start level with it.
  const header = (
    <PageBreadcrumb
      pageTitle="Create Retail Sale Order"
      className=""
      hideTitle
      actions={
        <Link to="/sale-order-list" className="w-full sm:w-auto">
          <Button className="!bg-accent-500 hover:!bg-accent-600 !text-white font-semibold px-4 py-2 rounded w-full sm:w-auto">
            Order List
          </Button>
        </Link>
      }
    />
  );

  return (
    <>
      <PageMeta
        title="Baig Ecommerce Admin Dashboard"
        description="This is React.js Ecommerce Dashboard page for Baig Digital"
      />
      <div className="flex h-auto md:h-[calc(100vh-6.5rem)] md:min-h-[520px] flex-col">
        <ComponentCard
          className="flex flex-1 min-h-0 flex-col"
          bodyClassName="!p-0"
          fillBody
        >
          <CreateRetailSaleOrderForm header={header} />
        </ComponentCard>
      </div>
    </>
  );
};

export default CreateRetailSaleOrder;
