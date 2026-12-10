// Shared layout breakpoints (px), matching Tailwind's `md` and `lg`. Kept out
// of useIsMobile.ts so tests that mock that hook (default export only) don't
// lose these.
// MOBILE_BP: below it phones get mobile cards, bottom-sheet modals and the
// sticky action bar. DRAWER_BP: below it the sidebar is an off-canvas drawer.
export const MOBILE_BP = 768;
export const DRAWER_BP = 1024;

// Media query matching widths below `breakpoint`.
export const belowQuery = (breakpoint: number) => `(max-width: ${breakpoint - 1}px)`;
