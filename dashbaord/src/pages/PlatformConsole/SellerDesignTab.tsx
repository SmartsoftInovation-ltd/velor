import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { FiCheck, FiGlobe, FiGrid, FiHome, FiMenu, FiRotateCcw } from "react-icons/fi";
import { errorMessage } from "../../platform/api";
import { settingsApi } from "../../platform/endpoints";
import { usePlatformAuth } from "../../platform/PlatformAuthContext";
import { useSellerPreviewUrl } from "./useSellerPreviewUrl";
import { useStorefrontContent } from "./useStorefrontContent";
import StorefrontPrototype, {
  DEFAULT_DESIGN,
  designFrom,
  STOREFRONT_DEFAULT_COLOR,
  type StoreContent,
  type WebsiteDesign,
} from "./StorefrontPrototype";
import { cardClass, inputClass, primaryButtonClass, secondaryButtonClass } from "./ui";

export type { WebsiteDesign };

const Bar = ({ className = "" }: { className?: string }) => (
  <span className={`block h-1 rounded-full bg-gray-300 dark:bg-gray-600 ${className}`} />
);

// Small drawings of each choice
const BANNERS = [
  {
    value: "split",
    label: "Split",
    hint: "Color beside image",
    picture: (
      <span className="flex h-full overflow-hidden rounded">
        <span className="flex w-3/5 flex-col justify-center gap-1 bg-accent-500 p-1.5">
          <span className="block h-1 w-3/4 rounded-full bg-white/90" />
          <span className="block h-1 w-1/2 rounded-full bg-white/60" />
        </span>
        <span className="flex-1 bg-gray-300 dark:bg-gray-600" />
      </span>
    ),
  },
  {
    value: "full",
    label: "Full image",
    hint: "Text over the image",
    picture: (
      <span className="flex h-full flex-col justify-center gap-1 rounded bg-gray-500 p-1.5">
        <span className="block h-1 w-1/2 rounded-full bg-white/90" />
        <span className="block h-1 w-1/3 rounded-full bg-white/60" />
      </span>
    ),
  },
  {
    value: "boxed",
    label: "Boxed",
    hint: "Rounded, with margins",
    picture: (
      <span className="flex h-full p-1.5">
        <span className="flex flex-1 overflow-hidden rounded-md">
          <span className="w-3/5 bg-accent-500" />
          <span className="flex-1 bg-gray-300 dark:bg-gray-600" />
        </span>
      </span>
    ),
  },
];

const CARDS = [
  {
    value: "standard",
    label: "Standard",
    hint: "All details",
    picture: (
      <span className="flex h-full flex-col gap-1 rounded border border-gray-300 p-1 dark:border-gray-600">
        <span className="flex-1 rounded-sm bg-gray-300 dark:bg-gray-600" />
        <Bar className="w-2/3" />
        <span className="block h-1.5 rounded-sm bg-accent-500" />
      </span>
    ),
  },
  {
    value: "minimal",
    label: "Minimal",
    hint: "Clean, no border",
    picture: (
      <span className="flex h-full flex-col gap-1">
        <span className="flex-1 rounded bg-gray-300 dark:bg-gray-600" />
        <Bar className="w-2/3" />
        <span className="block h-1.5 rounded-sm bg-accent-500" />
      </span>
    ),
  },
  {
    value: "overlay",
    label: "Overlay",
    hint: "Text on the image",
    picture: (
      <span className="flex h-full flex-col justify-end gap-1 rounded bg-gray-500 p-1">
        <span className="block h-1 w-2/3 rounded-full bg-white/90" />
        <span className="block h-1.5 rounded-sm bg-accent-500" />
      </span>
    ),
  },
  {
    value: "buy",
    label: "Buy Now",
    hint: "Add to cart and Buy Now, side by side",
    picture: (
      <span className="flex h-full flex-col gap-1 rounded border border-gray-300 p-1 dark:border-gray-600">
        <span className="flex-1 rounded-sm bg-gray-300 dark:bg-gray-600" />
        <span className="flex gap-0.5">
          <span className="block h-1.5 flex-1 rounded-full bg-gray-800 dark:bg-gray-200" />
          <span className="block h-1.5 flex-1 rounded-full bg-accent-500" />
        </span>
      </span>
    ),
  },
];

