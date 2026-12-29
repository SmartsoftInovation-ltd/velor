import { Link } from "react-router";
import PageBreadcrumb from "../../components/common/PageBreadCrumb";
import PageMeta from "../../components/common/PageMeta";
import CreateVarintForm from "../../components/variant/CreateVariantForm";
import Button from "../../components/ui/button/Button";
import { useAuth } from "../../context/AuthContext";

const CreateVariant = () => {
  const { can } = useAuth();
  // The same rule as the /create-product route guard
  const canAddProduct = can("product", "add");

  return (
    <>
      <PageMeta
        title="Baig Ecommerce Admin Dashboard"
        description="This is React.js Ecommerce Dashboard page for Baig Digital"
      />
      {/* Header row is just the trail and the page links. Each variant block
          below is its own card with its own title, so no outer card wraps them. */}
      <PageBreadcrumb
        pageTitle="Create Variant"
        className="mb-3"
        hideTitle
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canAddProduct && (
              <Link to="/create-product">
                <Button className="!border !border-accent-100 !bg-accent-50 hover:!bg-accent-100 !text-accent-600 dark:!border-accent-500/20 dark:!bg-accent-500/15 dark:!text-accent-400 font-semibold text-sm px-4 py-2 !rounded">
                  Add Product
                </Button>
              </Link>
            )}
            <Link to="/variant-list">
              <Button className="!bg-accent-500 hover:!bg-accent-600 !text-white font-semibold text-sm px-4 py-2 rounded">
                Variant List
              </Button>
            </Link>
          </div>
        }
      />
      <CreateVarintForm />
    </>
  );
};

export default CreateVariant;
