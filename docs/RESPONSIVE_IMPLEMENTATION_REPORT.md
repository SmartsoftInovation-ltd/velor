# Storefront responsive implementation report

2026-12-13 · scope `frontend/` · companion to `RESPONSIVE_AUDIT.md`. Not committed.

## 1. Totals

- **Routes discovered:** 29 tested URLs. That is 33 `page.tsx` routes, counting the dynamic `/product/[slug]`, `/board/[slug]` and `/checkout/[result]`, plus the 404.
- **Routes completed:** all of them. Two screens were reviewed in code only, because they need a session or a reset cookie: the signed-in `/account` and `/verify-otp`.
- **Implementation:** one main agent for the shared chrome, plus four page agents that never edited the same files (see the audit, §5).

## 2. Mobile navigation

**New `MobileTabBar`** (`src/components/layout/mobile-tab-bar.tsx`)
- Fixed to the bottom of the screen below `md` (768px).
- Five tabs: Home, Shop, Search, Cart and Account (shown as "Log in" when signed out).
- The active route is marked with a brand colour, a top bar and `aria-current="page"`. Shop stays active on `/product/*`; Cart stays active on `/checkout`.
- The Cart tab shows the live item count (99+ cap), from the same `useCart` store as the header.
- The Search tab focuses the sticky header's search field (`HEADER_SEARCH_ID`) rather than opening a second search.
- The bar pads for the safe area with `env(safe-area-inset-bottom)`. The root layout now exports `viewport: { viewportFit: "cover" }`; without it, iOS reports 0 for every safe-area inset.
- **Nothing is hidden behind it.** `--tab-bar-h` in `globals.css` is 65px below md, but only when `:root:has([data-tab-bar])`; elsewhere it is 0.
  - A spacer after the footer reserves that height.
  - The chat button and toasts add `--tab-bar-h` to their bottom offset.
  - The auth pages have no tab bar, so the variable is 0 there.
- **Header below md:** the cart moved to the tab bar. The pill now holds only the wishlist, so a long store name no longer truncates at 320px.
- **Drawers and modals** are native `<dialog>`s in the top layer, so they cover the bar.
- **Catalogue navigation** is unchanged: the drawer below `lg`, the nav band from `lg` up.
- The tab bar is limited to the `(shop)` layout. Sign-in pages stay chrome-free on purpose.

## 3. Breakpoints

The project's existing breakpoints were kept and no new ones were added:

- Tailwind `sm` 640, `md` 768, `lg` 1024, `xl` 1280.
- The `.container` steps.

Container queries were added where a component's own width matters more than the viewport:

- The product card (`@container/card`, with narrow rules at 160px and below).
- The wishlist card's action row.

Tested at 320, 360, 375, 414, 480, 640, 768, 1024, 1280, 1440 and 1920.

## 4. Fixes by area

**Shared (main agent)**
- Tab bar.
- Safe-area viewport.
- `--tab-bar-h` offsets for the chat button (`home/chat-button.tsx`) and toasts (`ui/toast.tsx`).
- Header cart moved to the tab bar below md.
- `id` on the header search field.

**Home & listing**
- **Product card at narrow widths:**
  - The title wraps to 2 lines.
  - The rating count no longer breaks.
  - "Buy Now" shows in full at 320.
  - The overlay layout no longer covers the discount badge.
  - The heart button no longer shrinks.
- The shop grid is 3 columns from 640, where it used to be 2 very wide columns.
- The list-view row is a grid; its actions take the full width on phones, where they used to overflow.
- Filter headers have a 40px tap height; chips are at least 32px.
- Section headings have tighter spacing on phones.

**Product**
- **Page overflowed at 320** on some products: the single-column grid was auto-sized. Fixed with `grid-cols-1`.
- **Quick view at 320×640:**
  - The close button covered the heart.
  - Add to cart and Buy Now were below the fold.
  - It now fits with no scrolling.
- The tabs fit at 320 and 375. Before, "Reviews" was cut off.
- The Share button is icon-only on phones, with an aria-label; Share and wishlist are 40px.
- The size chart has tighter padding so more columns show.

**Cart & orders**
- **Cart line row:** a grid, with the controls on one line at 320 and 375.
- **Checkout:** the Order Summary used `h-full`, which pushed the "details saved" note over the card edge. That happened at every width, desktop included.
- Checkout cards have less padding on phones.
- Wishlist: "Move to bag" no longer truncates.
- Track order: ten order chips stacked over a screen of rows; they are now one swipeable row on phones.

