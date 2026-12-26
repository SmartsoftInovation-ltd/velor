import { NextResponse, type NextRequest } from "next/server";
import { REFINING_PARAMS } from "@/lib/catalog/query-params";

// AI and SEO-tool crawlers seen walking the shop's filter combinations without
// end. Search engines (Googlebot, Bingbot) are deliberately not listed.
const FILTER_CRAWLERS = /GPTBot|ClaudeBot|CCBot|Bytespider|AhrefsBot|SemrushBot/i;

/** A listed crawler asking for a filtered, sorted or searched /shop URL. */
function isCrawlerOnShopFilter(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;
  if (pathname !== "/shop" && !pathname.startsWith("/shop/")) return false;
  if (!FILTER_CRAWLERS.test(request.headers.get("user-agent") ?? "")) return false;
  return REFINING_PARAMS.some((param) => searchParams.has(param));
}

/**
 * Runs before every page, route-handler and Server Action request.
 *
 * - One access-log line per request, so the server log shows who is asking for
 *   what. The API only ever sees this server's address, so without it a visitor
 *   hammering the shop cannot be told apart from real shoppers.
 *   STOREFRONT_REQUEST_LOG=off silences it.
 * - A listed crawler on a filter URL gets 403 before anything renders or calls
 *   the API. robots.txt already asks them not to; this stops the ones that keep
 *   coming. Plain shop, category, brand and product pages stay open to all.
 * - SITE_NOINDEX=true (UAT) marks every page noindex. Default off, so production
 *   is unchanged. robots.txt stays open: a crawler must fetch a page to read it.
 */
export function proxy(request: NextRequest) {
  if (process.env.STOREFRONT_REQUEST_LOG !== "off") {
    const ip =
      request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "-";
    const ua = request.headers.get("user-agent") ?? "-";
    const { pathname, search } = request.nextUrl;
    console.log(
      `[req] ${request.method} ${request.headers.get("host") ?? "-"}${pathname}${search} ip=${ip} ua=${JSON.stringify(ua)}`,
    );
  }

  if (isCrawlerOnShopFilter(request)) {
    return new NextResponse("Filter pages are not open to crawlers.", { status: 403 });
  }

  const response = NextResponse.next();
  const { pathname } = request.nextUrl;
  if (process.env.SITE_NOINDEX === "true" && pathname !== "/robots.txt" && pathname !== "/sitemap.xml") {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|svg|webp|avif|ico|css|js|woff2?)$).*)"],
};
