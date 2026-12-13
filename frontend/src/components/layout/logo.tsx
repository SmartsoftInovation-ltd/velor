import Link from "next/link";
import { headers } from "next/headers";
import { AppImage } from "@/components/ui/app-image";
import { cn } from "@/lib/cn";
import { getStore, storeHostFrom } from "@/lib/store-api";

// The default wordmark, shown until the API names the store for this domain
const FALLBACK_NAME = "ShoPzio";

/** `onDark` is the wordmark for the black footer, in the store's brand color */
export async function Logo({ onDark = false }: { onDark?: boolean }) {
  const store = await getStore(storeHostFrom(await headers()));

  return (
    <Link
      href="/"
      className={cn(
        "flex min-w-0 items-center gap-2 rounded-md font-bold tracking-tight transition-opacity duration-200 hover:opacity-90",
        // The header's wordmark steps down on the smallest phones, where it
        // shares the row with the wishlist, theme toggle and menu button
        onDark ? "text-h3 text-brand-500" : "text-body text-text-primary min-[400px]:text-h3",
      )}
    >
      {/* The mark is above the fold in every route, so it loads eagerly. It
          carries no alt of its own — the wordmark beside it is the label. */}
      <AppImage
        src={store?.logo || "/logo.png"}
        alt=""
        width={40}
        height={40}
        loading="eager"
        className={cn("shrink-0 object-contain", onDark ? "size-10" : "size-8 min-[400px]:size-9 sm:size-10")}
      />
      {/* A long store name truncates instead of crowding the header's actions */}
      <span className="min-w-0 truncate">{store?.name || FALLBACK_NAME}</span>
    </Link>
  );
}
