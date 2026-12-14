import { Stars } from "@/components/ui/stars";
import { descriptionBlocks } from "@/lib/catalog/product-share";
import type { ProductDetail, Review } from "@/lib/catalog/types";
import { ReviewForm } from "./review-form";

export function DescriptionPanel({ product }: { product: ProductDetail }) {
  // The dashboard saves rich-text HTML. Shown as plain paragraphs rather than
  // injected, so nothing a seller pasted in can run on the shop's page.
  const blocks = descriptionBlocks(product.description);

  return (
    <div className="space-y-5">
      <div className="max-w-2xl space-y-3 text-body text-text-secondary">
        {blocks.length ? (
          blocks.map((block, index) => <p key={index}>{block}</p>)
        ) : (
          <p>The seller has not added a description for this product yet.</p>
        )}
      </div>
    </div>
  );
}

// The editor's formatting, styled with tokens. Quill 2 writes every list as
// <ol> and marks each item bullet or ordered, so the marker follows the item.
const SPEC_PROSE =
  "max-w-2xl space-y-3 text-body break-words text-text-secondary [&_a]:font-medium [&_a]:text-text-brand [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-border-brand [&_blockquote]:pl-4 [&_h1]:text-h2 [&_h1]:font-semibold [&_h1]:text-text-primary [&_h2]:text-h3 [&_h2]:font-semibold [&_h2]:text-text-primary [&_h3]:font-semibold [&_h3]:text-text-primary [&_h4]:font-semibold [&_h4]:text-text-primary [&_li]:pl-1 [&_li]:marker:text-text-brand [&_li[data-list=bullet]]:list-disc [&_li[data-list=ordered]]:list-decimal [&_ol]:list-decimal [&_ol]:space-y-1.5 [&_ol]:pl-5 [&_strong]:font-semibold [&_strong]:text-text-primary [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5";

// Shows only what the seller wrote in the dashboard's Specifications editor
export function SpecificationPanel({ product }: { product: ProductDetail }) {
  if (!product.specificationsHtml && !product.variantSpecifications.length) {
    return <p className="text-body text-text-secondary">The seller has not added specifications for this product yet.</p>;
  }

  return (
    <div className="space-y-6">
      {product.specificationsHtml ? (
        // Cleaned to the editor's own tags in lib/rich-text.ts before it gets here
        <div className={SPEC_PROSE} dangerouslySetInnerHTML={{ __html: product.specificationsHtml }} />
      ) : null}

      {product.variantSpecifications.map((entry) => (
        <section key={entry.label} className="space-y-2">
          <h3 className="text-small font-semibold text-text-primary">{entry.label}</h3>
          {/* Cleaned the same way as the product's own specifications */}
          <div className={SPEC_PROSE} dangerouslySetInnerHTML={{ __html: entry.html }} />
        </section>
      ))}
    </div>
  );
}

export function ReviewsPanel({
  slug,
  reviews,
  rating,
  count,
}: {
  slug: string;
  reviews: Review[];
  rating: number;
  count: string;
}) {
  if (!reviews.length) {
    return (
      <div className="space-y-6">
        <p className="text-body text-text-secondary">No reviews yet. Be the first to review this product.</p>
        <ReviewForm slug={slug} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4 rounded-lg bg-bg-sunken p-4">
        <p className="text-display font-semibold tabular text-text-primary">{rating}</p>
        <div className="space-y-1">
          <Stars rating={rating} />
          <p className="text-caption text-text-tertiary">Based on {count} ratings</p>
        </div>
      </div>

      <ReviewForm slug={slug} />

      <ul className="divide-y divide-border-subtle">
        {reviews.map((review) => (
          <li key={review.id} className="space-y-2 py-5 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center gap-3">
              <Stars rating={review.rating} />
              <p className="text-small font-semibold text-text-primary">
                {review.title}
              </p>
            </div>
            <p className="text-small text-text-secondary">{review.body}</p>
            <p className="text-caption text-text-tertiary">
              {review.author} · {review.date}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
