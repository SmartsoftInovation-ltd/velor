// Pure helpers for the Create Variant form's per-block state. Kept out of the
// component so Reset, Add New Variant and the error-to-section mapping can be
// tested without rendering the whole form.

export type VariantFormData = {
  product?: string;
  variantName: string;
  size?: string;
  color?: string;
  sku?: string;
  barCode?: string;
  weight?: number;
  dimensions?: { width: number; height: number; depth: number };
  seo?: {
    metaTitle: string;
    metaDescription: string;
    metaKeywords: string[];
    focusKeyword: string;
    ogTitle?: string;
    ogDescription?: string;
  };
  unit?: string;
  groupUnit?: string;
  groupUnitQuantity?: number;
  specifications?: string;
  stockVariant?: number;
  purchasePrice?: number;
  retailPrice?: number;
  retailPriceType?: string;
  retailProfitMarginbyAmount?: number;
  retailProfitMarginByPercentage?: number;
  wholesalePrice?: number;
  wholesalePriceType?: string;
  wholesaleProfitMarginAmount?: number;
  wholesaleProfitMarginPercentage?: number;
  alertVariantStock?: number;
  slug?: string;
  image?: File[];
  ogImage?: File | null;
  thumbnail?: File | null;
};

export type VariantFormState = {
  formData: VariantFormData;
  selectedType: string;
  selectedRetailType: string;
  errors: Partial<Record<keyof VariantFormData, string>>;
  imagePreview: string[];
  ogImagePreview: string | null;
  thumbnailPreview: string | null;
  tagInput: string;
  colorInput: string;
};

/** One empty variant block, the same as a fresh page load with no draft. */
export const emptyVariantForm = (): VariantFormState => ({
  formData: {
    product: "",
    variantName: "",
    size: "",
    color: "",
    sku: "",
    barCode: "",
    weight: 0,
    dimensions: { width: 0, height: 0, depth: 0 },
    seo: {
      metaTitle: "",
      metaDescription: "",
      metaKeywords: [],
      focusKeyword: "",
      ogTitle: "",
      ogDescription: "",
    },
    unit: "Piece",
    groupUnit: "",
    groupUnitQuantity: 0,
    specifications: "",
    stockVariant: 0,
    purchasePrice: 0,
    retailPrice: 0,
    retailPriceType: "TK",
    wholesalePrice: 0,
    wholesalePriceType: "TK",
    alertVariantStock: 0,
    retailProfitMarginbyAmount: 0,
    retailProfitMarginByPercentage: 0,
    wholesaleProfitMarginAmount: 0,
    wholesaleProfitMarginPercentage: 0,
    image: [],
    ogImage: null,
    thumbnail: null,
  },
  selectedType: "TK",
  selectedRetailType: "TK",
  errors: {},
  imagePreview: [],
  ogImagePreview: null,
  thumbnailPreview: null,
  tagInput: "",
  colorInput: "",
});

/** After a finished save: back to a single empty block. */
export const resetVariantForms = (): VariantFormState[] => [emptyVariantForm()];

/** Reset: empties the main block and leaves the others untouched. */
export const resetFirstVariant = (forms: VariantFormState[]): VariantFormState[] => [
  emptyVariantForm(),
  ...forms.slice(1),
];

/**
 * The box Add New Variant opens: everything in the main box, copied as it is,
 * barcode, SKU and images included. Errors and the half-typed tag box start clean.
 */
export const buildDuplicateVariant = (form: VariantFormState): VariantFormState => {
  const src = form.formData;
  // Fields listed one by one so nothing extra riding on the saved block (like
  // the submit's isValid flag) is carried into the new one
  return {
    selectedType: form.selectedType,
    selectedRetailType: form.selectedRetailType,
    ogImagePreview: form.ogImagePreview,
    formData: {
      ...src,
      image: [...(src.image || [])],
      dimensions: src.dimensions ? { ...src.dimensions } : { width: 0, height: 0, depth: 0 },
      seo: src.seo
        ? { ...src.seo, metaKeywords: [...(src.seo.metaKeywords || [])] }
        : emptyVariantForm().formData.seo,
    },
    errors: {},
    imagePreview: [...form.imagePreview],
    thumbnailPreview: form.thumbnailPreview,
    tagInput: "",
    colorInput: "",
  };
};