const GRIDS = ["3", "4", "5"].map((value) => ({
  value,
  label: `${value} per row`,
  hint: value === "4" ? "Default" : value === "3" ? "Bigger cards" : "More products",
  picture: (
    <span className="flex h-full items-center gap-1">
      {Array.from({ length: Number(value) }).map((_, i) => (
        <span key={i} className="h-3/4 flex-1 rounded-sm bg-gray-300 dark:bg-gray-600" />
      ))}
    </span>
  ),
}));

const Block = ({ className = "" }: { className?: string }) => (
  <span className={`block rounded-sm bg-gray-300 dark:bg-gray-600 ${className}`} />
);

const CATEGORIES = [
  {
    value: "image",
    label: "Image",
    hint: "Photo with the name on it",
    picture: (
      <span className="flex h-full gap-1">
        {[0, 1, 2].map((i) => (
          <span key={i} className="flex flex-1 flex-col justify-end rounded-sm bg-gray-500 p-0.5">
            <span className="block h-0.5 rounded-full bg-white/90" />
          </span>
        ))}
      </span>
    ),
  },
  {
    value: "round",
    label: "Round",
    hint: "Round photo, name below",
    picture: (
      <span className="flex h-full items-center gap-1">
        {[0, 1, 2].map((i) => (
          <span key={i} className="flex flex-1 flex-col items-center gap-1">
            <span className="block aspect-square w-full rounded-full bg-gray-300 dark:bg-gray-600" />
            <Bar className="w-2/3" />
          </span>
        ))}
      </span>
    ),
  },
  {
    value: "card",
    label: "Card",
    hint: "Round photo in a white card, name below",
    picture: (
      <span className="flex h-full items-stretch gap-1">
        {[0, 1].map((i) => (
          <span
            key={i}
            className="flex flex-1 flex-col items-center justify-center gap-0.5 rounded border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800"
          >
            <span className="block size-3 rounded-full bg-gray-300 dark:bg-gray-600" />
            <Bar className="w-1/2" />
          </span>
        ))}
      </span>
    ),
  },
  {
    value: "name",
    label: "Name only",
    hint: "Just the names",
    picture: (
      <span className="flex h-full flex-wrap content-center gap-1">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className="h-2.5 w-[45%] rounded-full border border-gray-300 dark:border-gray-600" />
        ))}
      </span>
    ),
  },
];

const GALLERY = [
  {
    value: "left",
    label: "Left",
    hint: "Photos on the left",
    picture: (
      <span className="flex h-full gap-1">
        <Block className="w-1/2" />
        <span className="flex flex-1 flex-col justify-center gap-1"><Bar /><Bar className="w-2/3" /></span>
      </span>
    ),
  },
  {
    value: "right",
    label: "Right",
    hint: "Photos on the right",
    picture: (
      <span className="flex h-full gap-1">
        <span className="flex flex-1 flex-col justify-center gap-1"><Bar /><Bar className="w-2/3" /></span>
        <Block className="w-1/2" />
      </span>
    ),
  },
];

const THUMBS = [
  {
    value: "side",
    label: "Side",
    hint: "Small photos beside the big one",
    picture: (
      <span className="flex h-full gap-1">
        <span className="flex w-1/5 flex-col gap-0.5"><Block className="flex-1" /><Block className="flex-1" /><Block className="flex-1" /></span>
        <Block className="flex-1" />
      </span>
    ),
  },
  {
    value: "bottom",
    label: "Bottom",
    hint: "Small photos under the big one",
    picture: (
      <span className="flex h-full flex-col gap-1">
        <Block className="flex-1" />
        <span className="flex h-1/4 gap-0.5"><Block className="flex-1" /><Block className="flex-1" /><Block className="flex-1" /></span>
      </span>
    ),
  },
];

