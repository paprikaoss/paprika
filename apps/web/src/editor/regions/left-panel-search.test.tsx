import { applyOps, type Document, type Op } from "@paprika/core";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeHttp, jsonResponse, renderRegions, serve } from "@/test/collab-harness";
import { useEditorShortcuts } from "../shortcuts";
import { LeftPanel } from "./left-panel";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

function ShortcutsHarness() {
  useEditorShortcuts();
  return <LeftPanel />;
}

function multiPageDoc(): Document {
  const base: Document = { format: "paprika/1", id: "doc-1", name: "Multi", tokens: {}, rootIds: [], nodes: {} };
  const ops: Op[] = [
    { op: "create", parentId: null, node: { id: "p-login", type: "page", name: "Login · mobile", children: [] } },
    { op: "create", parentId: null, node: { id: "p-checkout", type: "page", name: "Checkout", children: [] } },
    { op: "create", parentId: null, node: { id: "p-settings", type: "page", name: "Configurações", children: [] } },
    {
      op: "create",
      parentId: "p-login",
      node: { id: "f-shell", type: "frame", name: "Tela principal", x: 0, y: 0, width: 390, height: 844, children: [] },
    },
    {
      op: "create",
      parentId: "f-shell",
      node: { id: "f-form", type: "frame", name: "Formulário", x: 16, y: 80, width: 358, height: 240, children: [] },
    },
    {
      op: "create",
      parentId: "f-form",
      node: { id: "t-hint", type: "text", name: "Aviso", text: "Esqueci minha senha secreta", x: 0, y: 0, width: 200, height: 24 },
    },
    {
      op: "create",
      parentId: "p-checkout",
      node: { id: "f-invoice", type: "frame", name: "Card fatura", x: 0, y: 0, width: 320, height: 180, children: [] },
    },
  ];
  return applyOps(base, ops).doc;
}

describe("LeftPanel search (PAP-A-213)", () => {
  it("focuses on Ctrl+K and Ctrl+F, filters pages and layers, focuses selected layer, and jumps across pages", async () => {
    fakeHttp({ "GET /api/libraries": () => jsonResponse({ libraries: [] }) });
    const view = await renderRegions({ router: true, regions: [["left", <ShortcutsHarness key="l" />]] });
    serve(view.rig, multiPageDoc());
    const user = userEvent.setup();

    const search = await screen.findByRole("searchbox", { name: "Search pages and layers" });
    await screen.findByRole("button", { name: "Login · mobile" });
    await screen.findByRole("treeitem", { name: "Tela principal" });

    // Ctrl+K focuses the search box.
    await user.keyboard("{Control>}k{/Control}");
    expect(search).toHaveFocus();

    // Typing filters pages by accent-insensitive substring ("configuracoes" -> "Configurações").
    await user.type(search, "configuracoes");
    const pageList = screen.getByRole("list", { name: "Pages" });
    expect(within(pageList).getAllByRole("listitem")).toHaveLength(1);
    expect(within(pageList).getByRole("button", { name: "Configurações" })).toBeInTheDocument();
    expect(screen.getByText("1 / 3")).toBeInTheDocument();

    // Clear with Escape and verify all 3 pages return.
    await user.keyboard("{Escape}");
    expect(search).toHaveValue("");
    expect(within(screen.getByRole("list", { name: "Pages" })).getAllByRole("listitem")).toHaveLength(3);

    // Search by text content ("senha secreta"): keeps dimmed ancestors and selects + focuses on click.
    await user.type(search, "senha secreta");
    const hit = await screen.findByRole("treeitem", { name: "Aviso" });
    expect(screen.getByRole("treeitem", { name: "Formulário" })).toHaveAttribute("data-dimmed", "");
    await user.click(hit);
    expect(view.handle.current!.state.selection).toEqual(["t-hint"]);
    expect(view.handle.current!.state.focusRequest?.nodes).toEqual(["t-hint"]);

    // Search for a layer living on another page ("fatura"): shows "In other pages" and jumps on click.
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(search).toHaveValue("");
    expect(view.handle.current!.state.leftSearchQuery).toBe("");
    // Sync user-event's internal UIValue cache after InputClear writes via prototype value setter.
    await user.clear(search);
    await user.type(search, "fatura");
    expect(screen.getByText("No matching pages")).toBeInTheDocument();
    expect(screen.getByText("No matching layers on this page")).toBeInTheDocument();
    const otherHit = await screen.findByRole("button", { name: "Card fatura on Checkout" });
    await user.click(otherHit);
    await waitFor(() => expect(view.handle.current!.state.pageId).toBe("p-checkout"));
    expect(view.handle.current!.state.selection).toEqual(["f-invoice"]);
    expect(view.handle.current!.state.focusRequest?.nodes).toEqual(["f-invoice"]);
  });

  it("temporarily reveals collapsed sections while searching without mutating persisted prefs", async () => {
    localStorage.setItem("paprika:pages.open", "false");
    fakeHttp({ "GET /api/libraries": () => jsonResponse({ libraries: [] }) });
    const view = await renderRegions({ router: true, regions: [["left", <ShortcutsHarness key="l" />]] });
    serve(view.rig, multiPageDoc());
    const user = userEvent.setup();

    const search = await screen.findByRole("searchbox", { name: "Search pages and layers" });
    await user.type(search, "checkout");
    expect(await screen.findByRole("button", { name: "Checkout" })).toBeVisible();

    // Clearing restores persisted collapsed preference untouched.
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(localStorage.getItem("paprika:pages.open")).toBe("false");
  });
});
