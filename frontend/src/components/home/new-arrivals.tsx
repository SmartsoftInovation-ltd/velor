import { headers } from "next/headers";
import { SparkleIcon } from "@/components/ui/icons-nav";
import { getStoreProducts, recentProducts } from "@/lib/catalog/storefront";
import { storeHostFrom } from "@/lib/store-api";
import { Section } from "./section";
import { SeeMoreGrid } from "./see-more-grid";
import { SectionHeading } from "./section-heading";

// Two rows show at first; "See more" reveals the rest of these, then the shop
const POOL = 48;

export async function NewArrivals() {
  // Automatic: added in the last 7 days, else the latest products. No products, no section.
  const products = recentProducts(await getStoreProducts(storeHostFrom(await headers())), 7, POOL);
  if (!products.length) return null;

  return (
    <Section muted>
      <SectionHeading
        eyebrow="Just landed"
        icon={<SparkleIcon />}
        title="New arrivals"
        description="The latest additions to the shop."
      />

      <SeeMoreGrid products={products} />
    </Section>
  );
}