const FILTERS = [
  {
    value: "left",
    label: "Left",
    hint: "Filters beside the products",
    picture: (
      <span className="flex h-full gap-1">
        <span className="w-1/4 rounded-sm bg-accent-500" />
        <Block className="flex-1" />
      </span>
    ),
  },
  {
    value: "right",
    label: "Right",
    hint: "Filters on the right",
    picture: (
      <span className="flex h-full gap-1">
        <Block className="flex-1" />
        <span className="w-1/4 rounded-sm bg-accent-500" />
      </span>
    ),
  },
  {
    value: "popup",
    label: "Popup",
    hint: "A Filters button, products use the full width",
    picture: (
      <span className="flex h-full flex-col gap-1">
        <span className="h-1.5 w-1/3 rounded-sm bg-accent-500" />
        <Block className="flex-1" />
      </span>
    ),
  },
];

const FOOTERS = [
  {
    value: "full",
    label: "Full",
    hint: "Newsletter, links and contact",
    picture: (
      <span className="flex h-full flex-col justify-end gap-1">
        <Bar className="w-1/2" />
        <span className="flex gap-1"><Block className="h-4 flex-1" /><Block className="h-4 flex-1" /><Block className="h-4 flex-1" /></span>
      </span>
    ),
  },
  {
    value: "compact",
    label: "Compact",
    hint: "Payment methods and copyright only",
    picture: (
      <span className="flex h-full flex-col justify-end">
        <Block className="h-2" />
      </span>
    ),
  },
];

const BUTTONS = [
  {
    value: "solid",
    label: "Solid",
    hint: "Filled, with a soft shadow",
    picture: <span className="flex h-full items-center"><span className="h-5 w-full rounded bg-accent-500 shadow-md" /></span>,
  },
  {
    value: "flat",
    label: "Flat",
    hint: "Filled, no shadow",
    picture: <span className="flex h-full items-center"><span className="h-5 w-full rounded bg-accent-500" /></span>,
  },
  {
    value: "outline",
    label: "Outline",
    hint: "Border only, fills on hover",
    picture: <span className="flex h-full items-center"><span className="h-5 w-full rounded border-2 border-accent-500" /></span>,
  },
];

const menuPicture = (band: string, pill = "bg-accent-500") => (
  <span className="flex h-full items-center">
    <span className={`flex h-5 w-full items-center gap-1 rounded-sm px-1 ${band}`}>
      <span className={`h-2.5 w-1/3 rounded-full ${pill}`} />
      <span className="h-1 w-1/4 rounded-full bg-gray-400" />
    </span>
  </span>
);

const MENU_COLORS = [
  { value: "sunken", label: "Soft", hint: "Light tint", picture: menuPicture("bg-gray-100 dark:bg-white/5") },
  { value: "surface", label: "White", hint: "Same as the header", picture: menuPicture("border border-gray-200 bg-white dark:border-gray-700") },
  { value: "brand", label: "Color", hint: "The website color", picture: menuPicture("bg-accent-500", "bg-white/40") },
  { value: "inverse", label: "Dark", hint: "Dark band", picture: menuPicture("bg-gray-800") },
];

const MENU_ALIGN = [
  {
    value: "left",
    label: "Left",
    hint: "Menu starts at the left",
    picture: <span className="flex h-full items-center gap-1"><Bar className="w-1/5" /><Bar className="w-1/5" /><Bar className="w-1/5" /></span>,
  },
  {
    value: "center",
    label: "Center",
    hint: "Menu in the middle",
    picture: <span className="flex h-full items-center justify-center gap-1"><Bar className="w-1/5" /><Bar className="w-1/5" /><Bar className="w-1/5" /></span>,
  },
];

const ANNOUNCEMENT_MAX = 120;

