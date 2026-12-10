import { createContext, useContext, useState, useEffect } from "react";
import { useLocation } from "react-router";
import { DRAWER_BP, belowQuery } from "../hooks/breakpoints";

type SidebarContextType = {
  isExpanded: boolean;
  isMobileOpen: boolean;
  isHovered: boolean;
  activeItem: string | null;
  openSubmenu: string | null;
  toggleSidebar: () => void;
  toggleMobileSidebar: () => void;
  setIsHovered: (isHovered: boolean) => void;
  setActiveItem: (item: string | null) => void;
  toggleSubmenu: (item: string) => void;
};

const SidebarContext = createContext<SidebarContextType | undefined>(undefined);

export const useSidebar = () => {
  const context = useContext(SidebarContext);
  if (!context) {
    throw new Error("useSidebar must be used within a SidebarProvider");
  }
  return context;
};

export const SidebarProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [isExpanded, setIsExpanded] = useState(true);
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  // Below DRAWER_BP (lg) the sidebar is an off-canvas drawer, the same
  // breakpoint AppSidebar's `lg:` classes and AppHeader's toggle use.
  const [isMobile, setIsMobile] = useState(() =>
    typeof window === "undefined"
      ? false
      : typeof window.matchMedia === "function"
        ? window.matchMedia(belowQuery(DRAWER_BP)).matches
        : window.innerWidth < DRAWER_BP,
  );
  const [isHovered, setIsHovered] = useState(false);
  const [activeItem, setActiveItem] = useState<string | null>(null);
  const [openSubmenu, setOpenSubmenu] = useState<string | null>(null);

  // matchMedia fires only when the width crosses the breakpoint, so a phone's
  // address bar collapsing (a resize) no longer shuts an open drawer.
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(belowQuery(DRAWER_BP));
    const handleChange = (event: MediaQueryListEvent) => {
      setIsMobile(event.matches);
      setIsMobileOpen(false);
    };
    setIsMobile(mq.matches);
    mq.addEventListener("change", handleChange);
    return () => mq.removeEventListener("change", handleChange);
  }, []);

  // Following a link in the drawer closes it.
  const { pathname } = useLocation();
  useEffect(() => {
    setIsMobileOpen(false);
  }, [pathname]);

  const toggleSidebar = () => {
    setIsExpanded((prev) => !prev);
  };

  const toggleMobileSidebar = () => {
    setIsMobileOpen((prev) => !prev);
  };

  const toggleSubmenu = (item: string) => {
    setOpenSubmenu((prev) => (prev === item ? null : item));
  };

  return (
    <SidebarContext.Provider
      value={{
        isExpanded: isMobile ? false : isExpanded,
        isMobileOpen,
        isHovered,
        activeItem,
        openSubmenu,
        toggleSidebar,
        toggleMobileSidebar,
        setIsHovered,
        setActiveItem,
        toggleSubmenu,
      }}
    >
      {children}
    </SidebarContext.Provider>
  );
};
