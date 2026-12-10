import { socialLinksOf } from "@/components/info/social-icons";
import type { Store } from "@/lib/store-api";

/** Follow Us: the store's social pages from Site Information; nothing when none is set */
export function SocialLinks({ store }: { store: Store | null }) {
  const links = socialLinksOf(store);
  if (!links.length) return null;

  return (
    <div className="space-y-3">
      <h3 className="text-caption font-semibold tracking-wide text-text-primary uppercase">Follow Us</h3>
      <ul aria-label="Follow us" className="flex flex-wrap gap-2">
        {links.map(({ id, label, href, Icon }) => {
          return (
            <li key={id}>
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={label}
                title={label}
                className="flex size-10 items-center justify-center rounded-md bg-bg-sunken text-text-secondary transition-colors duration-150 hover:bg-brand-500 hover:text-on-brand"
              >
                <Icon className="size-4" />
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
