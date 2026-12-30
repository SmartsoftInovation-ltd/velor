import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { scopedStorageKey } from "../../lib/session";
import { clearDraftFiles, loadDraftFiles, saveDraftFiles, type VariantFiles } from "./variantDraftFiles";
import { emptyVariantForm, formHasData, type VariantFormState } from "./variantFormState";

// Keeps the Create Variant form across a reload: text in localStorage (cleared
// on sign-out with the store's other drafts), images in IndexedDB.

const draftKey = () => scopedStorageKey("variant_form_draft");

export type VariantDraft = {
  forms: VariantFormState[];
  /** Names of the picked products, so each shows before the lookup lists it */
  products: Record<string, string>;
};

export const loadVariantDraft = (): VariantDraft | null => {
  try {
    const saved = JSON.parse(localStorage.getItem(draftKey()) || "null");
    if (!Array.isArray(saved?.forms) || saved.forms.length === 0) return null;
    const forms = saved.forms.map((form: Partial<VariantFormState>) => {
      // Over an empty block, so a field added later still gets its default
      const blank = emptyVariantForm();
      return { ...blank, ...form, formData: { ...blank.formData, ...form.formData } };
    });
    return { forms, products: saved.products || {} };
  } catch {
    return null;
  }
};

const saveText = (forms: VariantFormState[], products: Record<string, string>) => {
  const picked = new Set(forms.map((f) => f.formData.product));
  const draft: VariantDraft = {
    forms: forms.map((form) => ({
      ...form,
      errors: {},
      formData: { ...form.formData, image: [], thumbnail: null, ogImage: null },
      imagePreview: [],
      thumbnailPreview: null,
      ogImagePreview: null,
    })),
    products: Object.fromEntries(Object.entries(products).filter(([id]) => picked.has(id))),
  };
  try {
    localStorage.setItem(draftKey(), JSON.stringify(draft));
  } catch {
    // Storage blocked or full: the form still works, it just does not survive a reload
  }
};

const clearText = () => {
  try {
    localStorage.removeItem(draftKey());
  } catch {
    // Storage blocked: nothing stored to clear
  }
};

const filesOf = (forms: VariantFormState[]): VariantFiles[] =>
  forms.map(({ formData }) => ({
    image: formData.image || [],
    thumbnail: formData.thumbnail || null,
    ogImage: formData.ogImage || null,
  }));

const sameFiles = (a: VariantFiles[], b: VariantFiles[]) =>
  a.length === b.length &&
  a.every(
    (x, i) =>
      x.thumbnail === b[i].thumbnail &&
      x.ogImage === b[i].ogImage &&
      x.image.length === b[i].image.length &&
      x.image.every((file, j) => file === b[i].image[j]),
  );

const preview = (file: File | null) => (file ? URL.createObjectURL(file) : null);

export const useVariantDraft = (
  enabled: boolean,
  forms: VariantFormState[],
  setForms: Dispatch<SetStateAction<VariantFormState[]>>,
  products: Record<string, string>,
) => {
  const [filesRestored, setFilesRestored] = useState(false);
  const savedFiles = useRef<VariantFiles[]>([]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    // Images belong to the text saved with them. Sign-out clears the text, so
    // images left without it are dropped, not shown to the next person.
    const draft = loadVariantDraft();
    loadDraftFiles().then((files) => {
      if (cancelled) return;
      if (draft && files && files.length === draft.forms.length) {
        const restored = files.map((f) => ({
          files: f,
          imagePreview: f.image.map((file) => URL.createObjectURL(file)),
          thumbnailPreview: preview(f.thumbnail),
          ogImagePreview: preview(f.ogImage),
        }));
        setForms((prev) =>
          prev.length !== restored.length
            ? prev
            : prev.map((form, i) => {
                const { files: own, ...previews } = restored[i];
                return { ...form, ...previews, formData: { ...form.formData, ...own } };
              }),
        );
      }
      setFilesRestored(true);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, setForms]);

  useEffect(() => {
    if (!enabled) return;
    if (forms.length > 1 || formHasData(forms[0])) {
      saveText(forms, products);
      const files = filesOf(forms);
      // Written only when an image changed, not on every key press
      if (filesRestored && !sameFiles(files, savedFiles.current)) {
        savedFiles.current = files;
        saveDraftFiles(files);
      }
    } else if (filesRestored) {
      // Reset or saved: nothing left to keep
      clearText();
      savedFiles.current = [];
      clearDraftFiles();
    }
  }, [enabled, forms, products, filesRestored]);
};
