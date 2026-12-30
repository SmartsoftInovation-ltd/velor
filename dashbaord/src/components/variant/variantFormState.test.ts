import { describe, expect, it } from "vitest";
import {
  buildDuplicateVariant,
  clashErrors,
  emptyVariantForm,
  formHasData,
  resetVariantForms,
  sectionsWithErrors,
  type VariantFormState,
} from "./variantFormState";

const file = (name: string) => new File(["x"], name, { type: "image/png" });

const filledForm = (): VariantFormState => {
  const base = emptyVariantForm();
  return {
    ...base,
    formData: {
      ...base.formData,
      product: "p1",
      variantName: "Blue Shirt - L",
      color: "Blue",
      size: "L",
      sku: "123456",
      barCode: "8801234123456",
      purchasePrice: 600,
      retailPrice: 900,
      retailPriceType: "Percentage",
      retailProfitMarginByPercentage: 50,
      wholesalePrice: 700,
      wholesalePriceType: "TK",
      stockVariant: 25,
      alertVariantStock: 5,
      unit: "Kg",
      groupUnit: "Box",
      groupUnitQuantity: 12,
      weight: 0.5,
      specifications: "<p>Cotton</p>",
      dimensions: { width: 10, height: 20, depth: 3 },
      seo: {
        metaTitle: "Blue shirt",
        metaDescription: "A blue shirt",
        metaKeywords: ["shirt", "blue"],
        focusKeyword: "shirt",
        ogTitle: "OG",
        ogDescription: "OG desc",
      },
      image: [file("g1.png"), file("g2.png")],
      thumbnail: file("t.png"),
    },
    selectedRetailType: "Percentage",
    selectedType: "TK",
    errors: { barCode: "taken" },
    imagePreview: ["blob:g1", "blob:g2"],
    thumbnailPreview: "blob:t",
    tagInput: "half typed",
  };
};

describe("resetVariantForms", () => {
  it("returns exactly one empty form, the same as a fresh load", () => {
    const forms = resetVariantForms();
    expect(forms).toHaveLength(1);
    expect(forms[0]).toEqual(emptyVariantForm());
    expect(forms[0].imagePreview).toEqual([]);
    expect(forms[0].thumbnailPreview).toBeNull();
    expect(forms[0].errors).toEqual({});
    expect(formHasData(forms[0])).toBe(false);
  });

  it("hands out a fresh object each time", () => {
    const a = resetVariantForms()[0];
    a.formData.seo!.metaKeywords.push("leak");
    expect(resetVariantForms()[0].formData.seo!.metaKeywords).toEqual([]);
  });
});

describe("buildDuplicateVariant", () => {
  it("copies barcode, SKU, thumbnail and gallery too", () => {
    const src = filledForm();
    const dup = buildDuplicateVariant(src);
    expect(dup.formData.barCode).toBe("8801234123456");
    expect(dup.formData.sku).toBe("123456");
    expect(dup.formData.image).toEqual(src.formData.image);
    expect(dup.formData.thumbnail).toBe(src.formData.thumbnail);
    expect(dup.imagePreview).toEqual(["blob:g1", "blob:g2"]);
    expect(dup.thumbnailPreview).toBe("blob:t");
  });

  it("starts without errors or a half-typed tag", () => {
    const dup = buildDuplicateVariant(filledForm());
    expect(dup.errors).toEqual({});
    expect(dup.tagInput).toBe("");
  });

  it("keeps everything else", () => {
    const src = filledForm();
    const dup = buildDuplicateVariant(src);
    const d = dup.formData;
    expect(d.product).toBe("p1");
    expect(d.variantName).toBe("Blue Shirt - L");
    expect(d.color).toBe("Blue");
    expect(d.size).toBe("L");
    expect(d.purchasePrice).toBe(600);
    expect(d.retailPrice).toBe(900);
    expect(d.retailProfitMarginByPercentage).toBe(50);
    expect(d.wholesalePrice).toBe(700);
    expect(d.stockVariant).toBe(25);
    expect(d.alertVariantStock).toBe(5);
    expect(d.unit).toBe("Kg");
    expect(d.groupUnit).toBe("Box");
    expect(d.groupUnitQuantity).toBe(12);
    expect(d.weight).toBe(0.5);
    expect(d.specifications).toBe("<p>Cotton</p>");
    expect(d.dimensions).toEqual({ width: 10, height: 20, depth: 3 });
    expect(d.seo).toEqual(src.formData.seo);
    expect(dup.selectedRetailType).toBe("Percentage");
    expect(dup.selectedType).toBe("TK");
  });

  it("does not share nested objects with the saved variant", () => {
    const src = filledForm();
    const dup = buildDuplicateVariant(src);
    dup.formData.seo!.metaKeywords.push("new");
    dup.formData.dimensions!.width = 99;
    dup.formData.image!.pop();
    dup.imagePreview.pop();
    expect(src.formData.seo!.metaKeywords).toEqual(["shirt", "blue"]);
    expect(src.formData.dimensions!.width).toBe(10);
    expect(src.formData.image).toHaveLength(2);
    expect(src.imagePreview).toHaveLength(2);
  });
});

describe("formHasData", () => {
  it("is false for an empty form and for an emptied editor", () => {
    const f = emptyVariantForm();
    f.formData.specifications = "<p><br></p>";
    expect(formHasData(f)).toBe(false);
  });

  it("is true once anything is typed or picked", () => {
    const f = emptyVariantForm();
    f.formData.variantName = "x";
    expect(formHasData(f)).toBe(true);
    const g = emptyVariantForm();
    g.thumbnailPreview = "blob:t";
    expect(formHasData(g)).toBe(true);
  });
});

describe("sectionsWithErrors", () => {
  it("maps errored fields to the collapsible section that holds them", () => {
    const s = sectionsWithErrors({ image: "Gallery is required", weight: "bad", variantName: "req", seo: "" });
    expect([...s].sort()).toEqual(["attributes", "images"]);
  });
});

describe("clashErrors", () => {
  const block = (variantName: string, barCode: string, sku: string) => {
    const f = emptyVariantForm();
    Object.assign(f.formData, { variantName, barCode, sku });
    return f;
  };

  it("marks the later block for a repeated name, barcode or SKU", () => {
    expect(clashErrors([block("Red L", "1", "11"), block("red l ", "1", "11"), block("Red M", "3", "33")])).toEqual([
      {},
      {
        variantName: "Name is the same as the main variant",
        barCode: "Barcode is the same as the main variant",
        sku: "SKU is the same as the main variant",
      },
      {},
    ]);
  });

  it("numbers the added boxes from 1, the way their titles do", () => {
    expect(clashErrors([block("A", "1", "11"), block("B", "2", "22"), block("C", "2", "33")])[2]).toEqual({
      barCode: "Barcode is the same as variant #1",
    });
  });

  it("does not treat empty fields as repeated", () => {
    expect(clashErrors([block("", "", ""), block("", "", "")])).toEqual([{}, {}]);
  });
});
