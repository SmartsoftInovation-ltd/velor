import { headers } from "next/headers";
import { TagIcon } from "@/components/ui/icons-nav";
import { getLimitedOffers } from "@/lib/catalog/featured";
import { storeHostFrom } from "@/lib/store-api";
import { Section } from "./section";
import { SeeMoreGrid } from "./see-more-grid";
import { SectionHeading } from "./section-heading";

// The seller's picks under Website Management → Limited Offer; hidden until there are some
export async function LimitedOffers() {
  const products = await getLimitedOffers(storeHostFrom(await headers()));
  if (!products.length) return null;

  return (
    <Section muted>
      <SectionHeading
        tone="accent"
        eyebrow="While stock lasts"
        icon={<TagIcon />}
        title="Limited offers"
        description="Picked by the shop, while stock lasts."
      />

      <SeeMoreGrid products={products} />
    </Section>
  );
}
