import { useEffect, useState } from "react";

import { MOBILE_BP, belowQuery } from "./breakpoints";

export { MOBILE_BP, DRAWER_BP, belowQuery } from "./breakpoints";

const getMatches = (query: string): boolean => {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(query).matches;
};

const useIsMobile = (breakpoint: number = MOBILE_BP): boolean => {
  const query = belowQuery(breakpoint);
  const [isMobile, setIsMobile] = useState<boolean>(() => getMatches(query));

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mediaQuery = window.matchMedia(query);
    const handleChange = (event: MediaQueryListEvent) => setIsMobile(event.matches);

    setIsMobile(mediaQuery.matches);
    mediaQuery.addEventListener("change", handleChange);
    return () => mediaQuery.removeEventListener("change", handleChange);
  }, [query]);

  return isMobile;
};

export default useIsMobile;