const UNIQUE_FIELDS: { field: "variantName" | "barCode" | "sku"; label: string }[] = [
  { field: "variantName", label: "Name" },
  { field: "barCode", label: "Barcode" },
  { field: "sku", label: "SKU" },
];

/**
 * Copied blocks start with the same name, and no two variants may share a name,
 * barcode or SKU. One errors object per block, set on the later of the two.
 * The main box has no number, so the added ones count from 1.
 */
export const clashErrors = (forms: VariantFormState[]): VariantFormState["errors"][] => {
  const out: VariantFormState["errors"][] = forms.map(() => ({}));
  for (const { field, label } of UNIQUE_FIELDS) {
    const firstAt = new Map<string, number>();
    forms.forEach((form, i) => {
      const value = (form.formData[field] || "").trim().toLowerCase();
      if (!value) return;
      const first = firstAt.get(value);
      if (first === undefined) firstAt.set(value, i);
      else out[i][field] = `${label} is the same as ${first === 0 ? "the main variant" : `variant #${first}`}`;
    });
  }
  return out;
};

/** True when the seller has typed or picked anything in this block. */
export const formHasData = (form: VariantFormState): boolean => {
  const blank = emptyVariantForm();
  const d = form.formData;
  const b = blank.formData;
  if (form.imagePreview.length || form.thumbnailPreview || form.ogImagePreview) return true;
  if (form.selectedType !== blank.selectedType || form.selectedRetailType !== blank.selectedRetailType) return true;
  if (form.tagInput.trim()) return true;
  const scalarKeys: (keyof VariantFormData)[] = [
    "product", "variantName", "size", "color", "sku", "barCode", "weight", "unit",
    "groupUnit", "groupUnitQuantity", "specifications", "stockVariant", "purchasePrice",
    "retailPrice", "wholesalePrice", "alertVariantStock",
    "retailProfitMarginByPercentage", "wholesaleProfitMarginPercentage",
  ];
  for (const key of scalarKeys) {
    let v = d[key];
    // An emptied Quill editor leaves "<p><br></p>" behind: markup alone is not data
    if (key === "specifications" && typeof v === "string") v = v.replace(/<[^>]*>/g, "").trim();
    const empty = v === undefined || v === null || v === "" || v === 0;
    if (!empty && v !== b[key]) return true;
  }
  const dim = d.dimensions;
  if (dim && (dim.width || dim.height || dim.depth)) return true;
  const seo = d.seo;
  if (seo && (seo.metaTitle || seo.metaDescription || seo.focusKeyword || seo.ogTitle || seo.ogDescription || seo.metaKeywords?.length)) return true;
  return false;
};

export type VariantSection = "attributes" | "images" | "seo";

/** Which collapsible section holds each field. Fields not listed sit in an always-open section. */
export const FIELD_SECTION: Partial<Record<keyof VariantFormData, VariantSection>> = {
  weight: "attributes",
  unit: "attributes",
  groupUnit: "attributes",
  groupUnitQuantity: "attributes",
  specifications: "attributes",
  dimensions: "attributes",
  image: "images",
  thumbnail: "images",
  seo: "seo",
  ogImage: "seo",
};

/** The collapsible sections that hold at least one errored field. */
export const sectionsWithErrors = (
  errors: Partial<Record<keyof VariantFormData, string>>,
): Set<VariantSection> => {
  const out = new Set<VariantSection>();
  for (const [field, message] of Object.entries(errors)) {
    if (!message) continue;
    const section = FIELD_SECTION[field as keyof VariantFormData];
    if (section) out.add(section);
  }
  return out;
};
