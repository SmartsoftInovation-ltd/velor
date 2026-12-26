import { NextResponse, type NextRequest } from "next/server";

/**
 * One access-log line per page, route-handler and Server Action request, so
 * the server log shows who is asking for what. The API only ever sees this
 * server's address, so without it a visitor hammering the shop cannot be told
 * apart from real shoppers. STOREFRONT_REQUEST_LOG=off silences it.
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
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|svg|webp|avif|ico|css|js|woff2?)$).*)"],
};
