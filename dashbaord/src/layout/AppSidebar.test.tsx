import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import AppSidebar from "./AppSidebar";
import { SidebarProvider, useSidebar } from "../context/SidebarContext";

vi.mock("../context/AuthContext", () => ({ useAuth: () => ({ isSuperAdmin: true, isLoading: false }) }));
vi.mock("./sidebarNav", () => ({
  useSidebarSections: () => [
    { title: "Menu", items: [{ name: "Dashboard", icon: <span />, path: "/" }], type: "main", menuType: "main" },
    {
      title: "Platform Console",
      label: "Platform Console",
      items: [{ name: "Platform Console", icon: <span />, subItems: [{ name: "Sellers", path: "/platform/sellers" }] }],
      type: "platformConsole",
    },
    {
      title: "Website Management",
      label: "Website Management",
      items: [{
        name: "Courier",
        icon: <span />,
        subItems: [
          { name: "Shipments", path: "/courier/shipments" },
          { name: "Needs Attention", path: "/courier/attention", badgeCount: 4 },
        ],
      }],
      type: "websiteManagement",
    },
  ],
}));

// The submenu rail measures itself; jsdom has no ResizeObserver
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const Toggle = () => {
  const { toggleSidebar } = useSidebar();
  return <button onClick={toggleSidebar}>toggle</button>;
};

const setup = () => {
  const { container } = render(
    <MemoryRouter>
      <SidebarProvider>
        <Toggle />
        <AppSidebar />
      </SidebarProvider>
    </MemoryRouter>,
  );
  return container.querySelector("aside") as HTMLElement;
};

describe("AppSidebar collapse and hover", () => {
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
  });

  it("the toggle collapses it and opens it again", () => {
    const aside = setup();
    expect(aside.className).toContain("w-[232px]");

    fireEvent.click(screen.getByText("toggle"));
    expect(aside.className).toContain("w-[72px]");

    fireEvent.click(screen.getByText("toggle"));
    expect(aside.className).toContain("w-[232px]");
  });

  it("opens on hover while collapsed and closes when the mouse leaves", () => {
    const aside = setup();
    fireEvent.click(screen.getByText("toggle"));

    fireEvent.mouseEnter(aside);
    expect(aside.className).toContain("w-[232px]");

    fireEvent.mouseLeave(aside);
    expect(aside.className).toContain("w-[72px]");
  });

  it("the toggle still works after hovering", () => {
    const aside = setup();
    fireEvent.click(screen.getByText("toggle"));
    fireEvent.mouseEnter(aside);
    fireEvent.mouseLeave(aside);

    fireEvent.click(screen.getByText("toggle"));
    expect(aside.className).toContain("w-[232px]");
  });

  it("does not collapse an open sidebar when the mouse leaves it", () => {
    const aside = setup();

    fireEvent.mouseEnter(aside);
    fireEvent.mouseLeave(aside);

    expect(aside.className).toContain("w-[232px]");
  });
});

describe("AppSidebar inside the Platform Console", () => {
  const renderAt = (path: string) =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <SidebarProvider>
          <AppSidebar />
        </SidebarProvider>
      </MemoryRouter>,
    );

  it("shows only the Platform Console menu on a console page", () => {
    renderAt("/platform/sellers");
    expect(screen.getByText("Sellers")).toBeInTheDocument();
    expect(screen.queryByText("Dashboard")).toBeNull();
  });

  it("shows the store's menu everywhere else", () => {
    renderAt("/incomplete-order-list");
    expect(screen.getByText("Dashboard")).toBeInTheDocument();
  });

  it("shows the Needs Attention count with its accessible name, and none on other links", () => {
    setup();
    const badge = screen.getByRole("status", { name: "4 need attention" });
    expect(badge).toHaveTextContent("4");
    expect(badge.closest("a")).toHaveAttribute("href", "/courier/attention");
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });
});
