import Link from "next/link";
import type { ComponentProps } from "react";
import { shopLinkRel } from "@/lib/catalog/query-params";

/** A link to a shop URL that tells crawlers not to follow it when it is a filter combination. */
export function ShopLink({ href, ...props }: ComponentProps<typeof Link> & { href: string }) {
  return <Link href={href} rel={shopLinkRel(href)} {...props} />;
}
