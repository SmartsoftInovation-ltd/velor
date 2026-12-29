import { useState, useEffect, useRef, useMemo } from "react";
import { useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useDropzone } from "react-dropzone";
import Input from "../form/input/InputField";
import Label from "../form/Label";
import Button from "../ui/button/Button";
import MobileActionBar from "../common/MobileActionBar";
import SearchableSelect from "../form/SearchableSelect";
import CollapsibleCard from "../form/CollapsibleCard";
import { PRICE_TYPES, SegmentedPicker } from "../form/SegmentedPicker";
import axiosSecure from "../../hooks/useAxiosSecure";
import useRemoteLookup from "../../hooks/useRemoteLookup";
import toast from "react-hot-toast";
import { FaTrashAlt, FaCloudUploadAlt, FaGlobe, FaRulerCombined, FaBarcode, FaSync, FaTimesCircle, FaInfoCircle, FaCubes, FaImages, FaUndoAlt, FaCopy } from "react-icons/fa";
import ReactQuill from "react-quill-new";
import "react-quill-new/dist/quill.snow.css";
import { MdDelete, MdOutlineQrCodeScanner } from "react-icons/md";
import { showApiError } from "../../utils/apiError";
import { scopedStorageKey } from "../../lib/session";
import { Modal } from "../ui/modal";
import {
  buildDuplicateVariant,
  emptyVariantForm,
  formHasData,
  resetVariantForms,
  sectionsWithErrors,
  type VariantFormData,
  type VariantFormState,
  type VariantSection,
} from "./variantFormState";

interface Product {
  _id: string;
  name: string;
}

interface CreateVariantFormProps {
  isUpdate?: boolean;
  initialData?: VariantFormData | null;
}

const quillModules = {
  toolbar: [
    [{ header: [1, 2, 3, 4, false] }],
    ["bold", "italic", "underline"],
    [{ list: "ordered" }, { list: "bullet" }],
    ["link", "clean"],
  ],
};

// --- IndexedDB Helpers for Draft Files ---
const DB_NAME = "VariantDraftDB";
const STORE_NAME = "draft_files";

// The record key is namespaced per store: one IndexedDB database serves the
// whole browser, so an unscoped key would restore one store's draft images
// into the next store signed in on the same machine.
const variantDraftFilesKey = () => scopedStorageKey("variant_draft_files_key");

const openDB = (): Promise<IDBDatabase> => {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
};

const saveDraftFiles = async (
  filesMap: Array<{ image: File[]; thumbnail: File | null; ogImage: File | null }>
) => {
  try {
    const db = await openDB();
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    store.put(filesMap, variantDraftFilesKey());
  } catch (e) {
    console.error("Failed to save files to IndexedDB", e);
  }
};

const getDraftFiles = async (): Promise<
  Array<{ image: File[]; thumbnail: File | null; ogImage: File | null }> | null
> => {
  try {
    const db = await openDB();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const request = store.get(variantDraftFilesKey());
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => resolve(null);
    });
  } catch (e) {
    console.error("Failed to get files from IndexedDB", e);
    return null;
  }
};

const clearDraftFiles = async () => {
  try {
    const db = await openDB();
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    store.delete(variantDraftFilesKey());
  } catch (e) {
    console.error("Failed to clear IndexedDB files", e);
  }
};


const SectionCard = ({ icon, title, children, className = "" }: any) => (
  <div className={`bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-theme-sm overflow-hidden ${className}`}>
    <div className="flex items-center gap-3 px-4 sm:px-6 py-4 border-b border-gray-100 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-800/30">
      <div className="flex items-center justify-center size-8 rounded-xl bg-accent-50 dark:bg-accent-500/10 text-accent-500">{icon}</div>
      <h3 className="text-sm font-bold text-gray-700 dark:text-gray-200 uppercase tracking-wider">{title}</h3>
    </div>
    <div className="p-4 sm:p-6">{children}</div>
  </div>
);

