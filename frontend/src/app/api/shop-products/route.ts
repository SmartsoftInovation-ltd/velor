import { headers } from "next/headers";
import { parseShopQuery } from "@/lib/catalog/query-params";
import { searchProducts } from "@/lib/catalog/shop";
import { getStoreProducts, toCatalogProduct } from "@/lib/catalog/storefront";
import { storeHostFrom } from "@/lib/store-api";

/**
 * GET /api/shop-products?<shop filters>&page=N: the next batch of the shop
 * grid's infinite scroll. Takes the same query string as /shop, so the batch
 * matches the filters and sort on screen. A route handler, not a Server
 * Action: the grid has to drop a request when the shopper changes filters
 * mid-scroll, and actions cannot be cancelled. The answer depends on the
 * Host, so nothing may cache it.
 */
export async function GET(request: Request) {
  const query = parseShopQuery(Object.fromEntries(new URL(request.url).searchParams));
  const products = await getStoreProducts(storeHostFrom(await headers()));
  const result = searchProducts(products.map(toCatalogProduct), query);

  return Response.json(
    { products: result.products, hasMore: result.page < result.pageCount },
    { headers: { "Cache-Control": "no-store" } },
  );
}
