import { useRef, useEffect } from "react";
import { twMerge } from "tailwind-merge";
import useIsMobile from "../../../hooks/useIsMobile";

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  className?: string;
  children: React.ReactNode;
  showCloseButton?: boolean; // New prop to control close button visibility
  isFullscreen?: boolean; // Default to false for backwards compatibility
  // Below md the modal renders as a bottom sheet. Opt out for small
  // confirm dialogs that read better centered even on a phone.
  mobileVariant?: "sheet" | "centered";
  // id of the element that names the dialog (its heading), for screen readers
  ariaLabelledBy?: string;
}

// Open modals, oldest first. Shared by every Modal so that stacked modals
// keep the page locked until the last one closes, and Escape closes only the
// top one.
const openStack: symbol[] = [];
let savedBodyOverflow = "";

const lockScroll = (id: symbol) => {
  if (openStack.length === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  openStack.push(id);
};

const unlockScroll = (id: symbol) => {
  const at = openStack.indexOf(id);
  if (at === -1) return;
  openStack.splice(at, 1);
  if (openStack.length === 0) document.body.style.overflow = savedBodyOverflow;
};

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  children,
  className,
  showCloseButton = true, // Default to true for backwards compatibility
  isFullscreen = false,
  mobileVariant = "sheet",
  ariaLabelledBy,
}) => {
  const modalRef = useRef<HTMLDivElement>(null);
  const idRef = useRef<symbol>(Symbol("modal"));
  const isMobile = useIsMobile();
  const asSheet = isMobile && !isFullscreen && mobileVariant === "sheet";

  useEffect(() => {
    if (!isOpen) return;
    const id = idRef.current;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && openStack[openStack.length - 1] === id) {
        onClose();
      }
    };
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("keydown", handleEscape);
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const id = idRef.current;
    lockScroll(id);
    return () => unlockScroll(id);
  }, [isOpen]);

  if (!isOpen) return null;

  // Desktop and centered panels: 800px, or the screen less the outer 1rem
  // padding a side when narrower (callers' max-w-* still narrow it; w-full
  // rather than 100vw so a scrollbar can't push it past the edge), at most
  // 90dvh tall with the content scrolling inside.
  const contentClasses = isFullscreen
    ? "w-full h-full"
    : asSheet
    ? "relative w-full max-h-[90dvh] overflow-y-auto overscroll-contain rounded-t-3xl bg-white pb-[env(safe-area-inset-bottom)] dark:bg-gray-900"
    : "relative my-auto w-full max-w-[800px] max-h-[90dvh] overflow-y-auto overscroll-contain rounded-3xl bg-white dark:bg-gray-900";

  return (
    // z-[100020]: the modal layer, above the sticky header (z-99999) and the
    // report drawers; popovers sit above it (see the z-index scale in
    // index.css). Centered: items-start + the panel's my-auto centers a short
    // panel and lets a tall one start at the top, scrollable from there.
    <div
      className={`fixed inset-0 flex overflow-y-auto overscroll-contain modal z-[100020] ${
        asSheet
          ? "items-end justify-center"
          : isFullscreen
          ? "items-center justify-center"
          : "items-start justify-center p-4"
      }`}
    >
      {!isFullscreen && (
        <div
          className="fixed inset-0 h-full w-full bg-gray-400/30 backdrop-blur-[5px]"
          onClick={onClose}
        ></div>
      )}
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={ariaLabelledBy}
        className={twMerge(contentClasses, className)}
        onClick={(e) => e.stopPropagation()}
      >
        {asSheet && (
          <div className="sticky top-0 z-999 flex justify-center bg-white pt-3 pb-1 dark:bg-gray-900">
            <span className="h-1.5 w-12 rounded-full bg-gray-300 dark:bg-gray-700" />
          </div>
        )}
        {showCloseButton && (
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
              className="absolute right-3 top-3 z-999 flex h-11 w-11 sm:h-9.5 sm:w-9.5 items-center justify-center rounded-full bg-gray-100 text-gray-400 transition-colors hover:bg-gray-200 hover:text-gray-700 dark:bg-gray-800 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-[#0A6B43] sm:right-6 sm:top-6 sm:h-11 sm:w-11"
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M6.04289 16.5413C5.65237 16.9318 5.65237 17.565 6.04289 17.9555C6.43342 18.346 7.06658 18.346 7.45711 17.9555L11.9987 13.4139L16.5408 17.956C16.9313 18.3466 17.5645 18.3466 17.955 17.956C18.3455 17.5655 18.3455 16.9323 17.955 16.5418L13.4129 11.9997L17.955 7.4576C18.3455 7.06707 18.3455 6.43391 17.955 6.04338C17.5645 5.65286 16.9313 5.65286 16.5408 6.04338L11.9987 10.5855L7.45711 6.0439C7.06658 5.65338 6.43342 5.65338 6.04289 6.0439C5.65237 6.43442 5.65237 7.06759 6.04289 7.45811L10.5845 11.9997L6.04289 16.5413Z"
                fill="currentColor"
              />
            </svg>
          </button>
        )}
        <div>{children}</div>
      </div>
    </div>
  );
};
