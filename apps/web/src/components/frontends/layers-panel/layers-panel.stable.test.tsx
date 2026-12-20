import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "@/i18n";
import { LayersPanel, type LayerRowData } from "./index";

// Counts how many times the panel builds the tree's data (`buildItems` is the cost: 5 000 new objects for the tree).
const built = vi.hoisted(() => ({ calls: 0 }));
const rowRenders = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock("./tree-data", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./tree-data")>();
  return {
    ...actual,
    buildItems: (rows: Parameters<typeof actual.buildItems>[0]) => {
      built.calls += 1;
      return actual.buildItems(rows);
    },
  };
});
vi.mock("@/components/ui/layer-row", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/ui/layer-row")>();
  return {
    ...actual,
    LayerRow: (props: Parameters<typeof actual.LayerRow>[0]) => {
      rowRenders.ids.push(props.value);
      return actual.LayerRow(props);
    },
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

const base = { visible: true, locked: false, selected: false, hasChildren: false, level: 0 } as const;
const rows = (patch: (row: LayerRowData) => LayerRowData = (row) => row): LayerRowData[] =>
  (
    [
      { ...base, id: "home", name: "Home", kind: "frame", hasChildren: true },
      { ...base, id: "title", name: "Title", kind: "text", level: 1 },
      { ...base, id: "logo", name: "Logo", kind: "image", level: 1 },
      { ...base, id: "about", name: "About", kind: "frame" },
    ] as LayerRowData[]
  ).map(patch);

const handlers = { onSelect: vi.fn(), onRename: vi.fn(), onMove: vi.fn(), onToggleVisible: vi.fn(), onToggleLocked: vi.fn() };

function make5kRows(): LayerRowData[] {
  const out: LayerRowData[] = [];
  for (let f = 0; f < 250; f += 1) {
    out.push({ ...base, id: `f${f}`, name: `Frame ${f}`, kind: "frame", level: 0, hasChildren: true });
    for (let c = 0; c < 19; c += 1) {
      out.push({ ...base, id: `f${f}_r${c}`, name: `Rect ${f}-${c}`, kind: "rect", level: 1 });
    }
  }
  return out;
}

describe("LayersPanel tree data", () => {
  it("is built again only when ids or levels change, not for selection, visibility, lock or rename", () => {
    built.calls = 0;
    const view = render(<LayersPanel rows={rows()} {...handlers} storageKey={undefined} />);
    expect(built.calls).toBe(1);
    // A click on a layer: a new array of rows where only `selected` differs.
    view.rerender(<LayersPanel rows={rows((row) => ({ ...row, selected: row.id === "title" }))} {...handlers} />);
    expect(built.calls).toBe(1);
    expect(screen.getByRole("treeitem", { name: /Title/ })).toHaveAttribute("aria-selected", "true");
    view.rerender(<LayersPanel rows={rows((row) => ({ ...row, selected: row.id === "logo", visible: row.id !== "about", locked: row.id === "title" }))} {...handlers} />);
    expect(built.calls).toBe(1);
    expect(screen.getByRole("treeitem", { name: /Logo/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("treeitem", { name: /Title/ })).toHaveAttribute("aria-selected", "false");
    // A rename keeps the tree structure and updates the cached item label in place; only a structural move rebuilds.
    view.rerender(<LayersPanel rows={rows((row) => (row.id === "title" ? { ...row, name: "Heading" } : row))} {...handlers} />);
    expect(built.calls).toBe(1);
    expect(screen.getByRole("treeitem", { name: /Heading/ })).toBeInTheDocument();
    view.rerender(<LayersPanel rows={rows((row) => (row.id === "logo" ? { ...row, level: 0 } : row))} {...handlers} />);
    expect(built.calls).toBe(2);
    view.unmount();
  });

  it("on 5 000 rows: renaming 1 layer, collapsing a branch, and scrolling skip unaffected visible rows", () => {
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(5000 * 30);

    built.calls = 0;
    rowRenders.ids = [];
    const list = make5kRows();
    const view = render(<LayersPanel rows={list} {...handlers} storageKey={undefined} />);
    expect(built.calls).toBe(1);
    const initiallyMounted = new Set(rowRenders.ids);
    expect(initiallyMounted.size).toBeGreaterThan(5);
    expect(initiallyMounted.size).toBeLessThan(40);

    // 1. Rename 1 visible row (f0): only f0 re-renders (StrictMode double-invokes that 1 row), tree data is not rebuilt.
    rowRenders.ids = [];
    const renamed = list.slice();
    renamed[0] = { ...renamed[0]!, name: "Hero Frame" };
    view.rerender(<LayersPanel rows={renamed} {...handlers} storageKey={undefined} />);
    expect(built.calls).toBe(1);
    expect([...new Set(rowRenders.ids)]).toEqual(["f0"]);
    expect(screen.getByRole("treeitem", { name: /Hero Frame/ })).toBeInTheDocument();

    // 2. Collapse a branch (f1 at index 20): rows above it (f0 and its visible children) do NOT re-render.
    rowRenders.ids = [];
    view.rerender(<LayersPanel rows={renamed} collapsedIds={["f1"]} {...handlers} storageKey={undefined} />);
    expect(built.calls).toBe(1);
    expect(rowRenders.ids).not.toContain("f0");
    expect(rowRenders.ids).not.toContain("f0_r0");

    // 3. Scroll slightly (90 px = 3 rows): rows that stayed in the viewport do NOT re-render.
    const viewport = screen.getByRole("tree").closest<HTMLElement>("[data-slot=scroll-area-viewport]") ?? screen.getByRole("tree").parentElement!.parentElement!;
    rowRenders.ids = [];
    viewport.scrollTop = 90;
    fireEvent.scroll(viewport);
    expect(built.calls).toBe(1);
    // f0_r5 was already in view before and after a 3-row scroll and must not re-render.
    expect(rowRenders.ids).not.toContain("f0_r5");
    expect(rowRenders.ids).not.toContain("f0_r6");

    view.unmount();
  });
});
