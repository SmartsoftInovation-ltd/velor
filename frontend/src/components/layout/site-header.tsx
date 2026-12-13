import Link from "next/link";
import { cookies, headers } from "next/headers";
import { UserIcon } from "@/components/ui/icons-nav";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { getMenuCategories } from "@/lib/shop-categories";
import { SESSION_COOKIE } from "@/lib/shopper-auth";
import { storeHostFrom } from "@/lib/store-api";
import { CartButton } from "./cart-button";
import { HeaderActions } from "./header-actions";
import { HeaderSearch } from "./header-search";
import { Logo } from "./logo";
import { MobileMenu } from "./mobile-menu";
import { NavBar } from "./nav-bar";
import { WishlistButton } from "./wishlist-button";

export async function SiteHeader() {
  // Only whether a session cookie exists; the account page checks it with the API
  const signedIn = (await cookies()).has(SESSION_COOKIE);
  const categories = await getMenuCategories(storeHostFrom(await headers()));

  return (
    <header className="sticky top-0 z-30 border-b border-border-subtle bg-bg-surface/85 backdrop-blur-md">
      {/* Identity, search, account. A three-track grid rather than a flex row.
          The outer tracks size to their content and the middle one takes the
          rest, so the field centres in the gap between the logo and the
          actions — not on the page, which the two unequal sides would skew.
          The field is one element that drops to its own line below md — a
          second one for small screens would put two identical labels in the
          DOM. Below md the grid is two tracks: the logo's track can shrink
          (minmax(0,1fr)), so a long store name truncates rather than pushing
          the actions onto a line of their own. */}
      <div className="container grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 py-3 md:h-16 md:grid-cols-[auto_1fr_auto] md:gap-x-4 md:py-0">
        <Logo />

        <HeaderSearch className="order-3 col-span-2 w-full md:order-none md:col-span-1 md:mx-auto md:max-w-[35rem]" />

        <div className="flex items-center justify-self-end gap-1 sm:gap-2">
          {/* One pill, one sliding ground — see HeaderActions. */}
          <HeaderActions>
            <WishlistButton />

            {/* Hairlines between the three slots. z-1 keeps them above the
                sliding ground, which passes behind. Below md the tab bar
                carries the cart, so the header gives its room to the logo. */}
            <span className="hidden md:contents">
              <span
                aria-hidden="true"
                className="relative z-1 mx-0.5 h-5 w-px shrink-0 bg-border-default"
              />

              <CartButton />
            </span>

            {/* Wishlist and theme stay in the header on every width; below md
                the cart lives in the tab bar instead. */}
            <span className="contents">
              <span
                aria-hidden="true"
                className="relative z-1 mx-0.5 h-5 w-px shrink-0 bg-border-default"
              />

              <ThemeToggle bare />
            </span>
          </HeaderActions>

          {/* A link, not a Button: nesting a <button> inside an <a> gives the
              row two focus stops for one target. */}
          <Link
            href={signedIn ? "/account" : "/sign-in"}
            className="shine ml-2 hidden h-10 items-center gap-2 rounded-full bg-brand-500 px-5 text-body font-medium whitespace-nowrap text-on-brand shadow-brand transition-colors duration-200 ease-[var(--ease-hover)] hover:bg-brand-600 sm:inline-flex"
          >
            <UserIcon className="relative z-2 size-4" />
            <span className="relative z-2">{signedIn ? "My account" : "Log in"}</span>
          </Link>

          <MobileMenu signedIn={signedIn} />
        </div>
      </div>

      {/* Catalogue navigation. The mobile drawer covers this below lg. */}
      <div data-nav-bar>
        <NavBar tone="sunken" categories={categories} className="hidden lg:block" />
      </div>
    </header>
  );
}
