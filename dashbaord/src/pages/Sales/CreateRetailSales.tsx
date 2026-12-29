import { Link } from "react-router";
import ComponentCard from "../../components/common/ComponentCard";
import PageBreadcrumb from "../../components/common/PageBreadCrumb";
import PageMeta from "../../components/common/PageMeta";
import Button from "../../components/ui/button/Button";
import CreateRetailSalesForm from "../../components/sales/CreateRetailSalesForm";

const CreateRetailSales = () => {
  // The trail and the list button live in a header card at the top of the
  // form's main column, so the summary column can start level with it.
  const header = (
    <PageBreadcrumb
      pageTitle="Create Retail Sales"
      className=""
      hideTitle
      actions={
        <Link to="/sales-history" className="w-full sm:w-auto">
          <Button className="!bg-accent-500 hover:!bg-accent-600 !text-white font-semibold px-4 py-2 rounded w-full sm:w-auto">
            Sales History List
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
      <div className="flex h-auto lg:h-[calc(100vh-6.5rem)] lg:min-h-[520px] flex-col">
        <ComponentCard
          className="flex flex-1 min-h-0 flex-col"
          bodyClassName="!p-0"
          fillBody
        >
          <CreateRetailSalesForm header={header} />
        </ComponentCard>
      </div>
    </>
  );
};

export default CreateRetailSales;
