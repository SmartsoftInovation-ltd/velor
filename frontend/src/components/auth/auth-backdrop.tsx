import type { ComponentType } from "react";
import { CartIcon, HeartIcon } from "@/components/ui/icons";
import { BagIcon, SparkleIcon, TagIcon, UserIcon } from "@/components/ui/icons-nav";

type Glyph = { Icon: ComponentType<{ className?: string }>; className: string };

// Shopping glyphs scattered around the edges of a phone's screen, clear of the
// form in the middle. Complete class strings, so Tailwind sees every one.
const GLYPHS: Glyph[] = [
  { Icon: BagIcon, className: "top-24 right-6 size-9 rotate-12" },
  { Icon: TagIcon, className: "top-44 left-4 size-7 -rotate-12 [animation-delay:-2s]" },
  { Icon: HeartIcon, className: "top-[38%] right-3 size-6 rotate-6 [animation-delay:-4s]" },
  { Icon: CartIcon, className: "bottom-40 left-5 size-9 -rotate-6 [animation-delay:-1s]" },
  { Icon: SparkleIcon, className: "bottom-24 right-8 size-7 rotate-12 [animation-delay:-3s]" },
  { Icon: UserIcon, className: "bottom-12 left-1/3 size-6 -rotate-3 [animation-delay:-5s]" },
];

/**
 * The form side's ground on every auth screen. Two soft brand glows and a dot
 * grid faded to the corners at every width; below lg, where the illustrated
 * panel is hidden, a wave across the top and a few floating shopping glyphs
 * take its place, so a phone's sign-in does not open on a blank page.
 * Decorative only: hidden from assistive tech and from the pointer.
 */
export function AuthBackdrop() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-1 overflow-hidden">
      <span className="absolute -top-24 -right-24 size-72 rounded-full bg-brand-200/45 blur-3xl" />
      <span className="absolute -bottom-28 -left-24 size-80 rounded-full bg-accent-200/35 blur-3xl" />
      <span className="absolute inset-0 bg-[radial-gradient(var(--color-brand-200)_1px,transparent_1px)] [background-size:20px_20px] [mask-image:radial-gradient(ellipse_at_top_right,black_10%,transparent_55%)] opacity-70" />

      {/* Phone and tablet only, standing in for the hidden illustration */}
      <div className="lg:hidden">
        <svg
          viewBox="0 0 400 140"
          preserveAspectRatio="none"
          className="absolute inset-x-0 top-0 h-36 w-full text-brand-100"
        >
          <path d="M0 0h400v96c-60 30-120 40-200 22S60 92 0 116z" fill="currentColor" />
          <path d="M0 116c60-24 120-14 200 4s140 8 200-24" fill="none" stroke="var(--color-brand-300)" strokeWidth="1.5" strokeDasharray="4 6" opacity="0.7" />
        </svg>

        {GLYPHS.map(({ Icon, className }, index) => (
          <span key={index} className={`auth-float absolute text-brand-300 opacity-60 ${className}`}>
            <Icon className="size-full" />
          </span>
        ))}
      </div>
    </div>
  );
}
