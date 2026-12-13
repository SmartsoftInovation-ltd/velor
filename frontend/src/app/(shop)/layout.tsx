import { cookies, headers } from "next/headers";
import { OrderedBagSync } from "@/components/cart/ordered-bag-sync";
import { ShopStorageProvider } from "@/components/cart/shop-storage-provider";
import { ChatButton } from "@/components/home/chat-button";
import { MobileTabBar } from "@/components/layout/mobile-tab-bar";
import { SiteFooter } from "@/components/layout/site-footer";
import { SiteHeader } from "@/components/layout/site-header";
import { chatButtonChannels } from "@/lib/chat-channels";
import { SESSION_COOKIE } from "@/lib/shopper-auth";
import { getStore, storeHostFrom } from "@/lib/store-api";

/**
 * The storefront chrome. Everything shopping-facing sits under it; the (auth)
 * group deliberately does not, so a sign-in page is a page on its own with no
 * nav to wander off into mid-flow.
 *
 * The cart and wishlist are opened here, keyed by the store this domain
 * belongs to, so the header count and every page below share them.
 */
export default async function ShopLayout({ children }: LayoutProps<"/">) {
  const store = await getStore(storeHostFrom(await headers()));
  // WhatsApp, Call and Messenger from Site Information; no button until one is filled in
  const channels = chatButtonChannels(store);
  // Only whether a session cookie exists, as the header does
  const signedIn = (await cookies()).has(SESSION_COOKIE);

  return (
    <ShopStorageProvider tenantId={store?.id ?? ""}>
      {/* Always in the page, hidden unless the store turned it on, so the Platform
          Console's preview can show it without a reload. */}
      <p
        id="announcement-bar"
        className="hidden bg-brand-500 px-4 py-2 text-center text-small font-medium text-on-brand announcement-on:block"
      >
        {store?.announcementText}
      </p>
      <SiteHeader />
      <div className="flex-1">{children}</div>
      <SiteFooter />
      {/* Holds the footer clear of the fixed tab bar, which covers exactly this */}
      <div aria-hidden="true" className="h-[calc(var(--tab-bar-h)+env(safe-area-inset-bottom))] md:hidden" />
      <MobileTabBar signedIn={signedIn} />
      {/* Drops cart lines the shop has already turned into an order */}
      <OrderedBagSync />
      {channels.length ? <ChatButton channels={channels} /> : null}
    </ShopStorageProvider>
  );
}
