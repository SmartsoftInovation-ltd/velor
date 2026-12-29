import { useCallback, useEffect, useState } from "react";

export const COPIED = "Copied";
export const COPY_FAILED = "Couldn't copy. Select the code and copy it.";

/**
 * Copy a tracking code to the clipboard. `note` is "Copied" or the failure sentence for a live
 * region, and clears after 2 s so a second Copy is announced again.
 */
export function useCopyCode() {
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(""), 2000);
    return () => clearTimeout(t);
  }, [note]);
  const copy = useCallback((code: string) => {
    const failed = () => setNote(COPY_FAILED);
    if (!navigator.clipboard) return failed();
    navigator.clipboard.writeText(code).then(() => setNote(COPIED), failed);
  }, []);
  return { note, copy };
}
