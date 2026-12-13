// iOS Safari zooms the page when a field under 16px gets focus. Form fields
// therefore default to 16px on phones and 14px from md up. A caller that sets
// its own text size keeps exactly that size, as before (otherwise the md:
// default would beat its unprefixed class from md up).
const TEXT_SIZE = /(^|\s)([\w-]+:)*!?text-(xs|sm|base|lg|[2-9]?xl|theme-[\w-]+|\[\d[^\]]*\])(?=\s|$)/;

export const FIELD_TEXT = "text-base md:text-sm";

export const fieldTextSize = (className = "") => (TEXT_SIZE.test(className) ? "" : FIELD_TEXT);