**Content & auth**
- The contact form card has less padding on phones.
- Everything else already passed.

## 5. Testing

- Headless Chromium, using Playwright from the local cache. No package was added to the project.
- **Before:** every route at all 11 widths. Flagged elements whose edges pass the viewport, tap targets under 32px and console errors. Plus screenshots at 375 and 1440.
- `html, body` use `overflow-x: clip`, so the checks measure element edges, not `scrollWidth`.
- Each page agent took before and after screenshots and re-ran the audit for its own routes.
- **Final pass with real data:** the key routes at 320, 375, 768 and 1440, plus the product routes at 1024. No element passes the viewport edge, and there are no console errors.
- The browser checked these shared behaviours:
  - The Search tab focuses the header field.
  - The footer ends above the tab bar.
  - The menu drawer covers the bar.
  - Above 768 the tab bar is hidden and the header cart is back.
  - Dark theme.
- `npx eslint src`: clean, including the 150-line cap.
- `npx tsc --noEmit`: clean.
- `npm run build` was not run: a dev server was using `.next`.

## 6. Gated screens and follow-up fixes

The three screens that need a login, a reset cookie or an order were opened in
Playwright without touching real accounts, SMS or orders:

- **Signed-in `/account`:** a local mock API stood in for UAT. It answered
  `GET /shop/me` with a fake shopper, refused every write, and passed reads
  through to UAT. The fake shopper has a long name and email on purpose.
  - **Found a bug the code review missed:** at 320 and 375 the page ran past
    the screen edge. Like the product page, its one-column grids grew to fit
    the long email.
  - Fixed with `grid-cols-1` on the page grid (`app/(shop)/account/page.tsx`)
    and on the details list (`components/account/account-details.tsx`).
  - Now clear at 320, 375, 768, 1024 and 1440.
- **`/verify-otp`:** Playwright set the plain-JSON `shop_reset` cookie, so no
  SMS was sent. The six code boxes are 42px each at 320, and nothing runs past
  the edge at any width.
- **`/checkout/success` with a found order:** used an existing UAT invoice,
  read only. Clear at 320, 375, 768, 1024 and 1440.

Two follow-up fixes:

- **Track order:** new `components/track/order-chip-row.tsx`, a small client
  leaf. When the order picked by `?order=` sits past the edge of the phone's
  chip row, the row scrolls sideways to show it. It sets `scrollLeft`, so the
  page does not jump. Verified with the last of 10 orders at 320 and 375.
- **Footer:** the last row now has end padding (`pr-16 sm:pr-20`), so at the
  very bottom of the page the chat button no longer covers the copyright
  line. Verified clear at 320, 375, 768 and 1440.

Not done:

- `npm run build`, because a dev server was using `.next`. Run it before
  shipping.

## 7. Files modified

New:
- `src/components/layout/mobile-tab-bar.tsx`
- `docs/RESPONSIVE_AUDIT.md`
- this report

Changed:
- **Shared:**
  - `app/layout.tsx`
  - `app/(shop)/layout.tsx`
  - `app/globals.css`
  - `components/layout/{site-header,header-search,site-footer}.tsx`
  - `components/ui/toast.tsx`
  - `components/home/chat-button.tsx`
- **Home & listing:**
  - `components/home/{product-card,section-heading}.tsx`
  - `components/shop/{product-grid,product-row,filter-section,active-filters}.tsx`
- **Product:**
  - `app/(shop)/product/[slug]/page.tsx`
  - `components/product/{quick-view,quick-view-purchase,product-tabs,product-summary,share-button,size-chart-button}.tsx`
- **Cart & orders:**
  - `components/cart/cart-line-row.tsx`
  - `components/checkout/{checkout-form,checkout-section,order-review}.tsx`
  - `components/wishlist/{wishlist-card,wishlist-view}.tsx`
  - `app/(shop)/track-order/page.tsx`
  - `components/track/order-chip-row.tsx` (new)
- **Content:**
  - `components/info/contact-form.tsx`
- **Account:**
  - `app/(shop)/account/page.tsx`
  - `components/account/account-details.tsx`

No backend, API, schema, state management or dependency changes.

## 8. Status

Complete for every discovered route. Every screen, including the three gated ones, has been checked in a browser.
