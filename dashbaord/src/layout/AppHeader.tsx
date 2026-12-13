import { useEffect, useState } from "react";

import { Link, useLocation } from "react-router";
import { FiSearch } from "react-icons/fi";
import { useSidebar } from "../context/SidebarContext";
import { ThemeToggleButton } from "../components/common/ThemeToggleButton";
import GlobalSearch from "../components/header/GlobalSearch";
import NotificationDropdown from "../components/header/NotificationDropdown";
import UserDropdown from "../components/header/UserDropdown";
import { useStoreBranding } from "../hooks/useStoreBranding";
import { TbBuildingStore } from "react-icons/tb";
import { MdOutlineFullscreen, MdOutlineFullscreenExit } from "react-icons/md";
import { DRAWER_BP, belowQuery } from "../hooks/breakpoints";

const AppHeader: React.FC = () => {
  const [isApplicationMenuOpen, setApplicationMenuOpen] = useState(false);
  // Below lg the page search lives in its own row, opened by the search icon
  const [isSearchOpen, setSearchOpen] = useState(false);

  const { isMobileOpen, toggleSidebar, toggleMobileSidebar } = useSidebar();

  const handleToggle = () => {
    const drawer =
      typeof window.matchMedia === "function"
        ? window.matchMedia(belowQuery(DRAWER_BP)).matches
        : window.innerWidth < DRAWER_BP;
    if (drawer) {
      setApplicationMenuOpen(false);
      setSearchOpen(false);
      toggleMobileSidebar();
    } else {
      toggleSidebar();
    }
  };

  const toggleApplicationMenu = () => {
    setApplicationMenuOpen(!isApplicationMenuOpen);
    setSearchOpen(false);
  };

  const toggleSearch = () => {
    setSearchOpen(!isSearchOpen);
    setApplicationMenuOpen(false);
  };

  // A link followed from the menu row or the search closes both rows
  const { pathname } = useLocation();
  useEffect(() => {
    setApplicationMenuOpen(false);
    setSearchOpen(false);
  }, [pathname]);

  const [isFullscreen, setIsFullscreen] = useState(false);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  const branding = useStoreBranding();

  useEffect(() => {
    const handleFullscreenChange = () =>
      setIsFullscreen(Boolean(document.fullscreenElement));

    document.addEventListener("fullscreenchange", handleFullscreenChange);

    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
    };
  }, []);

  return (
    <header className="sticky top-0 z-99999 flex w-full border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900 lg:border-b">
      <div className="flex grow flex-col items-center justify-between lg:flex-row lg:px-4">
        <div className="flex min-h-16 w-full items-center justify-between gap-2 border-b border-gray-200 px-3 py-2.5 dark:border-gray-800 sm:gap-4 lg:min-h-0 lg:justify-normal lg:border-b-0 lg:px-0 lg:py-3">
          <button
            className="header-icon-button z-99999 text-gray-600 hover:bg-brand-50 hover:text-[#0A6B43] dark:text-gray-300 dark:hover:bg-[#B8E4CF]/15 dark:hover:text-[#0A6B43]"
            onClick={handleToggle}
            aria-label="Toggle Sidebar"
          >
            {isMobileOpen ? (
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  fillRule="evenodd"
                  clipRule="evenodd"
                  d="M6.21967 7.28131C5.92678 6.98841 5.92678 6.51354 6.21967 6.22065C6.51256 5.92775 6.98744 5.92775 7.28033 6.22065L11.999 10.9393L16.7176 6.22078C17.0105 5.92789 17.4854 5.92788 17.7782 6.22078C18.0711 6.51367 18.0711 6.98855 17.7782 7.28144L13.0597 12L17.7782 16.7186C18.0711 17.0115 18.0711 17.4863 17.7782 17.7792C17.4854 18.0721 17.0105 18.0721 16.7176 17.7792L11.999 13.0607L7.28033 17.7794C6.98744 18.0722 6.51256 18.0722 6.21967 17.7794C5.92678 17.4865 5.92678 17.0116 6.21967 16.7187L10.9384 12L6.21967 7.28131Z"
                  fill="currentColor"
                />
              </svg>
            ) : (
              <svg
                width="16"
                height="12"
                viewBox="0 0 16 12"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  fillRule="evenodd"
                  clipRule="evenodd"
                  d="M0.583252 1C0.583252 0.585788 0.919038 0.25 1.33325 0.25H14.6666C15.0808 0.25 15.4166 0.585786 15.4166 1C15.4166 1.41421 15.0808 1.75 14.6666 1.75L1.33325 1.75C0.919038 1.75 0.583252 1.41422 0.583252 1ZM0.583252 11C0.583252 10.5858 0.919038 10.25 1.33325 10.25L14.6666 10.25C15.0808 10.25 15.4166 10.5858 15.4166 11C15.4166 11.4142 15.0808 11.75 14.6666 11.75L1.33325 11.75C0.919038 11.75 0.583252 11.4142 0.583252 11ZM1.33325 5.25C0.919038 5.25 0.583252 5.58579 0.583252 6C0.583252 6.41421 0.919038 6.75 1.33325 6.75L7.99992 6.75C8.41413 6.75 8.74992 6.41421 8.74992 6C8.74992 5.58579 8.41413 5.25 7.99992 5.25L1.33325 5.25Z"
                  fill="currentColor"
                />
              </svg>
            )}
            {/* Cross Icon */}
          </button>

          <Link to="/" className="hidden sm:flex lg:hidden items-center">
            {branding?.logo ? (
              <img
                src={branding.logo}
                alt={branding.storeName || "Store logo"}
                className="size-9 rounded-lg object-cover"
              />
            ) : (
              <span className="flex size-9 items-center justify-center rounded-lg bg-brand-500 text-white">
                <TbBuildingStore className="size-5" />
              </span>
            )}
          </Link>

          <div className="flex items-center gap-2 lg:hidden">
          <button
            type="button"
            onClick={toggleSearch}
            aria-label={isSearchOpen ? "Close page search" : "Search pages"}
            aria-expanded={isSearchOpen}
            className="header-icon-button text-gray-600 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-white/5"
          >
            <FiSearch className="size-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={toggleApplicationMenu}
            aria-label={isApplicationMenuOpen ? "Hide header menu" : "Show header menu"}
            aria-expanded={isApplicationMenuOpen}
            className="header-icon-button text-gray-600 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-white/5"
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M5.99902 10.4951C6.82745 10.4951 7.49902 11.1667 7.49902 11.9951V12.0051C7.49902 12.8335 6.82745 13.5051 5.99902 13.5051C5.1706 13.5051 4.49902 12.8335 4.49902 12.0051V11.9951C4.49902 11.1667 5.1706 10.4951 5.99902 10.4951ZM17.999 10.4951C18.8275 10.4951 19.499 11.1667 19.499 11.9951V12.0051C19.499 12.8335 18.8275 13.5051 17.999 13.5051C17.1706 13.5051 16.499 12.8335 16.499 12.0051V11.9951C16.499 11.1667 17.1706 10.4951 17.999 10.4951ZM13.499 11.9951C13.499 11.1667 12.8275 10.4951 11.999 10.4951C11.1706 10.4951 10.499 11.1667 10.499 11.9951V12.0051C10.499 12.8335 11.1706 13.5051 11.999 13.5051C12.8275 13.5051 13.499 12.8335 13.499 12.0051V11.9951Z"
                fill="currentColor"
              />
            </svg>
          </button>
          </div>

          <div className="hidden lg:block">
            <GlobalSearch />
          </div>
        </div>
        {isSearchOpen && (
          <div className="w-full border-b border-gray-200 px-3 py-2.5 dark:border-gray-800 lg:hidden">
            <GlobalSearch autoFocus />
          </div>
        )}
        <div
          className={`${
            isApplicationMenuOpen ? "flex" : "hidden"
          } w-full items-center justify-between gap-3 px-5 py-3 shadow-theme-md lg:flex lg:justify-end lg:px-0 lg:shadow-none`}
        >
          <div className="flex items-center gap-2">
            <button
              onClick={toggleFullscreen}
              aria-label="Toggle fullscreen"
                className="header-icon-button text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-white/10 dark:hover:text-[#0A6B43]"
            >
              {isFullscreen ? (
                <MdOutlineFullscreenExit className="size-5" />
              ) : (
                <MdOutlineFullscreen className="size-5" />
              )}
            </button>
            {/* <!-- Dark Mode Toggler --> */}
            <ThemeToggleButton />
            {/* <!-- Dark Mode Toggler --> */}

            <span className="mx-1 h-6 w-px bg-gray-200 dark:bg-gray-700" />

            <NotificationDropdown />
            {/* <!-- Notification Menu Area --> */}
          </div>
          {/* <!-- User Area --> */}
          <UserDropdown />
        </div>
      </div>
    </header>
  );
};

export default AppHeader;
