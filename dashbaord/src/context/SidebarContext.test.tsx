import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router";
import { SidebarProvider, useSidebar } from "./SidebarContext";

const Probe = () => {
  const { isMobileOpen, toggleMobileSidebar } = useSidebar();
  const navigate = useNavigate();
  return (
    <>
      <span data-testid="state">{isMobileOpen ? "open" : "closed"}</span>
      <button onClick={toggleMobileSidebar}>drawer</button>
      <button onClick={() => navigate("/other")}>go</button>
    </>
  );
};

describe("SidebarContext drawer", () => {
  it("closes the drawer when the route changes", () => {
    render(
      <MemoryRouter>
        <SidebarProvider>
          <Probe />
        </SidebarProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByText("drawer"));
    expect(screen.getByTestId("state").textContent).toBe("open");

    fireEvent.click(screen.getByText("go"));
    expect(screen.getByTestId("state").textContent).toBe("closed");
  });

  it("a plain window resize does not close it", () => {
    render(
      <MemoryRouter>
        <SidebarProvider>
          <Probe />
        </SidebarProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByText("drawer"));
    fireEvent(window, new Event("resize"));
    expect(screen.getByTestId("state").textContent).toBe("open");
  });
});
