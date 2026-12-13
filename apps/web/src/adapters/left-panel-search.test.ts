import { applyOps, type Document, type Op } from "@paprika/core";
import { describe, expect, it } from "vitest";
import { createLayerRowsCache, deriveLayerRows } from "./layer-rows";
import {
  filterLayerRows,
  filterPages,
  findCrossPageLayerMatches,
  matchesDesignSystem,
  normalizeSearchText,
} from "./left-panel-search";

const blankDoc = (id: string): Document => ({ format: "paprika/1", id, name: id, tokens: {}, rootIds: [], nodes: {} });

function makeDoc() {
  const ops: Op[] = [
    { op: "create", parentId: null, node: { id: "p1", type: "page", name: "Login · mobile", children: [] } },
    { op: "create", parentId: null, node: { id: "p2", type: "page", name: "Login · recuperar senha", children: [] } },
    { op: "create", parentId: null, node: { id: "p3", type: "page", name: "Checkout", children: [] } },
    {
      op: "create",
      parentId: "p1",
      node: { id: "f-root", type: "frame", name: "Tela inicial", x: 0, y: 0, width: 390, height: 844, children: [] },
    },
    {
      op: "create",
      parentId: "f-root",
      node: { id: "f-form", type: "frame", name: "Formulário", x: 16, y: 80, width: 358, height: 300, children: [] },
    },
    {
      op: "create",
      parentId: "f-form",
      node: {
        id: "t-title",
        type: "text",
        name: "Cabeçalho",
        text: "Digite suas credenciais para entrar no login da conta",
        x: 0,
        y: 0,
        width: 300,
        height: 32,
      },
    },
    {
      op: "create",
      parentId: "f-form",
      node: {
        id: "c-btn",
        type: "frame",
        name: "Botão entrar",
        component: true,
        x: 0,
        y: 48,
        width: 200,
        height: 44,
        children: [],
      },
    },
    {
      op: "create",
      parentId: "f-root",
      node: { id: "r-bg", type: "rect", name: "Fundo", x: 0, y: 0, width: 390, height: 844 },
    },
    {
      op: "create",
      parentId: "p3",
      node: { id: "f-inv", type: "frame", name: "Card fatura", x: 0, y: 0, width: 320, height: 180, children: [] },
    },
    {
      op: "create",
      parentId: "f-inv",
      node: { id: "t-inv", type: "text", name: "Ação", text: "Baixar fatura PDF", x: 0, y: 0, width: 200, height: 24 },
    },
  ];
  return applyOps(blankDoc("ws-search"), ops).doc;
}

describe("left-panel-search adapter", () => {
  it("normalizes accents, casing, and outer whitespace", () => {
    expect(normalizeSearchText("  Formulário · Botão  ")).toBe("formulario · botao");
  });

  it("filters pages by accent-insensitive substring and preserves reference when empty", () => {
    const pages = [
      { id: "p1", name: "Design system" },
      { id: "p2", name: "Login · recuperar senha" },
      { id: "p3", name: "Configurações" },
    ];
    expect(filterPages(pages, "   ")).toBe(pages);
    expect(filterPages(pages, "configuracoes").map((p) => p.id)).toEqual(["p3"]);
    expect(filterPages(pages, "LOGIN").map((p) => p.id)).toEqual(["p2"]);
    expect(matchesDesignSystem("design", "Design system")).toBe(true);
    expect(matchesDesignSystem("sistema", "Design system")).toBe(true);
    expect(matchesDesignSystem("checkout", "Design system")).toBe(false);
  });

  it("filters layers by name, node type (EN and pt-BR), and full text content while preserving dimmed ancestors", () => {
    const doc = makeDoc();
    const rows = deriveLayerRows(createLayerRowsCache(), doc, "p1", new Set(), new Map());

    // Empty query returns the exact same rows reference with zero allocations.
    const idle = filterLayerRows(doc, rows, "");
    expect(idle.active).toBe(false);
    expect(idle.rows).toBe(rows);
    expect(idle.expandedIds).toHaveLength(0);

    // Match by full text content beyond the 24-char label truncation.
    const byText = filterLayerRows(doc, rows, "login da conta");
    expect(byText.active).toBe(true);
    expect(byText.matchedCount).toBe(1);
    expect(byText.firstMatchId).toBe("t-title");
    expect(byText.rows.map((r) => ({ id: r.id, dimmed: !!r.dimmed }))).toEqual([
      { id: "f-root", dimmed: true },
      { id: "f-form", dimmed: true },
      { id: "t-title", dimmed: false },
    ]);
    expect(byText.expandedIds).toEqual(["f-root", "f-form"]);

    // Match by node kind in pt-BR ("componente") and EN ("rect").
    const byKindPt = filterLayerRows(doc, rows, "componente");
    expect(byKindPt.matchedCount).toBe(1);
    expect(byKindPt.firstMatchId).toBe("c-btn");

    const byKindEn = filterLayerRows(doc, rows, "rect");
    expect(byKindEn.matchedCount).toBe(1);
    expect(byKindEn.firstMatchId).toBe("r-bg");
  });

  it("finds matching layers on other loaded pages", () => {
    const doc = makeDoc();
    const res = findCrossPageLayerMatches(doc, "p1", "fatura");
    expect(res.total).toBe(2);
    expect(res.items).toEqual([
      { id: "f-inv", name: "Card fatura", kind: "frame", pageId: "p3", pageName: "Checkout" },
      { id: "t-inv", name: "Ação", kind: "text", pageId: "p3", pageName: "Checkout" },
    ]);
    expect(findCrossPageLayerMatches(doc, "p3", "fatura").total).toBe(0);
  });

  it("filters a 2,000-node worst-case tree within a single 16 ms frame budget", () => {
    const ops: Op[] = [{ op: "create", parentId: null, node: { id: "p1", type: "page", name: "Huge", children: [] } }];
    for (let g = 0; g < 20; g += 1) {
      const fid = `f-${g}`;
      ops.push({ op: "create", parentId: "p1", node: { id: fid, type: "frame", name: `Section ${g}`, x: 0, y: g * 100, width: 400, height: 80, children: [] } });
      for (let i = 0; i < 99; i += 1) {
        const nid = `n-${g}-${i}`;
        ops.push({
          op: "create",
          parentId: fid,
          node:
            i % 10 === 0
              ? { id: nid, type: "text", name: `Label ${g}-${i}`, text: i === 50 && g === 17 ? "Target invoice total" : `Paragraph ${i}`, x: 0, y: 0, width: 100, height: 20 }
              : { id: nid, type: "rect", name: `Box ${g}-${i}`, x: 0, y: 0, width: 40, height: 40 },
        });
      }
    }
    const { doc } = applyOps(blankDoc("ws-2k"), ops);
    const rows = deriveLayerRows(createLayerRowsCache(), doc, "p1", new Set(), new Map());
    expect(rows.length).toBe(2000);

    // Warm up JIT once, then measure median of 5 runs.
    filterLayerRows(doc, rows, "target invoice");
    const times: number[] = [];
    let out = filterLayerRows(doc, rows, "target invoice");
    for (let r = 0; r < 5; r += 1) {
      const t0 = performance.now();
      out = filterLayerRows(doc, rows, "target invoice");
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const medianMs = times[2]!;
    expect(out.matchedCount).toBe(1);
    expect(out.firstMatchId).toBe("n-17-50");
    expect(out.expandedIds).toEqual(["f-17"]);
    expect(medianMs).toBeLessThan(16);
  });
});
