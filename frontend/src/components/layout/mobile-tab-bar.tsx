"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useCart } from "@/components/cart/use-cart";
import { CartIcon } from "@/components/ui/icons";
import { BoxIcon, GridIcon, HomeIcon, UserIcon } from "@/components/ui/icons-nav";
import { cn } from "@/lib/cn";

/** Which routes light up each tab. Product pages belong to Shop. */
const isActive = {
  home: (path: string) => path === "/",
  shop: (path: string) => path.startsWith("/shop") || path.startsWith("/product/"),
  cart: (path: string) => path.startsWith("/cart") || path.startsWith("/checkout"),
  track: (path: string) => path.startsWith("/track-order"),
  account: (path: string) => path.startsWith("/account") || path.startsWith("/wishlist"),
};

/**
 * The phone's thumb-reach navigation, below md: two tabs either side of a
 * raised cart button. A fixed bar, so the (shop) layout pairs it with a spacer
 * of the same height, and the chat button and toasts lift by --tab-bar-h
 * (globals.css) to stay clear of it. Search stays in the sticky header.
 */
export function MobileTabBar({ signedIn = false }: { signedIn?: boolean }) {
  const pathname = usePathname();
  const { totals } = useCart();
  const cartActive = isActive.cart(pathname);

  return (
    <nav
      aria-label="Quick links"
      data-tab-bar
      className="tab-bar-in fixed inset-x-0 bottom-0 z-30 border-t border-border-subtle bg-bg-surface/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-6px_16px_-8px_rgb(28_25_23/0.18)] backdrop-blur-md md:hidden"
    >
      <ul className="grid grid-cols-5 items-end">
        <li>
          <TabLink href="/" label="Home" active={isActive.home(pathname)}>
            <HomeIcon />
          </TabLink>
        </li>
        <li>
          <TabLink href="/shop" label="Shop" active={isActive.shop(pathname)}>
            <GridIcon />
          </TabLink>
        </li>
        <li className="flex justify-center">
          {/* The raised centre button: lifted half out of the bar, with a ring
              in the bar's colour so it reads as cut out of it */}
          <Link
            href="/cart"
            aria-label={`Cart, ${totals.count} items`}
            aria-current={cartActive ? "page" : undefined}
            className={cn(
              "group relative -mt-8 mb-3.5 flex size-14 items-center justify-center rounded-full bg-brand-500 text-on-brand shadow-lg ring-4 ring-bg-surface",
              "transition-[transform,background-color,box-shadow] duration-300 ease-[var(--ease-out)] active:scale-90",
              cartActive ? "-translate-y-1 bg-brand-600 shadow-xl" : "hover:-translate-y-0.5",
            )}
          >
            <CartIcon className="size-6 transition-transform duration-300 ease-[var(--ease-out)] group-active:-rotate-12" />
            {totals.count ? (
              <span
                // Re-keyed on the count, so each change replays the pop
                key={totals.count}
                className="tab-badge-pop absolute -top-0.5 -right-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-bg-inverse px-1 text-micro font-semibold text-text-inverse tabular ring-2 ring-bg-surface"
              >
                {totals.count > 99 ? "99+" : totals.count}
              </span>
            ) : null}
          </Link>
        </li>
        <li>
          <TabLink href="/track-order" label="Track" active={isActive.track(pathname)}>
            <BoxIcon />
          </TabLink>
        </li>
        <li>
          <TabLink
            href={signedIn ? "/account" : "/sign-in"}
            label={signedIn ? "Account" : "Log in"}
            active={isActive.account(pathname)}
          >
            <UserIcon />
          </TabLink>
        </li>
      </ul>
    </nav>
  );
}

function TabLink({
  href,
  label,
  active,
  children,
}: {
  href: string;
  label: string;
  active: boolean;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group relative flex min-h-16 flex-col items-center justify-center gap-1 text-micro font-medium transition-colors duration-200 ease-out",
        active ? "text-text-brand" : "text-text-secondary hover:text-text-primary",
      )}
    >
      {/* The active marker grows from the centre rather than popping in */}
      <span
        aria-hidden="true"
        className={cn(
          "absolute top-0 h-0.5 w-8 rounded-b-full bg-brand-500 transition-[transform,opacity] duration-300 ease-[var(--ease-out)]",
          active ? "scale-x-100 opacity-100" : "scale-x-0 opacity-0",
        )}
      />
      <span
        aria-hidden="true"
        className={cn(
          "flex h-7 w-12 items-center justify-center rounded-full transition-[background-color,transform] duration-300 ease-[var(--ease-out)] group-active:scale-90 [&>svg]:size-[22px]",
          active ? "-translate-y-0.5 bg-brand-50" : "",
        )}
      >
        {children}
      </span>
      {label}
    </Link>
  );
}
