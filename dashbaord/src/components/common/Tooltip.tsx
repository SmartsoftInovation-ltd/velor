import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

// Gap kept between the tooltip and the viewport edges.
const EDGE = 8;

type Anchor = { x: number; top: number; bottom: number };
type Placement = { left: number; top: number; arrow: number; below: boolean };

// Hover label for icon buttons. Drawn in a portal on <body>, above every
// layer, so a scrolling table, a sticky header or a virtualized row can't
// clip or cover it. It is measured once drawn and kept inside the viewport:
// near the left/right edge it slides in (the arrow still points at the
// trigger), long text wraps, and with no room above it opens below.
const Tooltip = ({ text, children }: { text: string; children: ReactNode }) => {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [place, setPlace] = useState<Placement | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);

  const show = () => {
    const r = ref.current?.getBoundingClientRect();
    if (r) {
      setPlace(null);
      setAnchor({ x: r.left + r.width / 2, top: r.top, bottom: r.bottom });
    }
  };
  const hide = () => {
    setAnchor(null);
    setPlace(null);
  };

  useLayoutEffect(() => {
    const tip = tipRef.current;
    if (!anchor || !tip) return;
    const { width, height } = tip.getBoundingClientRect();
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const left = Math.min(Math.max(anchor.x - width / 2, EDGE), Math.max(EDGE, vw - width - EDGE));
    const below = anchor.top - 8 - height < EDGE;
    setPlace({
      left,
      top: below ? anchor.bottom + 8 : anchor.top - 8 - height,
      arrow: Math.min(Math.max(anchor.x - left, 8), width - 8),
      below,
    });
  }, [anchor]);

  return (
    <div ref={ref} className="inline-flex" onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}>
      {children}
      {anchor &&
        createPortal(
          <div
            ref={tipRef}
            role="tooltip"
            className="pointer-events-none fixed z-[1000000]"
            // First paint is hidden at the top-left so it can be measured
            style={place ? { left: place.left, top: place.top } : { left: 0, top: 0, visibility: "hidden" }}
          >
            <div className="relative w-max max-w-[min(16rem,calc(100vw-1rem))] break-words rounded bg-gray-900 px-2.5 py-1 text-[11px] font-semibold text-white shadow-lg">
              {text}
              <div
                className={`absolute -translate-x-1/2 border-4 border-transparent ${
                  place?.below ? "bottom-full border-b-gray-900" : "top-full border-t-gray-900"
                }`}
                style={{ left: place?.arrow ?? "50%" }}
              />
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};

export default Tooltip;
