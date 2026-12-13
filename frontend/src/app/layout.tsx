import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import { headers } from "next/headers";
import { BrandPreviewListener } from "@/components/brand-preview-listener";
import { ToastProvider } from "@/components/ui/toast";
import { brandThemeCss } from "@/lib/brand-theme";
import { shareImage } from "@/lib/share-image";
import { getStore, requestOrigin, storeHostFrom } from "@/lib/store-api";
import { storeIcons } from "@/lib/store-icons";
import "./globals.css";

const geist = Geist({
  variable: "--font-geist",
  subsets: ["latin"],
  display: "swap",
});

/**
 * `cover` lets the page run under a phone's notch and home indicator, so
 * env(safe-area-inset-*) reports real values: the tab bar, chat button and
 * toasts pad themselves clear of the indicator with it.
 */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

/**
 * Every page's defaults, in the store's name. The favicon is its logo, so it has
 * to be set here: do not put an icon file back in app/, file-based icons override
 * this for every store. metadataBase is what lets a page give a relative URL for
 * its share card, on whichever domain the store is on.
 */
export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const store = await getStore(storeHostFrom(requestHeaders));
  const origin = requestOrigin(requestHeaders);
  const name = store?.name || "ShoPzio";
  const description = `Shop online at ${name}.`;
  const image = shareImage(store?.logo, name);

  return {
    metadataBase: origin ? new URL(origin) : undefined,
    title: { default: name, template: `%s | ${name}` },
    description,
    icons: storeIcons(store?.logo),
    openGraph: {
      type: "website",
      siteName: name,
      title: name,
      description,
      images: image ? [image] : undefined,
    },
    twitter: { card: image ? "summary_large_image" : "summary", title: name, description },
  };
}

/**
 * Applies the stored theme before first paint so dark mode never flashes
 * light. Must stay synchronous and inline — a deferred script paints too late.
 */
const themeScript = `
(function () {
  try {
    var stored = localStorage.getItem("theme");
    var theme =
      stored ||
      (window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light");
    document.documentElement.setAttribute("data-theme", theme);
  } catch (e) {
    document.documentElement.setAttribute("data-theme", "light");
  }
})();
`;

const originOf = (url?: string) => {
  try {
    return url ? new URL(url).origin : "";
  } catch {
    return "";
  }
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Here rather than in the (shop) layout so the sign-in pages and the 404 wear
  // the store's color too. Rendered on the server, so nothing flashes orange.
  const store = await getStore(storeHostFrom(await headers()));
  const brandCss = brandThemeCss(store?.primaryColor, store?.secondaryColor);
  const consoleOrigin = originOf(process.env.DASHBOARD_URL);

  return (
    // The inline script below sets data-theme before React hydrates, so the
    // server HTML and the live DOM necessarily differ on this element.
    <html
      lang="en"
      className={`${geist.variable} h-full antialiased`}
      data-banner={store?.bannerLayout}
      data-card={store?.cardLayout}
      data-grid={store?.gridColumns}
      data-category={store?.categoryLayout}
      data-gallery={store?.galleryPosition}
      data-thumbs={store?.thumbnailPosition}
      data-filter={store?.filterLayout}
      data-footer={store?.footerLayout}
      data-button={store?.buttonStyle}
      data-menu={store?.menuColor}
      data-menu-align={store?.menuAlign}
      data-announcement={store?.announcementText ? store.announcementEnabled : "off"}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        {brandCss ? <style dangerouslySetInnerHTML={{ __html: brandCss }} /> : null}
      </head>
      <body className="flex min-h-full flex-col">
        {/* A client boundary that only owns the toast stack — `children` stays
            server-rendered and passes straight through it. The site chrome is
            not here: the auth routes are full-page and carry none of it, so
            the header and footer belong to the (shop) group's layout. */}
        <ToastProvider>{children}</ToastProvider>
        {consoleOrigin ? <BrandPreviewListener parentOrigin={consoleOrigin} /> : null}
      </body>
    </html>
  );
}