const OptionGroup = ({
  title,
  where,
  options,
  value,
  disabled,
  onChange,
}: {
  title: string;
  // Where the choice shows on the website: a tooltip on the title, not more text
  where: string;
  options: { value: string; label: string; hint: string; picture: ReactNode }[];
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) => (
  <fieldset>
    <legend title={where} className="mb-2 text-[13px] font-medium text-gray-800 dark:text-gray-200">{title}</legend>
    <div className={`grid gap-2 ${options.length === 4 ? "grid-cols-4" : options.length === 2 ? "grid-cols-2" : "grid-cols-3"}`}>
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            aria-label={`${title}: ${option.label}`}
            title={option.hint}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={`group relative rounded-lg border p-1 text-center outline-none transition focus-visible:ring-2 focus-visible:ring-accent-500/30 disabled:cursor-not-allowed ${
              selected
                ? "border-accent-500 ring-1 ring-accent-500"
                : "border-gray-200 hover:border-gray-300 dark:border-gray-700 dark:hover:border-gray-600"
            }`}
          >
            <span className="block h-11 rounded-md bg-gray-50 p-1 dark:bg-white/5">{option.picture}</span>
            <span
              className={`block truncate py-1 text-[11px] font-medium ${
                selected ? "text-accent-600 dark:text-accent-400" : "text-gray-600 dark:text-gray-400"
              }`}
            >
              {option.label}
            </span>
            {selected && (
              <span className="absolute -right-1.5 -top-1.5 flex size-4 items-center justify-center rounded-full bg-accent-500 text-white" aria-hidden="true">
                <FiCheck className="size-2.5" />
              </span>
            )}
          </button>
        );
      })}
    </div>
  </fieldset>
);

// The design choices come in four parts; one shows at a time
const PARTS = [
  { key: "header", label: "Header", icon: FiMenu },
  { key: "home", label: "Home", icon: FiHome },
  { key: "products", label: "Products", icon: FiGrid },
  { key: "site", label: "Site", icon: FiGlobe },
] as const;
type Part = (typeof PARTS)[number]["key"];