const MultiImageZone = ({ images, onDrop, onRemove, label }: any) => {
  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    multiple: true,
    accept: { "image/*": [] },
    maxFiles: 10,
    maxSize: 5 * 1024 * 1024
  });

  return (
    <div className="space-y-4">
      <div {...getRootProps()} className={`relative  flex flex-col items-center justify-center w-full border-2 border-dashed rounded-2xl py-8 px-6 cursor-pointer transition-all duration-300 ${isDragActive ? "border-accent-500 bg-accent-50" : "border-gray-200 dark:border-gray-700 hover:border-accent-400"}`}>
        <input {...getInputProps()} />
        <div className="text-center">
          <div className="size-14 mx-auto mb-3 bg-accent-50 dark:bg-accent-500/10 rounded-2xl flex items-center justify-center text-accent-500"><FaCloudUploadAlt className="text-2xl" /></div>
          <p className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-widest">{label}</p>
          <p className="text-[10px] text-gray-400 mt-2 uppercase tracking-tight">Up to 10 images. Max 5MB each.</p>
        </div>
      </div>
      
      {images && images.length > 0 && (
        <div className="grid grid-cols-3 xl:grid-cols-5 gap-3 mt-4">
          {images.map((img: string, idx: number) => (
            <div key={idx} className="relative aspect-square rounded-xl overflow-hidden border border-gray-100 dark:border-gray-800 group shadow-sm">
              <img src={img} className="w-full h-full object-cover" />
              <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                <button type="button" onClick={() => onRemove(idx)} className="bg-red-500 text-white p-2 rounded-full shadow-lg transform scale-75 group-hover:scale-100 transition-all duration-300"><FaTrashAlt className="size-3" /></button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

const DropZone = ({ onDrop, multiple = false, preview, onRemove, label, height = "py-8" }: any) => {
  const { getRootProps, getInputProps, isDragActive } = useDropzone({ onDrop, multiple, accept: { "image/*": [] }, maxSize: 5 * 1024 * 1024 });
  return (
    <div {...getRootProps()} className={`relative  flex flex-col items-center justify-center w-full border-2 border-dashed rounded-2xl cursor-pointer transition-all duration-300 ${isDragActive ? "border-accent-500 bg-accent-50" : "border-gray-200 dark:border-gray-700 hover:border-accent-400"} ${preview ? "border-none p-0" : height + " px-6"}`}>
      <input {...getInputProps()} />
      {preview ? (
        <div className="relative w-full aspect-[1.91/1] rounded-xl overflow-hidden shadow-theme-md bg-gray-50 dark:bg-gray-800 border border-gray-100 dark:border-gray-800 group">
          <img src={preview} className="w-full h-full object-contain" />
          <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
            <button onClick={(e) => { e.stopPropagation(); onRemove(); }} className="bg-red-500 text-white p-3 rounded-full shadow-xl transform scale-75 group-hover:scale-100 transition-all duration-300"><FaTrashAlt /></button>
          </div>
        </div>
      ) : (
        <div className="text-center">
          <div className="size-14 mx-auto mb-3 bg-accent-50 dark:bg-accent-500/10 rounded-2xl flex items-center justify-center text-accent-500"><FaCloudUploadAlt className="text-2xl" /></div>
          <p className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-widest">{label}</p>
          <p className="text-[10px] text-gray-400 mt-2 uppercase tracking-tight">PNG, JPG or WebP (Max 5MB)</p>
        </div>
      )}
    </div>
  );
};

const GalleryDropZone = ({ onDrop, galleryCount }: any) => {
  const { getRootProps, getInputProps, isDragActive } = useDropzone({ onDrop, multiple: true, accept: { "image/*": [] }, maxSize: 5 * 1024 * 1024 });
  return (
    <div {...getRootProps()} className={`border-2 border-dashed rounded-2xl py-5 px-4 text-center cursor-pointer transition-all duration-300 ${isDragActive ? "border-accent-500 bg-accent-50" : "border-gray-200 dark:border-gray-700 hover:border-accent-400 bg-gray-50/50 dark:bg-gray-800/30"}`}>
      <input {...getInputProps()} />
      <FaCloudUploadAlt className="mx-auto text-3xl text-gray-300 dark:text-gray-600 mb-2" />
      <p className="text-xs font-bold text-gray-400 dark:text-gray-500 uppercase tracking-widest">Add Gallery Images</p>
      <p className="text-[10px] text-gray-400 mt-1 uppercase tracking-tight">{galleryCount}/10 Uploaded</p>
    </div>
  );
};

const CreateVariantForm = ({
  isUpdate = false,
  initialData = null,
}: CreateVariantFormProps) => {
  const [isLoading, setIsLoading] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Per-row barcode input refs — a USB scanner just types into whatever has
  // focus, so clicking the scanner icon on a row focuses that row's field.
  const barcodeInputRefs = useRef<Map<number, HTMLInputElement>>(new Map());
  const focusBarcodeInput = (formIndex: number) => {
    barcodeInputRefs.current.get(formIndex)?.focus();
  };

  // Edit-mode "Stock Variant" input — deliberately kept OUTSIDE the
  // variantForms array. On update, this is the only thing sent for stock,
  // and it maps straight to initialStock on the backend (never stockVariant).
  // Isolated in its own state so it can't be affected by anything else
  // touching variantForms.
  const [initialStockInput, setInitialStockInput] = useState<number>(() => {
    if (!isUpdate) return 0;
    const actualData = (initialData as any)?.variant || initialData;
    return actualData?.initialStock ?? actualData?.stockVariant ?? 0;
  });

  const [existingGallery, setExistingGallery] = useState<{ url: string; publicId: string }[]>(() => {
    const actualData = (initialData as any)?.variant || initialData;
    const initialImages = actualData?.image
      ? (Array.isArray(actualData.image)
          ? actualData.image.filter((img: any) => img && typeof img === "object" && img.url)
          : [])
      : [];
    return initialImages;
  });

  const [selectedImages, setSelectedImages] = useState<string[]>([]);
  const [isDeletingImages, setIsDeletingImages] = useState(false);
  const [isUploadingImages, setIsUploadingImages] = useState(false);

  const [gallery, setGallery] = useState<File[]>([]);
  const [galleryPreviews, setGalleryPreviews] = useState<string[]>([]);

  const onGalleryDrop = (acceptedFiles: File[]) => {
    if (gallery.length + existingGallery.length + acceptedFiles.length > 10) {
      toast.error("Maximum 10 images allowed per variant");
      return;
    }
    setGallery(p => [...p, ...acceptedFiles]);
    setGalleryPreviews(p => [...p, ...acceptedFiles.map(file => URL.createObjectURL(file))]);
  };

  const removeNewGalleryImage = (i: number) => {
    setGallery(p => p.filter((_, idx) => idx !== i));
    setGalleryPreviews(p => p.filter((_, idx) => idx !== i));
  };

  const toggleImageSelection = (publicId: string) => {
    setSelectedImages(prev => 
      prev.includes(publicId) ? prev.filter(id => id !== publicId) : [...prev, publicId]
    );
  };

  const handleDeleteGalleryImages = async () => {
    const actualData = (initialData as any)?.variant || initialData;
    const slugVal = actualData?.slug || (initialData as any)?.slug;
    if (!slugVal || selectedImages.length === 0) return;
    setIsDeletingImages(true);
    try {
      await axiosSecure.delete(`/deletevariantimage/${slugVal}`, {
        data: { publicId: selectedImages }
      });
      toast.success("Images deleted successfully!");
      setSelectedImages([]);
      // Refetch variant data to sync UI
      const res = await axiosSecure.get(`/variant/${slugVal}`);
      const v = res?.data?.data?.variant || res?.data?.data;
      if (v) {
        setExistingGallery(v.image || []);
      }
    } catch (error) {
      showApiError(error, "Failed to delete images.");
      console.error(error);
    } finally {
      setIsDeletingImages(false);
    }
  };

  const handleAddExtraImages = async () => {
    const actualData = (initialData as any)?.variant || initialData;
    const slugVal = actualData?.slug || (initialData as any)?.slug;
    if (!slugVal || gallery.length === 0) return;
    setIsUploadingImages(true);
    const data = new FormData();
    gallery.forEach(file => data.append("image", file));

    try {
      await axiosSecure.post(`/addvariantimage/${slugVal}`, data, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      toast.success("Images added successfully!");
      setGallery([]);
      setGalleryPreviews([]);
      // Refetch variant data to sync UI
      const res = await axiosSecure.get(`/variant/${slugVal}`);
      const v = res?.data?.data?.variant || res?.data?.data;
      if (v) {
        setExistingGallery(v.image || []);
      }
    } catch (error) {
      showApiError(error, "Failed to add images.");
      console.error(error);
    } finally {
      setIsUploadingImages(false);
    }
  };

  const [isRefreshing, setIsRefreshing] = useState(false);

  const handleManualRefresh = async () => {
    const actualData = (initialData as any)?.variant || initialData;
    const slugVal = actualData?.slug || (initialData as any)?.slug;
    if (!slugVal) return;
    setIsRefreshing(true);
    try {
      const res = await axiosSecure.get(`/variant/${slugVal}`);
      const v = res?.data?.data?.variant || res?.data?.data;
      if (v) {
        rememberProduct(v.product);
        setExistingGallery(v.image || []);
        setInitialStockInput(v.initialStock ?? v.stockVariant ?? 0);

        const productVal = v.product
          ? (typeof v.product === "object" ? (v.product as any)._id : v.product)
          : "";

        setVariantForms(prev => prev.map((f, i) => i === 0 ? {
          ...f,
          formData: {
            ...f.formData,
            product: productVal,
            variantName: v.variantName || "",
            size: v.size || "",
            color: v.color || "",
            sku: v.sku || "",
            barCode: v.barCode || "",
            weight: v.weight || 0,
            dimensions: v.dimensions || { width: 0, height: 0, depth: 0 },
            seo: v.seo || { 
              metaTitle: "", 
              metaDescription: "", 
              metaKeywords: [], 
              focusKeyword: "",
              ogTitle: "",
              ogDescription: ""
            },
            unit: v.unit || "Piece",
            groupUnit: v.groupUnit || "",
            groupUnitQuantity: v.groupUnitQuantity || 0,
            specifications: v.specifications || "",
            purchasePrice: v.purchasePrice || 0,
            stockVariant: v.initialStock || 0,
            retailPrice: v.retailPrice || 0,
            retailPriceType: "TK",
            retailProfitMarginbyAmount: v.retailProfitMarginbyAmount || 0,
            retailProfitMarginByPercentage: v.retailProfitMarginByPercentage || 0,
            wholesalePrice: v.wholesalePrice || 0,
            wholesalePriceType: "TK",
            wholesaleProfitMarginAmount: v.wholesaleProfitMarginAmount || 0,
            wholesaleProfitMarginPercentage: v.wholesaleProfitMarginPercentage || 0,
            alertVariantStock: v.alertVariantStock || 0,
          }
        } : f));
        
        toast.success("Variant data refreshed successfully!");
      }
    } catch (error) {
      showApiError(error, "Failed to refresh variant data.");
      console.error(error);
    } finally {
      setIsRefreshing(false);
    }
  };

  const [variantForms, setVariantForms] = useState<VariantFormState[]
  >(() => {
    // Attempt to load draft from localStorage for new variants
    if (!isUpdate) {
      try {
        const savedDraft = localStorage.getItem(scopedStorageKey("variant_form_draft"));
        if (savedDraft) {
          const parsedDraft = JSON.parse(savedDraft);
          if (Array.isArray(parsedDraft) && parsedDraft.length > 0) {
            // Clean up files and blob previews from the loaded draft
            return parsedDraft.map((form: any) => ({
              ...form,
              formData: {
                ...form.formData,
                image: [],
                ogImage: null,
                thumbnail: null,
              },
              imagePreview: [],
              ogImagePreview: null,
              thumbnailPreview: null,
              errors: {}, // Reset validation errors on reload
            }));
          }
        }
      } catch (e) {
        console.error("Failed to load draft from localStorage", e);
      }
    }

    const actualData = (initialData as any)?.variant || initialData;

    const productVal = actualData?.product 
      ? (typeof actualData.product === "object" ? (actualData.product as any)._id : actualData.product)
      : "";

    const initialImages = actualData?.image
      ? (Array.isArray(actualData.image)
          ? actualData.image.map((img: any) => typeof img === "string" ? img : img.url)
          : [])
      : [];

    const initialThumbnail = actualData?.thumbnail
      ? (typeof actualData.thumbnail === "string" ? actualData.thumbnail : (actualData.thumbnail as any).url)
      : null;

    const initialOgImage = actualData?.ogImage 
      ? (typeof actualData.ogImage === "string" ? actualData.ogImage : (actualData.ogImage as any).url)
      : null;

    return [
      {
        formData: {
          product: productVal,
          variantName: actualData?.variantName || "",
          size: actualData?.size || "",
          color: actualData?.color || "",
          sku: actualData?.sku || "",
          barCode: actualData?.barCode || "",
          weight: actualData?.weight || 0,
          dimensions: actualData?.dimensions || { width: 0, height: 0, depth: 0 },
          seo: actualData?.seo || { 
            metaTitle: "", 
            metaDescription: "", 
            metaKeywords: [], 
            focusKeyword: "",
            ogTitle: "",
            ogDescription: ""
          },
          unit: actualData?.unit || "Piece",
          groupUnit: actualData?.groupUnit || "",
          groupUnitQuantity: actualData?.groupUnitQuantity || 0,
          specifications: actualData?.specifications || "",
          purchasePrice: actualData?.purchasePrice || 0,
          stockVariant: actualData?.initialStock || 0,
          retailPrice: actualData?.retailPrice || 0,
          retailPriceType: "TK",
          retailProfitMarginbyAmount:
            actualData?.retailProfitMarginbyAmount || 0,
          retailProfitMarginByPercentage:
            actualData?.retailProfitMarginByPercentage || 0,
          wholesalePrice: actualData?.wholesalePrice || 0,
          wholesalePriceType: "TK",
          wholesaleProfitMarginAmount:
            actualData?.wholesaleProfitMarginAmount || 0,
          wholesaleProfitMarginPercentage:
            actualData?.wholesaleProfitMarginPercentage || 0,
          alertVariantStock: actualData?.alertVariantStock || 0,
          image: [],
          ogImage: null,
          thumbnail: null,
        },
        selectedType: "TK",
        selectedRetailType: "TK",
        errors: {},
        imagePreview: initialImages,
        ogImagePreview: initialOgImage,
        thumbnailPreview: initialThumbnail,
        tagInput: "",
        colorInput: "",
      },
    ];
  });

  // --- Draft Persistence Logic ---
  const isRestored = useRef(false);

  // Restore draft files and recreate preview URLs on mount
  useEffect(() => {
    if (!isUpdate) {
      const restoreFiles = async () => {
        try {
          const savedFiles = await getDraftFiles();
          if (savedFiles && savedFiles.length > 0) {
            setVariantForms((prev) => {
              // Only restore if the number of forms matches the saved draft forms length
              if (prev.length !== savedFiles.length) return prev;

              return prev.map((form, idx) => {
                const fileData = savedFiles[idx];
                if (!fileData) return form;

                // Recreate URL previews
                const imagePreviews = (fileData.image || []).map((file) =>
                  URL.createObjectURL(file)
                );
                const thumbnailPreview = fileData.thumbnail
                  ? URL.createObjectURL(fileData.thumbnail)
                  : null;
                const ogImagePreview = fileData.ogImage
                  ? URL.createObjectURL(fileData.ogImage)
                  : null;

                return {
                  ...form,
                  formData: {
                    ...form.formData,
                    image: fileData.image || [],
                    thumbnail: fileData.thumbnail || null,
                    ogImage: fileData.ogImage || null,
                  },
                  imagePreview: imagePreviews,
                  thumbnailPreview: thumbnailPreview,
                  ogImagePreview: ogImagePreview,
                };
              });
            });
          }
        } catch (e) {
          console.error("Failed to restore files from IndexedDB", e);
        } finally {
          isRestored.current = true;
        }
      };
      restoreFiles();
    } else {
      isRestored.current = true;
    }
  }, [isUpdate]);

  // Save draft to localStorage and IndexedDB whenever forms change (after restoring is complete)
  useEffect(() => {
    if (!isUpdate && isRestored.current) {
      // Save text fields to localStorage
      const draftToSave = variantForms.map((form) => ({
        ...form,
        formData: {
          ...form.formData,
          image: [], // Don't save files in localStorage
          ogImage: null,
          thumbnail: null, // Don't save files
        },
        imagePreview: [],
        ogImagePreview: null,
        thumbnailPreview: null, // Don't save preview blob URLs
      }));
      localStorage.setItem(scopedStorageKey("variant_form_draft"), JSON.stringify(draftToSave));

      // Save binary file objects to IndexedDB
      const filesToSave = variantForms.map((form) => ({
        image: form.formData.image || [],
        thumbnail: form.formData.thumbnail || null,
        ogImage: form.formData.ogImage || null,
      }));
      saveDraftFiles(filesToSave);
    }
  }, [variantForms, isUpdate]);

  // Manage and clean up Object URLs to prevent memory leaks
  const prevUrlsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    // Collect all active preview URLs from the state
    const currentUrls = new Set<string>();

    variantForms.forEach((form) => {
      if (form.imagePreview) {
        form.imagePreview.forEach((url) => {
          if (url && url.startsWith("blob:")) {
            currentUrls.add(url);
          }
        });
      }
      if (form.thumbnailPreview && form.thumbnailPreview.startsWith("blob:")) {
        currentUrls.add(form.thumbnailPreview);
      }
      if (form.ogImagePreview && form.ogImagePreview.startsWith("blob:")) {
        currentUrls.add(form.ogImagePreview);
      }
    });

    // Also include galleryPreviews if they exist
    if (galleryPreviews) {
      galleryPreviews.forEach((url) => {
        if (url && url.startsWith("blob:")) {
          currentUrls.add(url);
        }
      });
    }

    // Revoke any URLs that were previously active but are no longer in use
    prevUrlsRef.current.forEach((url) => {
      if (!currentUrls.has(url)) {
        try {
          URL.revokeObjectURL(url);
        } catch (e) {
          console.error("Failed to revoke object URL", e);
        }
      }
    });

    // Keep track of the current URLs for the next update
    prevUrlsRef.current = currentUrls;

    // Cleanup function: revoke all URLs when the component unmounts
    return () => {
      prevUrlsRef.current.forEach((url) => {
        try {
          URL.revokeObjectURL(url);
        } catch (e) {
          console.error("Failed to revoke object URL during cleanup", e);
        }
      });
    };
  }, [variantForms, galleryPreviews]);

  // Centralized Autocalculation Effect
  useEffect(() => {
    setVariantForms((prev) => {
      const updatedForms = prev.map((form) => {
        const purchase = parseFloat(form.formData.purchasePrice?.toString() || "0");
        if (isNaN(purchase) || purchase <= 0) return form;

        let updates: Partial<VariantFormData> = {};

        // Retail Calculation
        if (form.selectedRetailType === "Percentage" && form.formData.retailProfitMarginByPercentage) {
          const val = parseFloat(form.formData.retailProfitMarginByPercentage.toString());
          const calculated = Math.round(purchase + (purchase * val) / 100);
          if (form.formData.retailPrice !== calculated) {
            updates.retailPrice = calculated;
          }
        }

        // Wholesale Calculation
        if (form.selectedType === "Percentage" && form.formData.wholesaleProfitMarginPercentage) {
          const val = parseFloat(form.formData.wholesaleProfitMarginPercentage.toString());
          const calculated = Math.round(purchase + (purchase * val) / 100);
          if (form.formData.wholesalePrice !== calculated) {
            updates.wholesalePrice = calculated;
          }
        }

        if (Object.keys(updates).length > 0) {
          return {
            ...form,
            formData: { ...form.formData, ...updates },
          };
        }
        return form;
      });

      // Avoid infinite loop by checking if state actually changed
      const isChanged = JSON.stringify(prev) !== JSON.stringify(updatedForms);
      return isChanged ? updatedForms : prev;
    });
  }, [variantForms]);

  // The product list answers one page (BUG-P2-010), so the dropdown asks the
  // server again as the seller types instead of filtering the first page
  const productLookup = useRemoteLookup<Product>(
    "multipleVariantProducts",
    "/product/multiplevarinatproduct",
    (body) => body?.data?.products as Product[] | undefined,
  );
  // Labels of the products already picked on any of the forms, so each stays
  // shown when a search moves past it
  const [knownProducts, setKnownProducts] = useState<Record<string, string>>(() => {
    const data = initialData as { variant?: { product?: unknown }; product?: unknown } | null;
    const p = (data?.variant ?? data)?.product as Partial<Product> | undefined;
    return p && typeof p === "object" && p._id && p.name ? { [p._id]: p.name } : {};
  });
  const rememberProduct = (product: unknown) => {
    const p = product as { _id?: string; name?: string } | null;
    if (p && typeof p === "object" && p._id && p.name) {
      setKnownProducts((prev) => (prev[p._id!] === p.name ? prev : { ...prev, [p._id!]: p.name! }));
    }
  };
  const productOptions = useMemo(() => {
    const list = productLookup.items.map((p) => ({ value: p._id, label: p.name }));
    const listed = new Set(list.map((o) => o.value));
    // Only the products a form currently holds; the dropdown no longer filters
    // its options itself, so anything else pinned here would show on every search
    const inUse = new Set(variantForms.map((f) => f.formData.product).filter(Boolean));
    const picked = Object.entries(knownProducts)
      .filter(([id]) => inUse.has(id) && !listed.has(id))
      .map(([value, label]) => ({ value, label }));
    return [...picked, ...list];
  }, [productLookup.items, knownProducts, variantForms]);

  const handleInputChange = (
    formIndex: number,
    field: keyof VariantFormData,
    value: string | number | string[] | File | null
  ) => {
    setVariantForms((prev) =>
      prev.map((form, index) =>
        index === formIndex
          ? {
              ...form,
              formData: { ...form.formData, [field]: value },
              errors: { ...form.errors, [field]: "" },
            }
          : form
      )
    );
  };

  const handleCustomInputChange = (
    formIndex: number,
    name: string,
    value: string
  ) => {
    const numericValue = parseFloat(value) || 0;
    setVariantForms((prev) =>
      prev.map((form, index) =>
        index === formIndex
          ? {
              ...form,
              formData: { ...form.formData, [name]: numericValue },
              errors: { ...form.errors, [name]: "" },
            }
          : form
      )
    );
  };

  const handleTypeChange = (formIndex: number, value: string) => {
    setVariantForms((prev) =>
      prev.map((form, index) =>
        index === formIndex
          ? {
              ...form,
              selectedType: value,
              formData: {
                ...form.formData,
                wholesalePriceType: value,
                wholesaleProfitMarginAmount: 0,
                wholesaleProfitMarginPercentage: 0,
              },
            }
          : form
      )
    );
  };

  const handleRetailTypeChange = (formIndex: number, value: string) => {
    setVariantForms((prev) =>
      prev.map((form, index) =>
        index === formIndex
          ? {
              ...form,
              selectedRetailType: value,
              formData: {
                ...form.formData,
                retailPriceType: value,
                retailProfitMarginbyAmount: 0,
                retailProfitMarginbyPercentance: 0,
              },
            }
          : form
      )
    );
  };

  const validateForm = (formData: VariantFormData, _formIndex: number) => {
    const newErrors: Partial<Record<keyof VariantFormData, string>> = {};

    if (!formData.product) newErrors.product = "Product is required";
    if (!formData.variantName)
      newErrors.variantName = "Variant Name is required";
    if (!formData.color || formData.color.trim().length === 0)
      newErrors.color = "Color is required";
    if (!formData.purchasePrice || formData.purchasePrice <= 0)
      newErrors.purchasePrice =
        "Purchase Price is required and must be greater than 0";
    if (!formData.retailPrice || formData.retailPrice <= 0)
      newErrors.retailPrice =
        "Retail Price is required and must be greater than 0";
    
    return { errors: newErrors, isValid: Object.keys(newErrors).length === 0 };
  };

  const addNewRow = () => {
    setVariantForms((prev) => [...prev, emptyVariantForm()]);
  };

  // Bumped on every failed submit: sections holding an error open on it, and
  // the page scrolls to the first error once they have
  const [submitAttempt, setSubmitAttempt] = useState(0);
  // Part of each block's key: bumping it remounts the blocks, so Reset and
  // Save & Duplicate also fold the sections back to their defaults
  const [blockKey, setBlockKey] = useState(0);
  const [submitMode, setSubmitMode] = useState<"create" | "duplicate">("create");
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const formRootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!submitAttempt) return;
    // Wait a frame so a section that just unfolded is laid out before scrolling
    const t = window.setTimeout(() => {
      const first = formRootRef.current?.querySelector<HTMLElement>("[data-variant-error]");
      first?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    }, 60);
    return () => window.clearTimeout(t);
  }, [submitAttempt]);

  const performReset = () => {
    setShowResetConfirm(false);
    setVariantForms(resetVariantForms());
    setBlockKey((k) => k + 1);
    setSubmitAttempt(0);
    localStorage.removeItem(scopedStorageKey("variant_form_draft"));
    clearDraftFiles();
  };

  const requestReset = () => {
    if (variantForms.length > 1 || variantForms.some(formHasData)) {
      setShowResetConfirm(true);
    } else {
      performReset();
    }
  };

  const removeRow = (formIndex: number) => {
    if (variantForms.length > 1) {
      setVariantForms((prev) => prev.filter((_, index) => index !== formIndex));
    }
  };

  // "duplicate" runs the very same submit; only what happens after a
  // successful save differs
  const handleSubmit = async (mode: "create" | "duplicate" = "create") => {
    setSubmitMode(mode);
    setIsLoading(true);

    try {
      // Validate all forms
      const validatedForms = variantForms.map((form, index) => {
        const validation = validateForm(form.formData, index);
        return {
          ...form,
          errors: validation.errors,
          isValid: validation.isValid,
        };
      });

      setVariantForms(validatedForms);

      const allValid = validatedForms.every((form) => form.isValid);
      if (!allValid) {
        // Opens any folded section holding an error, then scrolls to the first one
        setSubmitAttempt((n) => n + 1);
        toast.error("Please fix all validation errors");
        setIsLoading(false);
        return;
      }

      // ✅ Build FormData according to API expectations
      const formData = new FormData();

      if (isUpdate) {
        // Flat payload for single update
        const fData = validatedForms[0].formData;

        formData.append("product", fData.product || "");
        formData.append("variantName", fData.variantName || "");
        formData.append("size", fData.size || "");
        formData.append("color", fData.color || "");
        formData.append("sku", fData.sku || "");
        formData.append("barCode", fData.barCode || "");
        formData.append("weight", (fData.weight || 0).toString());
        formData.append("purchasePrice", (fData.purchasePrice || 0).toString());
        formData.append("retailPrice", (fData.retailPrice || 0).toString());
        formData.append("wholesalePrice", (fData.wholesalePrice || 0).toString());
        // Sent as "stockVariant" (the field name the backend expects), but
        // sourced from the isolated initialStockInput state — the backend's
        // updateVariant controller redirects this into initialStock only,
        // never touching the live stockVariant counter.
        formData.append("stockVariant", initialStockInput.toString());
        formData.append("alertVariantStock", (fData.alertVariantStock || 0).toString());
        formData.append("alertQuantity", (fData.alertVariantStock || 0).toString());

        // Dimensions
        if (fData.dimensions) {
          formData.append("dimensions[width]", (fData.dimensions.width || 0).toString());
          formData.append("dimensions[height]", (fData.dimensions.height || 0).toString());
          formData.append("dimensions[depth]", (fData.dimensions.depth || 0).toString());
        }

        // SEO
        if (fData.seo) {
          formData.append("seo[metaTitle]", fData.seo.metaTitle || "");
          formData.append("seo[metaDescription]", fData.seo.metaDescription || "");
          formData.append("seo[focusKeyword]", fData.seo.focusKeyword || "");
          formData.append("seo[ogTitle]", fData.seo.ogTitle || "");
          formData.append("seo[ogDescription]", fData.seo.ogDescription || "");
          if (fData.seo.metaKeywords && fData.seo.metaKeywords.length > 0) {
            fData.seo.metaKeywords.forEach((val, idx) => formData.append(`seo[metaKeywords][${idx}]`, val));
          }
        }

        if (fData.unit) formData.append("unit", fData.unit);
        if (fData.groupUnit) formData.append("groupUnit", fData.groupUnit);
        if (fData.groupUnitQuantity) formData.append("groupUnitQuantity", fData.groupUnitQuantity.toString());
        // Always sent on edit, so clearing the editor clears the saved specifications
        formData.append("specifications", fData.specifications || "");

        // Images
        if (fData.image && fData.image.length > 0) {
          fData.image.forEach((file: File) => {
            formData.append("image", file);
          });
        }
        if (fData.ogImage) {
          formData.append("ogImage", fData.ogImage);
        }
        if (fData.thumbnail) {
          formData.append("thumbnail", fData.thumbnail);
        }

        // Profit Margins
        if (validatedForms[0].selectedRetailType === "Percentage") {
          formData.append("retailProfitMarginByPercentage", (fData.retailProfitMarginByPercentage || 0).toString());
        }
        if (validatedForms[0].selectedType === "Percentage") {
          formData.append("wholesaleProfitMarginPercentage", (fData.wholesaleProfitMarginPercentage || 0).toString());
        }
      } else {
        // Nested array for bulk creation
        validatedForms.forEach((form, index) => {
          const fData = form.formData;
          formData.append(`variants[${index}][product]`, fData.product || "");
          formData.append(`variants[${index}][variantName]`, fData.variantName || "");
          formData.append(`variants[${index}][size]`, fData.size || "");
          formData.append(`variants[${index}][color]`, fData.color || "");
          formData.append(`variants[${index}][sku]`, fData.sku || "");
          formData.append(`variants[${index}][barCode]`, fData.barCode || "");
          formData.append(`variants[${index}][weight]`, (fData.weight || 0).toString());
          formData.append(`variants[${index}][purchasePrice]`, (fData.purchasePrice || 0).toString());
          formData.append(`variants[${index}][retailPrice]`, (fData.retailPrice || 0).toString());
          formData.append(`variants[${index}][wholesalePrice]`, (fData.wholesalePrice || 0).toString());
          formData.append(`variants[${index}][stockVariant]`, (fData.stockVariant || 0).toString());
          formData.append(`variants[${index}][alertQuantity]`, (fData.alertVariantStock || 0).toString());

          if (fData.dimensions) {
            formData.append(`variants[${index}][dimensions][width]`, (fData.dimensions.width || 0).toString());
            formData.append(`variants[${index}][dimensions][height]`, (fData.dimensions.height || 0).toString());
            formData.append(`variants[${index}][dimensions][depth]`, (fData.dimensions.depth || 0).toString());
          }

          if (fData.seo) {
            formData.append(`variants[${index}][seo][metaTitle]`, fData.seo.metaTitle || "");
            formData.append(`variants[${index}][seo][metaDescription]`, fData.seo.metaDescription || "");
            formData.append(`variants[${index}][seo][focusKeyword]`, fData.seo.focusKeyword || "");
            formData.append(`variants[${index}][seo][ogTitle]`, fData.seo.ogTitle || "");
            formData.append(`variants[${index}][seo][ogDescription]`, fData.seo.ogDescription || "");
            if (fData.seo.metaKeywords && fData.seo.metaKeywords.length > 0) {
              fData.seo.metaKeywords.forEach((val, idx) => formData.append(`variants[${index}][seo][metaKeywords][${idx}]`, val));
            }
          }

          if (fData.unit) formData.append(`variants[${index}][unit]`, fData.unit);
          if (fData.groupUnit) formData.append(`variants[${index}][groupUnit]`, fData.groupUnit);
          if (fData.groupUnitQuantity) formData.append(`variants[${index}][groupUnitQuantity]`, fData.groupUnitQuantity.toString());
          if (fData.specifications) formData.append(`variants[${index}][specifications]`, fData.specifications);

          if (fData.image && fData.image.length > 0) {
            fData.image.forEach((file: File) => {
              formData.append(`variants[${index}][image]`, file);
            });
          }
          if (fData.ogImage) {
            formData.append(`variants[${index}][ogImage]`, fData.ogImage);
          }
          if (fData.thumbnail) {
            formData.append(`variants[${index}][thumbnail]`, fData.thumbnail);
          }

          if (form.selectedRetailType === "Percentage") {
            formData.append(`variants[${index}][retailProfitMarginByPercentage]`, (fData.retailProfitMarginByPercentage || 0).toString());
          }
          if (form.selectedType === "Percentage") {
            formData.append(`variants[${index}][wholesaleProfitMarginPercentage]`, (fData.wholesaleProfitMarginPercentage || 0).toString());
          }
        });
      }

      // Debug: Log FormData contents
      console.log("FormData contents:");
      for (let [key, value] of formData.entries()) {
        console.log(key, value);
      }

      // ✅ Send API request
      const actualData = (initialData as any)?.variant || initialData;
      const slugVal = actualData?.slug || (initialData as any)?.slug;

      if (isUpdate && slugVal) {
        await axiosSecure.put(`/variant/${slugVal}`, formData, {
          headers: { "Content-Type": "multipart/form-data" },
        });
        toast.success("Variant updated successfully!");
        await queryClient.invalidateQueries({ queryKey: ["variants"] });
        navigate("/variant-list");
      } else {
        await axiosSecure.post(`/variant`, formData, {
          headers: { "Content-Type": "multipart/form-data" },
        });
        await queryClient.invalidateQueries({ queryKey: ["variants"] });
        localStorage.removeItem(scopedStorageKey("variant_form_draft"));
        clearDraftFiles();

        if (mode === "duplicate") {
          // One new block copied from the last variant saved, minus what must
          // be unique (barcode, SKU, images); the seller scans the next code
          const last = validatedForms[validatedForms.length - 1];
          setVariantForms([buildDuplicateVariant(last)]);
          setBlockKey((k) => k + 1);
          setSubmitAttempt(0);
          toast.success("Variant saved and duplicated. Scan the next barcode.");
          window.setTimeout(() => focusBarcodeInput(0), 60);
        } else {
          toast.success("Variants created successfully!");
          setVariantForms(resetVariantForms());
          setBlockKey((k) => k + 1);
          setSubmitAttempt(0);
        }
      }
    } catch (error) {
      console.error("Submit error:", error);
      showApiError(error);
    } finally {
      setIsLoading(false);
    }
  };

  // One full-width column per variant: identity and pricing always open, the
  // rest folded into sections that open on demand (or on a validation error)
  const errorText = (msg?: string) =>
    msg ? <p data-variant-error className="text-error-500 text-sm mt-1">{msg}</p> : null;

  const renderVariantForm = (formData: any, formIndex: number) => {
    const errSections = sectionsWithErrors(formData.errors || {});
    const signalFor = (section: VariantSection) => (errSections.has(section) ? submitAttempt : 0);
    const blockTitle = isUpdate
      ? "Update Variant"
      : formIndex === 0
        ? "Create New Variant"
        : `Variant #${formIndex + 1}`;
    const hasImages = Boolean(formData.thumbnailPreview || existingGallery.length > 0);

    return (
    <div
      key={`${blockKey}-${formIndex}`}
      className="rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]"
    >
      <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6 sm:py-4 border-b border-gray-100 dark:border-gray-800">
        <h2 className="min-w-0 truncate text-base font-semibold text-gray-800 dark:text-white/90">{blockTitle}</h2>
        {!isUpdate && variantForms.length > 1 && (
          <Button
            onClick={() => removeRow(formIndex)}
            aria-label={`Remove variant ${formIndex + 1}`}
            className="size-10 shrink-0 p-0 !rounded border-none transition-all active:scale-90 !bg-error-50 !text-error-600 hover:!bg-error-100 dark:!bg-error-500/15 dark:!text-error-400 dark:hover:!bg-error-500/25"
          >
            <MdDelete className="size-5" />
          </Button>
        )}
      </div>

      <div className="space-y-6 p-4 sm:p-6">
          <SectionCard icon={<FaInfoCircle />} title="Core Identity">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto_minmax(0,1fr)] gap-5 items-start">
              <div className="flex flex-col min-w-0">
                <Label>
                  Select Product <span className="text-error-500">*</span>
                </Label>
                <SearchableSelect
                  options={productOptions}
                  placeholder="Select Product"
                  value={formData.formData.product}
                  onSearchChange={productLookup.onSearchChange}
                  onChange={(value: string) => {
                    const option = productOptions.find((o) => o.value === value);
                    if (option) rememberProduct({ _id: option.value, name: option.label });
                    handleInputChange(formIndex, "product", value);
                  }}
                />
                {errorText(formData.errors.product)}
              </div>

              {/* Barcode and its generator share one row below lg; at lg the
                  wrapper dissolves and each takes its own grid column */}
              <div className="flex items-start gap-3 min-w-0 lg:contents">
                <div className="min-w-0 flex-1">
                  <Label>Barcode <span className="text-error-500">*</span></Label>
                  <div className="relative">
                    <Input
                      ref={(el) => {
                        if (el) barcodeInputRefs.current.set(formIndex, el);
                        else barcodeInputRefs.current.delete(formIndex);
                      }}
                      type="text"
                      inputMode="numeric"
                      value={formData.formData.barCode || ""}
                      placeholder="Scan or type…"
                      autoComplete="off"
                      className="pl-9"
                      onChange={(e) => {
                        // Barcodes are digits only: anything else typed or pasted is dropped
                        const digits = e.target.value.replace(/\D/g, "");
                        handleInputChange(formIndex, "barCode", digits);
                        if (digits.length >= 6) handleInputChange(formIndex, "sku", digits.slice(-6));
                      }}
                      onKeyDown={(e) => {
                        // Scanners terminate input with Enter — confirm the scan
                        // is complete instead of leaving focus mid-entry.
                        if (e.key === "Enter") {
                          e.preventDefault();
                          (e.target as HTMLInputElement).blur();
                        }
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => focusBarcodeInput(formIndex)}
                      title="Click to scan"
                      aria-label="Focus barcode input"
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-accent-500 transition-colors"
                    >
                      <MdOutlineQrCodeScanner size={16} />
                    </button>
                  </div>
                  {errorText(formData.errors.barCode)}
                </div>
                <div className="shrink-0">
                  {/* Spacer keeps the button level with the inputs beside it */}
                  <span aria-hidden="true" className="mb-1.5 block text-sm select-none invisible">Auto</span>
                  <button
                    type="button"
                    onClick={() => {
                      const code = Date.now().toString().substring(0, 13);
                      handleInputChange(formIndex, "barCode", code);
                      handleInputChange(formIndex, "sku", code.slice(-6));
                    }}
                    title="Generate a barcode"
                    aria-label="Generate barcode"
                    className="shine h-11 rounded-xl bg-orange-500 hover:bg-orange-600 transition-colors px-3.5 flex items-center justify-center gap-2 shadow-sm group text-white text-sm font-semibold whitespace-nowrap"
                  >
                    <FaBarcode className="text-lg group-hover:scale-110 transition-transform" />
                    <span className="hidden sm:inline lg:hidden xl:inline">Auto Barcode</span>
                  </button>
                </div>
              </div>

              <div className="min-w-0">
                <Label>SKU <span className="text-error-500">*</span></Label>
                <Input
                  type="text"
                  value={formData.formData.sku || ""}
                  placeholder="e.g. AZU-SKU-01"
                  onChange={(e) => handleInputChange(formIndex, "sku", e.target.value)}
                />
                {errorText(formData.errors.sku)}
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 items-start">
              <div className="flex flex-col min-w-0">
                <Label>
                  Variant Name <span className="text-error-500">*</span>
                </Label>
                <Input
                  type="text"
                  value={formData.formData.variantName}
                  onChange={(e) =>
                    handleInputChange(formIndex, "variantName", e.target.value)
                  }
                  placeholder="e.g. Blue Cotton Shirt - Large"
                />
                {errorText(formData.errors.variantName)}
              </div>
              <div className="flex flex-col min-w-0">
                <Label>
                  Color <span className="text-error-500">*</span>
                </Label>
                <Input
                  placeholder="e.g. Red, Blue, #FF0000"
                  value={formData.formData.color || ""}
                  onChange={(e) =>
                    handleInputChange(formIndex, "color", e.target.value)
                  }
                />
                {errorText(formData.errors.color)}
              </div>
              <div className="flex flex-col min-w-0">
                <Label>Size</Label>
                <Input
                  type="text"
                  value={formData.formData.size || ""}
                  onChange={(e) => handleInputChange(formIndex, "size", e.target.value)}
                  placeholder="e.g. S, M, L or 42, 44"
                />
                {errorText(formData.errors.size)}
              </div>
            </div>
          </SectionCard>

          <SectionCard icon={<FaCubes />} title="Pricing & Inventory">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 items-start">
              <div className="min-w-0">
                <Label>Purchase Price <span className="text-error-500">*</span></Label>
                <Input
                  type="number"
                  value={formData.formData.purchasePrice === 0 ? "" : (formData.formData.purchasePrice || "")}
                  placeholder="e.g. 600"
                  onChange={(e) => handleInputChange(formIndex, "purchasePrice", Number(e.target.value) || 0)}
                />
                {errorText(formData.errors.purchasePrice)}
              </div>

              <div className="min-w-0">
                <Label>Retail Price <span className="text-error-500">*</span></Label>
                <div className="flex flex-wrap gap-2">
                  <div className="w-44 shrink-0">
                    <SegmentedPicker label="Retail Price Type" value={formData.selectedRetailType} options={PRICE_TYPES} onChange={(value) => handleRetailTypeChange(formIndex, value)} />
                  </div>
                  {formData.selectedRetailType === "Percentage" && (
                    <div className="w-20 shrink-0">
                      <Input
                        type="number"
                        aria-label="Retail margin percent"
                        value={formData.formData.retailProfitMarginByPercentage === 0 ? "" : (formData.formData.retailProfitMarginByPercentage || "")}
                        placeholder="%"
                        onChange={(e) => handleCustomInputChange(formIndex, "retailProfitMarginByPercentage", e.target.value)}
                      />
                    </div>
                  )}
                  <div className="min-w-0 flex-1 basis-20">
                    <Input
                      type="number"
                      aria-label="Retail price"
                      value={formData.formData.retailPrice === 0 ? "" : (formData.formData.retailPrice || "")}
                      placeholder="e.g. 800"
                      onChange={(e) => handleInputChange(formIndex, "retailPrice", Number(e.target.value) || 0)}
                    />
                  </div>
                </div>
                {errorText(formData.errors.retailPrice)}
              </div>

              <div className="min-w-0">
                <Label>Wholesale Price</Label>
                <div className="flex flex-wrap gap-2">
                  <div className="w-44 shrink-0">
                    <SegmentedPicker label="Wholesale Price Type" value={formData.selectedType} options={PRICE_TYPES} onChange={(value) => handleTypeChange(formIndex, value)} />
                  </div>
                  {formData.selectedType === "Percentage" && (
                    <div className="w-20 shrink-0">
                      <Input
                        type="number"
                        aria-label="Wholesale margin percent"
                        value={formData.formData.wholesaleProfitMarginPercentage === 0 ? "" : (formData.formData.wholesaleProfitMarginPercentage || "")}
                        placeholder="%"
                        onChange={(e) => handleCustomInputChange(formIndex, "wholesaleProfitMarginPercentage", e.target.value)}
                      />
                    </div>
                  )}
                  <div className="min-w-0 flex-1 basis-20">
                    <Input
                      type="number"
                      aria-label="Wholesale price"
                      value={formData.formData.wholesalePrice === 0 ? "" : (formData.formData.wholesalePrice || "")}
                      placeholder="e.g. 700"
                      onChange={(e) => handleInputChange(formIndex, "wholesalePrice", Number(e.target.value) || 0)}
                    />
                  </div>
                </div>
                {errorText(formData.errors.wholesalePrice)}
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
              <div className="min-w-0">
                <Label>Opening Stock</Label>
                <Input
                  type="number"
                  disabled={isUpdate}
                  value={
                    isUpdate
                      ? (initialStockInput === 0 ? "" : initialStockInput)
                      : (formData.formData.stockVariant === 0 ? "" : (formData.formData.stockVariant || ""))
                  }
                  placeholder="e.g. 100"
                  onChange={(e) => {
                    const next = Number(e.target.value) || 0;
                    if (isUpdate) {
                      setInitialStockInput(next);
                    } else {
                      handleInputChange(formIndex, "stockVariant", next);
                    }
                  }}
                />
              </div>
              <div className="min-w-0">
                <Label>Alert Variant Stock</Label>
                <Input
                  type="number"
                  value={formData.formData.alertVariantStock === 0 ? "" : (formData.formData.alertVariantStock || "")}
                  placeholder="e.g. 10"
                  onChange={(e) => handleInputChange(formIndex, "alertVariantStock", Number(e.target.value) || 0)}
                />
              </div>
            </div>
          </SectionCard>

          <CollapsibleCard icon={<FaRulerCombined />} title="Attributes & Logistics" openSignal={signalFor("attributes")}>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 items-start">
              <div className="min-w-0">
                <Label>Weight</Label>
                <Input
                  type="number"
                  value={formData.formData.weight === 0 ? "" : (formData.formData.weight || "")}
                  placeholder="e.g. 0.5"
                  onChange={(e) => handleInputChange(formIndex, "weight", Number(e.target.value) || 0)}
                />
                {errorText(formData.errors.weight)}
              </div>
              <div className="min-w-0">
                <Label>Unit</Label>
                <SearchableSelect
                  options={[
                    { value: "Piece", label: "Piece" },
                    { value: "Kg", label: "Kg" },
                    { value: "Gram", label: "Gram" },
                    { value: "Packet", label: "Packet" },
                    { value: "pair", label: "Pair" },
                    { value: "liter", label: "Liter" },
                    { value: "Custom", label: "Custom" },
                  ]}
                  value={formData.formData.unit || ""}
                  onChange={(value: string) => handleInputChange(formIndex, "unit", value)}
                  placeholder="Select Unit"
                  searchPlaceholder="Search unit..."
                />
              </div>
              <div className="min-w-0">
                <Label>Group Unit</Label>
                <SearchableSelect
                  options={[
                    { value: "Box", label: "Box" },
                    { value: "Dozen", label: "Dozen" },
                    { value: "Packet", label: "Packet" },
                  ]}
                  value={formData.formData.groupUnit || ""}
                  onChange={(value: string) => handleInputChange(formIndex, "groupUnit", value)}
                  placeholder="Select Group Unit"
                  searchPlaceholder="Search group unit..."
                />
              </div>
              <div className="min-w-0">
                <Label>Group Qty</Label>
                <Input
                  type="number"
                  value={formData.formData.groupUnitQuantity === 0 ? "" : (formData.formData.groupUnitQuantity || "")}
                  placeholder="e.g. 10"
                  onChange={(e) => handleInputChange(formIndex, "groupUnitQuantity", Number(e.target.value) || 0)}
                />
              </div>
              <div className="md:col-span-2 lg:col-span-4 min-w-0">
                <Label>Specifications</Label>
                <div className="quill-container">
                  <ReactQuill 
                    theme="snow" 
                    value={formData.formData.specifications || ""} 
                    onChange={(content) => handleInputChange(formIndex, "specifications", content)}
                    modules={quillModules}
                    placeholder="Enter variant specifications..."
                    className="bg-white dark:bg-gray-900 rounded-xl overflow-hidden border border-gray-200 dark:border-gray-700"
                  />
                </div>
                {errorText(formData.errors.specifications)}
              </div>
              <div className="md:col-span-2 lg:col-span-4 min-w-0">
                <div className="p-4 rounded-xl border border-gray-100 dark:border-gray-800 bg-gray-50/30 dark:bg-gray-800/20">
                  <h4 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-3 flex items-center gap-2">
                    <FaRulerCombined className="text-accent-500" /> Variant Dimension
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div><Label>Width</Label><Input type="number" placeholder="10" value={formData.formData.dimensions?.width?.toString() || "0"} onChange={(e) => handleInputChange(formIndex, "dimensions", { ...formData.formData.dimensions, width: Number(e.target.value) || 0 })} /></div>
                    <div><Label>Height</Label><Input type="number" placeholder="12" value={formData.formData.dimensions?.height?.toString() || "0"} onChange={(e) => handleInputChange(formIndex, "dimensions", { ...formData.formData.dimensions, height: Number(e.target.value) || 0 })} /></div>
                    <div><Label>Depth</Label><Input type="number" placeholder="2" value={formData.formData.dimensions?.depth?.toString() || "0"} onChange={(e) => handleInputChange(formIndex, "dimensions", { ...formData.formData.dimensions, depth: Number(e.target.value) || 0 })} /></div>
                  </div>
                </div>
                {errorText(formData.errors.dimensions)}
              </div>
            </div>
          </CollapsibleCard>

          <CollapsibleCard
            icon={<FaImages />}
            title={<>Variant Images <span className="text-error-500">*</span></>}
            defaultOpen={isUpdate && hasImages}
            openSignal={signalFor("images")}
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
              <div className="min-w-0">
                <Label>Thumbnail</Label>
              <DropZone 
                onDrop={(files: File[]) => {
                  if (files[0]) {
                    handleInputChange(formIndex, "thumbnail", files[0]);
                    setVariantForms((prev) =>
                      prev.map((f, i) => i === formIndex ? { ...f, thumbnailPreview: URL.createObjectURL(files[0]) } : f)
                    );
                  }
                }} 
                preview={formData.thumbnailPreview} 
                onRemove={() => { 
                  handleInputChange(formIndex, "thumbnail", null);
                  setVariantForms((prev) =>
                    prev.map((f, i) => i === formIndex ? { ...f, thumbnailPreview: null } : f)
                  );
                }} 
                label="Upload Thumbnail Image" 
                height="py-6"
              />
                {errorText(formData.errors.thumbnail)}
              </div>
              <div className="min-w-0">
                <Label>Gallery <span className="text-error-500">*</span></Label>
              {isUpdate ? (
                <div>
                  <div className="flex flex-wrap justify-between items-center gap-2 w-full mb-3">
                    <span className="text-xs font-bold text-gray-500 uppercase tracking-widest">Gallery Control</span>
                    {selectedImages.length > 0 && (
                      <Button 
                        size="sm" 
                          className="!bg-error-500 hover:!bg-error-600 !text-white text-[10px] py-1 px-3 rounded-lg flex items-center gap-1.5 shadow-lg active:scale-95"
                        onClick={handleDeleteGalleryImages}
                        disabled={isDeletingImages}
                      >
                        {isDeletingImages ? <FaSync className="animate-spin" /> : <FaTrashAlt className="size-2.5" />}
                        Delete Selected ({selectedImages.length})
                      </Button>
                    )}
                  </div>
                  
                  <GalleryDropZone onDrop={onGalleryDrop} galleryCount={gallery.length + existingGallery.length} />
                  
                  <div className="grid grid-cols-3 gap-2 mt-4">
                    {existingGallery.map((img, i) => (
                      <div 
                        key={`exist-${i}`} 
                        className={`relative aspect-square rounded-xl overflow-hidden border group shadow-sm transition-all cursor-zoom-in ${
                          selectedImages.includes(img.publicId) ? "ring-2 ring-red-500 border-red-500" : "border-gray-200 hover:border-accent-400 dark:border-gray-800"
                        }`}
                      >
                        <img src={img.url} className={`w-full h-full object-cover transition-all ${selectedImages.includes(img.publicId) ? "opacity-40" : "opacity-80 group-hover:opacity-100 group-hover:scale-110"}`} alt="existing" />
                        
                        {/* Multi-select Checkbox */}
                        <div className="absolute top-1.5 right-1.5 z-10">
                          <input 
                            type="checkbox" 
                            checked={selectedImages.includes(img.publicId)}
                            onChange={(e) => { e.stopPropagation(); toggleImageSelection(img.publicId); }}
                            className="size-4 rounded-md border-gray-300 text-red-500 focus:ring-red-500 cursor-pointer accent-red-500"
                          />
                        </div>

                        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                          <button 
                            type="button"
                            onClick={(e) => { e.stopPropagation(); toggleImageSelection(img.publicId); }} 
                            className={`p-2 rounded-full shadow-lg transform scale-75 group-hover:scale-100 transition-all duration-300 duration-300 ${
                              selectedImages.includes(img.publicId) ? "bg-red-500 text-white" : "bg-white text-gray-700 hover:bg-red-500 hover:text-white"
                            }`}
                          >
                            {selectedImages.includes(img.publicId) ? <FaTimesCircle className="size-3" /> : <FaTrashAlt className="size-3" />}
                          </button>
                        </div>
                        
                        {!selectedImages.includes(img.publicId) && (
                          <div className="absolute bottom-1 left-1 bg-accent-500/90 text-[8px] text-white px-1.5 py-0.5 rounded-md font-bold uppercase backdrop-blur-sm">Stored</div>
                        )}
                      </div>
                    ))}
                    {galleryPreviews.map((u, i) => (
                      <div 
                        key={`new-${i}`} 
                        className="relative aspect-square rounded-xl overflow-hidden border border-emerald-200 group shadow-sm bg-emerald-50/10 cursor-zoom-in"
                      >
                        <img src={u} className="w-full h-full object-cover transition-all group-hover:scale-110" alt="new" />
                        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                          <button type="button" onClick={(e) => { e.stopPropagation(); removeNewGalleryImage(i); }} className="bg-red-500 text-white p-2 rounded-full shadow-lg transform scale-75 group-hover:scale-100 transition-all duration-300"><FaTrashAlt className="size-3" /></button>
                        </div>
                        <div className="absolute top-1 left-1 bg-emerald-500 text-[8px] text-white px-1.5 py-0.5 rounded-full font-bold uppercase shadow-sm">New</div>
                      </div>
                    ))}
                  </div>

                  {gallery.length > 0 && (
                    <div className="mt-4 space-y-2">
                      <Button 
                        className="w-full !bg-accent-500 hover:!bg-accent-600 !text-white text-xs font-black py-3 rounded-xl flex items-center justify-center gap-3 shadow-xl active:scale-95 transition-all animate-pulse"
                        onClick={handleAddExtraImages}
                        disabled={isUploadingImages}
                      >
                        {isUploadingImages ? <FaSync className="animate-spin text-lg" /> : <FaCloudUploadAlt className="text-lg" />}
                        UPLOAD & ADD NEW IMAGES
                      </Button>
                      <p className="text-[9px] text-emerald-600 dark:text-emerald-400 font-bold text-center uppercase tracking-wider">Please upload new images before updating variant</p>
                    </div>
                  )}
                </div>
              ) : (
                <MultiImageZone 
                  images={formData.imagePreview}
                  onDrop={(files: File[]) => {
                    const currentImages = formData.formData.image || [];
                    const currentPreviews = formData.imagePreview || [];
                    
                    if (currentImages.length + files.length > 10) {
                      toast.error("Maximum 10 images allowed per variant");
                      return;
                    }

                    const newImages = [...currentImages, ...files];
                    const newPreviews = [...currentPreviews, ...files.map(f => URL.createObjectURL(f))];
                    
                    handleInputChange(formIndex, "image", newImages);
                    setVariantForms((prev) =>
                      prev.map((f, i) => i === formIndex ? { ...f, imagePreview: newPreviews } : f)
                    );
                  }}
                  onRemove={(idx: number) => {
                    const newImages = formData.formData.image?.filter((_: any, i: number) => i !== idx);
                    const newPreviews = formData.imagePreview?.filter((_: any, i: number) => i !== idx);
                    
                    handleInputChange(formIndex, "image", newImages);
                    setVariantForms((prev) =>
                      prev.map((f, i) => i === formIndex ? { ...f, imagePreview: newPreviews } : f)
                    );
                  }}
                  label="Upload Variant Images (Max 10)"
                />
              )}
              {errorText(formData.errors.image)}
              </div>
            </div>
          </CollapsibleCard>

          <CollapsibleCard icon={<FaGlobe />} title="SEO & Metadata" openSignal={signalFor("seo")}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="md:col-span-2"><Label>Meta Title</Label><Input placeholder="e.g. Blue Cotton Shirt - Large" value={formData.formData.seo?.metaTitle || ""} onChange={(e) => handleInputChange(formIndex, "seo", { ...formData.formData.seo, metaTitle: e.target.value })} /></div>

              <div><Label>OG Title</Label><Input placeholder="Social media sharing title..." value={formData.formData.seo?.ogTitle || ""} onChange={(e) => handleInputChange(formIndex, "seo", { ...formData.formData.seo, ogTitle: e.target.value })} /></div>
              <div><Label>OG Description</Label><Input placeholder="Social media sharing description..." value={formData.formData.seo?.ogDescription || ""} onChange={(e) => handleInputChange(formIndex, "seo", { ...formData.formData.seo, ogDescription: e.target.value })} /></div>

              <div className="md:col-span-2"><Label>Focus Keyword</Label><Input placeholder="e.g. leather boots" value={formData.formData.seo?.focusKeyword || ""} onChange={(e) => handleInputChange(formIndex, "seo", { ...formData.formData.seo, focusKeyword: e.target.value })} /></div>

              <div className="md:col-span-2">
                <Label>Tags (Comma separated)</Label>
                <div className="flex gap-2 mt-1.5">
                  <input type="text" value={formData.tagInput} onChange={(e) => setVariantForms(prev => prev.map((f, i) => i === formIndex ? { ...f, tagInput: e.target.value } : f))} className="flex-1 min-w-0 h-11 px-4 rounded-xl border border-gray-200 dark:border-gray-700 dark:bg-gray-900 dark:text-white outline-none focus:ring-2 focus:ring-accent-500/20 focus:border-accent-500 dark:focus:border-accent-400 transition-all dark:placeholder:text-white/60" placeholder="e.g. electronics, sale" />
                  <button type="button" onClick={() => {
                    if (!formData.tagInput.trim()) return;
                    const newTags = formData.tagInput.split(",").map((t: string) => t.trim()).filter(Boolean);
                    const existingTags = formData.formData.seo?.metaKeywords || [];
                    const uniqueTags = Array.from(new Set([...existingTags, ...newTags]));
                    handleInputChange(formIndex, "seo", { ...formData.formData.seo, metaKeywords: uniqueTags });
                    setVariantForms(prev => prev.map((f, i) => i === formIndex ? { ...f, tagInput: "" } : f));
                  }} className="shine bg-accent-500 text-white px-6 rounded-xl font-bold uppercase text-[10px] hover:bg-accent-600 transition-colors shadow-lg shadow-accent-500/20">Apply Tags</button>
                </div>
                <div className="flex flex-wrap gap-2 mt-3">
                  {formData.formData.seo?.metaKeywords?.map((tag: string, tagIdx: number) => (
                    <span key={tagIdx} className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 border bg-emerald-50 text-emerald-600 border-emerald-100 dark:bg-emerald-500/10 dark:text-emerald-400`}>
                      #{tag}
                      <button type="button" onClick={() => {
                        const updatedTags = formData.formData.seo?.metaKeywords.filter((_: any, i: number) => i !== tagIdx);
                        handleInputChange(formIndex, "seo", { ...formData.formData.seo, metaKeywords: updatedTags });
                      }} className="hover:text-red-500 transition-colors bg-white/50 dark:bg-black/20 rounded-full p-0.5"><FaTrashAlt className="size-2.5" /></button>
                    </span>
                  ))}
                </div>
              </div>

              <div className="md:col-span-2">
                <Label>Meta Description</Label>
                <textarea
                  value={formData.formData.seo?.metaDescription || ""} onChange={(e) => handleInputChange(formIndex, "seo", { ...formData.formData.seo, metaDescription: e.target.value })}
                  className="w-full h-[120px] p-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white resize-y outline-none focus:ring-2 focus:ring-accent-500/20 dark:placeholder:text-white/60"
                  placeholder="Describe this variant for search engines (max 160 characters)..."
                />
              </div>

              <div className="md:col-span-2">
                <Label>SEO ogImage</Label>
              <DropZone 
                onDrop={(files: File[]) => {
                  if (files[0]) {
                    handleInputChange(formIndex, "ogImage", files[0]);
                    setVariantForms((prev) =>
                      prev.map((f, i) => i === formIndex ? { ...f, ogImagePreview: URL.createObjectURL(files[0]) } : f)
                    );
                  }
                }} 
                preview={formData.ogImagePreview} 
                onRemove={() => { 
                  handleInputChange(formIndex, "ogImage", null);
                  setVariantForms((prev) =>
                    prev.map((f, i) => i === formIndex ? { ...f, ogImagePreview: null } : f)
                  );
                }} 
                label="Upload Social Preview Image" 
                height="py-6"
              />
              </div>
            </div>
            {errorText(formData.errors.seo)}
            {errorText(formData.errors.ogImage)}
          </CollapsibleCard>
      </div>
    </div>
    );
  };

  return (
    <div ref={formRootRef} className="space-y-6">
      {variantForms.map((formData, index) =>
        renderVariantForm(formData, index)
      )}
      <style>{`.ql-editor { min-height: 200px; }`}</style>

      {!isUpdate && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full">
          <button
            type="button"
            onClick={addNewRow}
            className="shine border border-accent-100 bg-accent-50 hover:bg-accent-100 text-accent-600 dark:border-accent-500/20 dark:bg-accent-500/15 dark:text-accent-400 font-bold px-4 py-2 rounded w-full disabled:opacity-50 disabled:cursor-not-allowed"
            disabled={isLoading}
          >
            Add New Variant
          </button>
          <button
            type="button"
            onClick={requestReset}
            className="shine inline-flex items-center justify-center gap-2 border border-gray-200 bg-white hover:bg-gray-50 text-gray-700 dark:border-gray-700 dark:bg-white/[0.03] dark:hover:bg-white/[0.06] dark:text-gray-300 font-bold px-4 py-2 rounded w-full disabled:opacity-50 disabled:cursor-not-allowed"
            disabled={isLoading}
          >
            <FaUndoAlt className="size-3.5" aria-hidden="true" />
            Reset
          </button>
        </div>
      )}
      <MobileActionBar>
      <div className="flex flex-wrap gap-3">
        <Button
          onClick={() => handleSubmit("create")}
          className="px-6 py-3 rounded-xl font-semibold uppercase tracking-wider text-xs transition-all !bg-accent-500 hover:!bg-accent-600 !text-white active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100"
          disabled={isLoading || (isUpdate && (gallery.length > 0 || selectedImages.length > 0))}
        >
          {isLoading && submitMode === "create" ? (
            <span className="flex items-center justify-center gap-2">
              <span className="size-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              {isUpdate ? "Updating..." : "Creating..."}
            </span>
          ) : isUpdate ? (
            "Update Variant"
          ) : (
            "Create Variants"
          )}
        </Button>

        {!isUpdate && (
          <Button
            onClick={() => handleSubmit("duplicate")}
            disabled={isLoading}
            className="!border !border-accent-100 !bg-accent-50 hover:!bg-accent-100 !text-accent-600 dark:!border-accent-500/20 dark:!bg-accent-500/15 dark:!text-accent-400 px-6 py-3 !rounded-xl font-semibold uppercase tracking-wider text-xs flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100"
          >
            {isLoading && submitMode === "duplicate" ? (
              <>
                <span className="size-4 animate-spin rounded-full border-2 border-accent-500/30 border-t-accent-500" />
                Saving...
              </>
            ) : (
              <>
                <FaCopy className="size-3.5" aria-hidden="true" />
                Save &amp; Duplicate
              </>
            )}
          </Button>
        )}

        {isUpdate && (
          <Button
            onClick={handleManualRefresh}
            disabled={isRefreshing}
              className="!border !border-accent-100 !bg-accent-50 hover:!bg-accent-100 !text-accent-600 dark:!border-accent-500/20 dark:!bg-accent-500/15 dark:!text-accent-400 px-6 py-3 rounded-xl font-bold uppercase tracking-wider text-xs shadow-lg flex items-center justify-center gap-2 active:scale-95 transition-all"
          >
            <FaSync className={isRefreshing ? "animate-spin" : ""} />
            {isRefreshing ? "Refreshing..." : "Refresh Data"}
          </Button>
        )}
      </div>
      </MobileActionBar>
      {isUpdate && (gallery.length > 0 || selectedImages.length > 0) && (
        <p className="text-[10px] text-red-500 font-bold mt-2 uppercase tracking-wider">
          Please complete uploading new images or deleting selected stored images before updating the variant details
        </p>
      )}

      {/* === RESET CONFIRM === */}
      <Modal isOpen={showResetConfirm} onClose={() => setShowResetConfirm(false)} className="!w-full !max-w-sm">
        <div className="p-8">
          <div className="flex items-center justify-center size-16 rounded-full mb-5 mx-auto bg-error-50 dark:bg-error-500/15">
            <FaUndoAlt className="size-6 text-error-500" />
          </div>
          <h2 className="text-lg font-bold text-gray-900 dark:text-white text-center mb-2">
            Clear all variants?
          </h2>
          <p className="text-sm text-gray-500 dark:text-gray-400 text-center leading-relaxed">
            Everything typed and every image picked on{" "}
            {variantForms.length > 1 ? `these ${variantForms.length} variants` : "this variant"} will be removed. This cannot be undone.
          </p>
          <div className="flex gap-3 mt-7">
            <Button onClick={() => setShowResetConfirm(false)} variant="outline" className="flex-1 rounded-xl py-2.5 text-sm">Cancel</Button>
            <Button
              onClick={performReset}
              className="flex-1 rounded-xl py-2.5 text-sm font-semibold border-none !bg-error-500 hover:!bg-error-600 !text-white shadow-lg"
            >
              Yes, Reset
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default CreateVariantForm;
