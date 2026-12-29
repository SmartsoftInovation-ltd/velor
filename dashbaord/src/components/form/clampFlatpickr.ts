import type flatpickr from "flatpickr";

type Instance = flatpickr.Instance;

const MARGIN = 8;
// flatpickr repositions on resize through a 50ms debounce; run after it.
const RESIZE_DELAY = 60;

// Pull an open calendar back inside the viewport horizontally. flatpickr
// places a body-appended calendar against the field (right edge to right
// edge for "auto right", and again whenever a left-aligned one would spill
// off the right), so on a phone a field on the left half of the screen opens
// the ~310px calendar partly off the left edge. Leaves flatpickr's placement
// alone whenever it already fits, so wide screens are unchanged.
export function clampCalendarToViewport(instance: Instance) {
  const cal = instance.calendarContainer;
  if (!cal || !instance.isOpen || instance.config.static || instance.config.inline) return;
  const viewport = document.documentElement.clientWidth || window.innerWidth;
  const rect = cal.getBoundingClientRect();
  const maxLeft = viewport - rect.width - MARGIN;
  if (rect.left >= MARGIN && rect.left <= maxLeft) return;
  const left = Math.max(MARGIN, Math.min(rect.left, maxLeft));
  cal.style.left = `${left + window.scrollX}px`;
  cal.style.right = "auto";
}

// flatpickr hooks that apply the clamp after flatpickr positions the
// calendar: on open (onOpen fires just before flatpickr's own positioning, so
// wait a frame) and on window resize while open. Spread into the options of
// one flatpickr instance; each call returns hooks with their own state.
export function viewportClampHooks(): Pick<flatpickr.Options.Options, "onOpen" | "onClose" | "onDestroy"> {
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onResize: (() => void) | null = null;

  const clampNextFrame = (fp: Instance) => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => clampCalendarToViewport(fp));
  };

  const stop = () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    if (onResize) window.removeEventListener("resize", onResize);
    onResize = null;
  };

  return {
    onOpen: (_dates, _str, fp) => {
      clampNextFrame(fp);
      if (onResize) return;
      onResize = () => {
        clearTimeout(timer);
        timer = setTimeout(() => clampNextFrame(fp), RESIZE_DELAY);
      };
      window.addEventListener("resize", onResize);
    },
    onClose: stop,
    onDestroy: stop,
  };
}