export const DesignStudio = ({
  saved,
  color,
  content,
  previewUrl,
  canEdit,
  saving,
  onSave,
}: {
  saved: WebsiteDesign;
  color: string;
  content?: StoreContent;
  previewUrl: string;
  canEdit: boolean;
  saving: boolean;
  onSave: (design: WebsiteDesign) => void;
}) => {
  const [design, setDesign] = useState(saved);
  const [part, setPart] = useState<Part>("header");
  const savedKey = JSON.stringify(saved);
  useEffect(() => setDesign(JSON.parse(savedKey)), [savedKey]);

  const change = (field: keyof WebsiteDesign) => (value: string) =>
    setDesign((current) => ({ ...current, [field]: value }));
  const changed = JSON.stringify(design) !== savedKey;
  const isDefault = savedKey === JSON.stringify(DEFAULT_DESIGN);
  const group = (title: string, where: string, options: Parameters<typeof OptionGroup>[0]["options"], field: keyof WebsiteDesign) => (
    <OptionGroup title={title} where={where} options={options} value={design[field]} disabled={!canEdit} onChange={change(field)} />
  );

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[340px_minmax(0,1fr)]">
      <section className={`${cardClass} flex flex-col overflow-hidden xl:sticky xl:top-24 xl:max-h-[calc(100vh-7rem)]`}>
        <div role="tablist" aria-label="Design parts" className="grid grid-cols-4 gap-1 border-b border-gray-100 p-2 dark:border-gray-800">
          {PARTS.map(({ key, label, icon: Icon }) => {
            const active = part === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setPart(key)}
                className={`flex flex-col items-center gap-1 rounded-lg py-2 text-[11px] font-medium transition ${
                  active
                    ? "bg-accent-50 text-accent-700 dark:bg-accent-500/15 dark:text-accent-400"
                    : "text-gray-500 hover:bg-gray-50 hover:text-gray-800 dark:text-gray-400 dark:hover:bg-white/5 dark:hover:text-gray-200"
                }`}
              >
                <Icon className="size-4" aria-hidden="true" />
                {label}
              </button>
            );
          })}
        </div>

        <div role="tabpanel" className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          {part === "header" && (
            <>
              <fieldset>
                <legend className="sr-only">Announcement bar</legend>
                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <span className="text-[13px] font-medium text-gray-800 dark:text-gray-200">Announcement bar</span>
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label="Show the bar"
                    className="peer sr-only"
                    checked={design.announcementEnabled === "on"}
                    disabled={!canEdit}
                    onChange={(e) => change("announcementEnabled")(e.target.checked ? "on" : "off")}
                  />
                  <span
                    aria-hidden="true"
                    className="relative h-5 w-9 shrink-0 rounded-full bg-gray-200 transition peer-checked:bg-accent-500 dark:bg-gray-700 dark:peer-checked:bg-accent-500 peer-focus-visible:ring-2 peer-focus-visible:ring-accent-500/30 after:absolute after:left-0.5 after:top-0.5 after:size-4 after:rounded-full after:bg-white after:shadow-sm after:transition peer-checked:after:translate-x-4"
                  />
                </label>
                {design.announcementEnabled === "on" && (
                  <input
                    aria-label="Announcement text"
                    className={`${inputClass} mt-2`}
                    placeholder="Free delivery on orders over ৳2,000"
                    maxLength={ANNOUNCEMENT_MAX}
                    value={design.announcementText}
                    readOnly={!canEdit}
                    onChange={(e) => change("announcementText")(e.target.value)}
                  />
                )}
              </fieldset>
              {group("Menu color", "The menu row under the header", MENU_COLORS, "menuColor")}
              {group("Menu position", "Large screens", MENU_ALIGN, "menuAlign")}
            </>
          )}
          {part === "home" && (
            <>
              {group("Banner", "Top of the home page", BANNERS, "bannerLayout")}
              {group("Category card", "Shop by category, on the home page", CATEGORIES, "categoryLayout")}
            </>
          )}
          {part === "products" && (
            <>
              {group("Product card", "Home and Shop pages", CARDS, "cardLayout")}
              {group("Product grid", "Large screens. Phones keep 2 per row.", GRIDS, "gridColumns")}
              {group("Shop filters", "Shop page, large screens", FILTERS, "filterLayout")}
              {group("Product gallery", "Product page, large screens", GALLERY, "galleryPosition")}
              {group("Thumbnails", "Product page, when it has several photos", THUMBS, "thumbnailPosition")}
            </>
          )}
          {part === "site" && (
            <>
              {group("Buttons", "Every page, cart and checkout too", BUTTONS, "buttonStyle")}
              {group("Footer", "Bottom of every shopping page", FOOTERS, "footerLayout")}
            </>
          )}
        </div>

        {canEdit && (
          <div className="flex gap-2 border-t border-gray-100 p-4 dark:border-gray-800">
            <button
              type="button"
              disabled={!changed || saving}
              onClick={() => onSave({ ...design, announcementText: design.announcementText.trim() })}
              className={`${primaryButtonClass} h-10 flex-1`}
            >
              Save design
            </button>
            {changed ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => setDesign(saved)}
                className={`${secondaryButtonClass} h-10`}
              >
                Cancel
              </button>
            ) : (
              !isDefault && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => onSave(DEFAULT_DESIGN)}
                  className={`${secondaryButtonClass} h-10`}
                >
                  <FiRotateCcw className="size-3.5" /> Reset
                </button>
              )
            )}
          </div>
        )}
      </section>

      <StorefrontPrototype url={previewUrl} color={color} design={design} content={content} />
    </div>
  );
};

const SellerDesignTab = ({ tenantId }: { tenantId: string }) => {
  const { isSuperadmin } = usePlatformAuth();
  const queryClient = useQueryClient();
  const current = useQuery({
    queryKey: ["platform", "settings", tenantId],
    queryFn: () => settingsApi.get(tenantId),
  });
  const previewUrl = useSellerPreviewUrl(tenantId);
  const content = useStorefrontContent(tenantId);

  const save = useMutation({
    mutationFn: (design: WebsiteDesign) => settingsApi.update(tenantId, "general", design),
    onSuccess: () => {
      toast.success("Website design saved");
      queryClient.invalidateQueries({ queryKey: ["platform", "settings", tenantId] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  if (current.isLoading) {
    return <div className={`${cardClass} h-96 animate-pulse`} aria-busy="true" />;
  }
  if (!current.data)
    return <p className="text-sm text-error-600">Could not load settings</p>;

  const general = current.data.settings.general;
  return (
    <DesignStudio
      saved={designFrom(general)}
      color={String(general?.primaryColor || STOREFRONT_DEFAULT_COLOR)}
      content={content}
      previewUrl={previewUrl}
      canEdit={isSuperadmin}
      saving={save.isPending}
      onSave={(design) => save.mutate(design)}
    />
  );
};

export default SellerDesignTab;
