import { headers } from "next/headers";
import { CrownIcon } from "@/components/ui/icons-nav";
import { bestSellingProducts, getStoreProducts } from "@/lib/catalog/storefront";
import { storeHostFrom } from "@/lib/store-api";
import { Section } from "./section";
import { SeeMoreGrid } from "./see-more-grid";
import { SectionHeading } from "./section-heading";

// Two rows show at first; "See more" reveals the rest of these, then the shop
const POOL = 48;

export async function BestSellers() {
  const products = bestSellingProducts(await getStoreProducts(storeHostFrom(await headers())), POOL);
  if (!products.length) return null;

  return (
    <Section>
      <SectionHeading
        eyebrow="Most wanted"
        icon={<CrownIcon />}
        title="Best sellers"
        description="What customers buy most."
      />

      <SeeMoreGrid products={products} />
    </Section>
  );
}
