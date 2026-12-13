# Storefront responsive audit

Scope: `frontend/` (Next.js 16, App Router, Tailwind v4, React 19). The platform
console (`dashbaord/`) and `backend/` are out of scope.

Audited 2026-12-13 against the UAT store (`uat.website.mysmartsoftinnovation.com`)
with a headless Chromium run over every route at 320, 360, 375, 414, 480, 640,
768, 1024, 1280, 1440 and 1920 px (script: element edges past the viewport,
tap targets under 32px, console errors), plus screenshots at 375 and 1440.

## 1. Architecture

| Layer | File | Notes |
|---|---|---|
| Root shell | `src/app/layout.tsx` | fonts, theme script, store layout `data-*` attributes, toasts |
| Shop chrome | `src/app/(shop)/layout.tsx` | announcement bar, `SiteHeader`, `SiteFooter`, `ChatButton` |
| Auth pages | `src/app/(auth)/*` | full-page `AuthShell`, no shop chrome |
| Tokens | `src/app/globals.css` | semantic colours, type scale, `.container`, `--header-h`, store-layout variants |

Breakpoints are Tailwind's defaults (`sm` 640, `md` 768, `lg` 1024, `xl` 1280,
`2xl` 1536) plus `.container` steps at 40rem / 64rem / 96rem. `html, body` use
`overflow-x: clip`, so sideways overflow is clipped rather than scrollable: the
audit therefore measures element edges, not `scrollWidth`.

Header by width: below `md` logo + actions on one row and the search on a
second row; `md` one 64px row; `lg` adds the catalogue nav band. Below `lg` the
catalogue lives in the `MobileMenu` drawer.

## 2. Route inventory

| Page | Route | Layout | Before | Status |
|---|---|---|---|---|
| Home | `/` | shop | OK | Done · Passed |
| Shop | `/shop`, `?category=` `?q=` | shop | OK; product card cramped at 320 | Done · Passed |
| New arrivals / Best sellers / Offers / Limited offers | `/shop/*` | shop | OK | Done · Passed |
| Product | `/product/[slug]` (+ quick view) | shop | overflowed at 320 on some products | Done · Passed |
| Cart | `/cart` (+ cart drawer) | shop | OK | Done · Passed |
| Checkout | `/checkout` | shop | OK | Done · Passed |
| Checkout result | `/checkout/[result]` | shop | OK | Done · Passed (found and not-found) |
| Wishlist | `/wishlist` | shop | OK | Done · Passed |
| Track order | `/track-order` | shop | OK | Done · Passed |
| Account | `/account` | shop | OK (signed-out shows sign-in) | Done · Passed (signed-in view via mock API; grid overflow fixed) |
| About / Contact / FAQ / Outlets / Shipping / Returns | static routes | shop | OK | Done · Passed |
| Design system / Nav tones / Board preview | `/design-system`, `/design-system/nav-tones`, `/board/[slug]` | shop | nav-tones flag was an audit false positive | Done · Passed |
| Sign in / Sign up / Forgot / Reset / Verify OTP | `(auth)` routes | auth | OK | Done · Passed |
| Not found | any unknown URL | root | OK | Done · Passed |

"OK" = no element past the viewport edge at any of the 11 widths. The visual
pass per group still looks for cramped, clipped or oversized content.

## 3. Shared components

| Component | File | Mobile behaviour |
|---|---|---|
| Header | `layout/site-header.tsx` | two rows below md; cart moves to the tab bar below md |
| Search | `layout/header-search.tsx`, `search-panel.tsx` | full-width row below md |
| Catalogue nav | `layout/nav-bar.tsx`, `primary-nav.tsx`, `category-dropdown.tsx` | lg+ only; scrolls sideways when tight |
| Mobile menu | `layout/mobile-menu.tsx` + `ui/drawer.tsx` | drawer below lg |
| **Tab bar (new)** | `layout/mobile-tab-bar.tsx` | fixed bottom nav below md |
| Footer | `layout/site-footer.tsx` | stacks |
| Chat button | `home/chat-button.tsx` | floats above the tab bar |
| Toasts | `ui/toast.tsx` | float above the chat button |
| Drawer / Modal | `ui/drawer.tsx`, `ui/modal.tsx` | native `<dialog>` in the top layer, `h-dvh` |
| Product card | `home/product-card.tsx` | used by home rails and every shop grid |
| Inputs / Buttons | `ui/input.tsx`, `ui/button.tsx` | inputs lift to 16px below sm (no iOS zoom) |

No duplicate components found; every grid reuses `ProductCard`.

## 4. Findings

1. **No mobile bottom navigation.** Cart, search and account all sit in the header.
2. **Chat button and toasts** are positioned for a page with nothing at the bottom edge.
3. **`viewport-fit=cover` missing**, so `env(safe-area-inset-bottom)` (already used by
   the chat button and toasts) is always 0 on iPhones.
4. **320px header**: the wishlist + cart pill squeezes the store name to "Smart L…".
5. **320px product card**: title truncates hard, the rating count wraps, the Buy
   button label is cut.
6. ~~**Nav tones demo**: demo rows run past the edge on phones.~~ False positive: the row already scrolls inside a clipped frame.
7. Small tap targets (<32px) are inline text links ("Continue shopping", "Forgot
   password?", "Edit cart") and checkbox inputs — acceptable as inline links;
   checkboxes sit in labels with a full-row hit area.

## 5. Plan and agent assignments

Shared chrome first, by the main agent only (`src/components/layout/`, `src/components/ui/`,
`src/app/globals.css`, `src/app/layout.tsx`, `src/app/(shop)/layout.tsx`,
`src/components/home/chat-button.tsx`). Page agents may not edit those.

| Agent | Owns (may edit) | Routes |
|---|---|---|
| A — Home & listing | `components/home/*` (not chat-button), `components/shop/*`, `app/(shop)/page.tsx`, `app/(shop)/shop/**` | `/`, `/shop*` |
| B — Product | `components/product/*`, `app/(shop)/product/**`, `app/api/quick-view` | `/product/[slug]`, quick view |
| C — Cart & orders | `components/cart/*`, `components/checkout/*`, `components/wishlist/*`, `components/track/*`, matching `app/(shop)` routes | `/cart`, `/checkout*`, `/wishlist`, `/track-order` |
| D — Content, auth, account | `components/auth/*`, `components/account/*`, `components/info/*`, `components/about/*`, `components/not-found/*`, `components/design-system/*`, matching `app` routes | the rest |

## 6. Testing checklist (per page)

- [ ] 320, 375, 414, 768, 1024, 1440: no element past the viewport edge
- [ ] Nothing hidden behind the tab bar or the chat button below md
- [ ] Tap targets ≥ 40px for icon buttons
- [ ] Drawers and modals fit `100dvh` and scroll inside
- [ ] Dark theme still uses only semantic tokens
- [ ] `npm run lint` (150-line cap) and `npx tsc --noEmit` pass
- [ ] No new console errors
