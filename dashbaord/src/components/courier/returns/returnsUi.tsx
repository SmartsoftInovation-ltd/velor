import { useEffect, useId, useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";
import { Modal } from "../../ui/modal";
import type { CourierError } from "../api";
import { courierErrorText, problemText } from "../shipmentMeta";
import { useFocusTrap } from "../useFocusTrap";

export const FIELD = "w-full rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-800 transition-colors placeholder:text-gray-400 focus:border-accent-400 focus:outline-none focus:ring-3 focus:ring-accent-500/15 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90";
export const LABEL = "mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300";
export const FIELD_ERROR = "mt-1.5 text-xs text-error-600 dark:text-error-400";
export const FOOT_BUTTON = "inline-flex h-10 items-center justify-center gap-2 rounded px-4 text-sm font-semibold transition-[color,background-color,transform] active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 disabled:cursor-not-allowed disabled:opacity-60 disabled:active:scale-100 max-md:h-11";
export const FOOT_QUIET = `${FOOT_BUTTON} border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300 dark:hover:bg-white/5`;
export const FOOT_MAIN = `${FOOT_BUTTON} bg-accent-500 text-white hover:bg-accent-600`;
export const ALERT = "rounded-lg bg-error-50 px-3 py-2 text-sm text-error-700 dark:bg-error-500/15 dark:text-error-400";

/** A server message shown to staff, cut to a sentence's length so a runaway body cannot flood the dialog */
export const shortText = (text: string, max = 200): string => (text.length > max ? `${text.slice(0, max).trimEnd()}…` : text);

/** Live "31/500" under a text field */
export const Counter = ({ id, value, max }: { id: string; value: string; max: number }) => (
  <p id={id} className="mt-1 text-right text-xs tabular-nums text-gray-500 dark:text-gray-400">{value.length}/{max}</p>
);

type Props = {
  title: string; onClose: () => void; children: ReactNode;
  /** Where focus goes on close when the opener is gone (a menu item unmounts as it opens the dialog) */
  restoreFocus?: () => HTMLElement | null;
  /** Changes when the content swaps to another view; focus moves back to the heading so it stays inside the dialog */
  view?: string;
  /** A phone gets a bottom sheet instead of a centred dialog (long, scrollable content) */
  sheet?: boolean;
  /** Room for code or tables */
  wide?: boolean;
  /** false: Esc, the backdrop and the close button do nothing; only the dialog's own button closes it */
  dismissible?: boolean;
};

const stay = () => {};

/**
 * The frame of the three return dialogs: a titled Modal that takes focus on open, keeps Tab inside,
 * and gives focus back to the button that opened it. Opened from inside the shipment panel, it
 * stacks on top of it, and Escape closes only this one.
 */
export default function ReturnsModal({ title, onClose, children, restoreFocus, view, sheet = false, wide = false, dismissible = true }: Props) {
  const titleId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);

  // Runs before the body's effects move focus in, so it records the opener
  useLayoutEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    return () => {
      const usable = back && back !== document.body && back.isConnected ? back : null;
      (usable ?? restoreFocus?.() ?? null)?.focus();
    };
    // the opener is read once, on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Modal isOpen onClose={dismissible ? onClose : stay} showCloseButton={dismissible} ariaLabelledBy={titleId} mobileVariant={sheet ? "sheet" : "centered"} className={wide ? "max-w-2xl" : "max-w-lg"}>
      <Body titleId={titleId} title={title} rootRef={rootRef} titleRef={titleRef} view={view}>{children}</Body>
    </Modal>
  );
}

function Body({ titleId, title, rootRef, titleRef, view, children }: {
  view?: string;
  titleId: string; title: string; rootRef: React.MutableRefObject<HTMLDivElement | null>;
  titleRef: React.MutableRefObject<HTMLHeadingElement | null>; children: ReactNode;
}) {
  useFocusTrap(rootRef);
  useEffect(() => {
    titleRef.current?.focus();
  }, [titleRef, view]);
  return (
    <div ref={rootRef} className="space-y-4 p-5 sm:p-6">
      <h2 id={titleId} ref={titleRef} tabIndex={-1} className="pr-10 text-lg font-semibold text-gray-900 focus:outline-none dark:text-white/90">{title}</h2>
      {children}
    </div>
  );
}

/** One sentence for a failed return call: a 422's own reasons, our text for a known code, and "Steadfast didn't answer" otherwise */
export const returnProblem = (e: CourierError): string => {
  if (e.status === 422) return shortText(problemText(e));
  if (e.code) return courierErrorText(e.code, courierErrorText("COURIER_UNAVAILABLE"));
  return courierErrorText("COURIER_UNAVAILABLE");
};
