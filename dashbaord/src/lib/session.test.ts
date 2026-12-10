import { describe, expect, it } from "vitest";
import { clearTenantStorage, clearWorkspace, getWorkspace, renameWorkspace, scopedStorageKey, setWorkspace, workspaceFromSearch } from "./session";

describe("session storage helpers", () => {
  it("remembers the workspace, normalized", () => {
    expect(getWorkspace()).toBeNull();
    setWorkspace("  PizzaShop ");
    expect(getWorkspace()).toBe("pizzashop");
  });

  it("reads a workspace deep link", () => {
    expect(workspaceFromSearch("?workspace=BurgerHub&from=/orders")).toBe("burgerhub");
    expect(workspaceFromSearch("?from=/orders")).toBeNull();
  });

  it("follows a renamed store to its new workspace, keeping its drafts", () => {
    setWorkspace("pizza-shop");
    localStorage.setItem("t:pizza-shop:product_form_draft", "draft");
    localStorage.setItem("t:other:product_form_draft", "theirs");
    renameWorkspace("Burger-Hub");
    expect(getWorkspace()).toBe("burger-hub");
    expect(localStorage.getItem("t:burger-hub:product_form_draft")).toBe("draft");
    expect(localStorage.getItem("t:pizza-shop:product_form_draft")).toBeNull();
    expect(localStorage.getItem("t:other:product_form_draft")).toBe("theirs");
  });

  it("leaves the workspace alone when the slug has not changed", () => {
    setWorkspace("pizza-shop");
    localStorage.setItem("t:pizza-shop:k", "v");
    renameWorkspace("pizza-shop");
    expect(localStorage.getItem("t:pizza-shop:k")).toBe("v");
  });

  it("namespaces storage keys by workspace", () => {
    expect(scopedStorageKey("product_form_draft")).toBe("product_form_draft");
    setWorkspace("pizzashop");
    expect(scopedStorageKey("product_form_draft")).toBe("t:pizzashop:product_form_draft");
  });

  // Left behind, the workspace would put a stale x-tenant on the next sign-in
  it("forgets the workspace", () => {
    setWorkspace("pizzashop");
    clearWorkspace();
    expect(getWorkspace()).toBeNull();
    expect(scopedStorageKey("product_form_draft")).toBe("product_form_draft");
  });

  it("clears only the given workspace's keys", () => {
    localStorage.setItem("t:pizzashop:product_form_draft", "1");
    localStorage.setItem("t:burgerhub:product_form_draft", "2");
    localStorage.setItem("theme", "dark");

    clearTenantStorage("pizzashop");

    expect(localStorage.getItem("t:pizzashop:product_form_draft")).toBeNull();
    expect(localStorage.getItem("t:burgerhub:product_form_draft")).toBe("2");
    expect(localStorage.getItem("theme")).toBe("dark");
  });
});
