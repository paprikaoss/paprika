import { describe, expect, it } from "vitest";
import {
  History,
  applyOps,
  copyId,
  createDocument,
  parseDocument,
  renderHTML,
  layout,
  lintDocument,
  nodeStyle,
  type Document,
  type FrameNode,
  type PathNode,
  type TextNode,
} from "../src/index.js";

function base(): Document {
  return applyOps(createDocument("T", "d"), [
    {
      op: "create",
      node: {
        type: "frame",
        id: "btn",
        name: "Botão",
        component: true,
        width: 120,
        height: 40,
        radius: 8,
        fill: "#3355ff",
        stroke: { color: "#000000", width: 1 },
        layout: { mode: "row", gap: 4, padding: [8, 12, 8, 12] },
        children: [
          { type: "text", id: "lbl", text: "OK", color: "#ffffff", fontSize: 14, letterSpacing: 1, width: 40, height: 20 },
          { type: "path", id: "ico", d: "M0 0 L10 10", width: 10, height: 10 },
        ],
      },
    },
    { op: "create", node: { type: "frame", id: "i1", instanceOf: "btn", x: 200, y: 0 } },
  ]).doc;
}

const kid = (doc: Document, inst: string, src: string) => doc.nodes[copyId(inst, src)]!;

describe("componentes e instâncias", () => {
  it("instância copia o desenho do componente, com ids derivados e sourceId", () => {
    const doc = base();
    const i1 = doc.nodes.i1 as FrameNode;
    expect(i1.children).toEqual([copyId("i1", "lbl"), copyId("i1", "ico")]);
    expect(i1).toMatchObject({ x: 200, width: 120, height: 40, radius: 8, fill: "#3355ff", layout: { mode: "row", gap: 4 } });
    expect(i1.component).toBeUndefined();
    const lbl = kid(doc, "i1", "lbl") as TextNode;
    expect(lbl).toMatchObject({ type: "text", text: "OK", sourceId: "lbl", parentId: "i1" });
    expect(copyId("i1", "lbl")).toMatch(/^i1-[0-9a-z]{14}$/);
    expect(copyId("i1", "lbl")).toBe(copyId("i1", "lbl"));
    expect(() => parseDocument(JSON.parse(JSON.stringify(doc)))).not.toThrow();
  });

  it("mudança no componente propaga; desfazer volta", () => {
    const h = new History(base());
    h.apply([{ op: "update", id: "lbl", props: { text: "Enviar" } }], "a", "texto");
    expect((kid(h.current, "i1", "lbl") as TextNode).text).toBe("Enviar");
    h.undo();
    expect((kid(h.current, "i1", "lbl") as TextNode).text).toBe("OK");
  });

  it("scale escala geometria, texto, borda, layout e path", () => {
    const doc = applyOps(base(), [{ op: "update", id: "i1", props: { scale: 2 } }]).doc;
    const i1 = doc.nodes.i1 as FrameNode;
    expect(i1).toMatchObject({ width: 240, height: 80, radius: 16, stroke: { width: 2 }, layout: { gap: 8, padding: [16, 24, 16, 24] }, x: 200 });
    expect(kid(doc, "i1", "lbl")).toMatchObject({ fontSize: 28, letterSpacing: 2, width: 80, height: 40, lineHeight: 1.4 });
    const ico = kid(doc, "i1", "ico") as PathNode;
    expect(ico).toMatchObject({ width: 20, height: 20, viewBox: [0, 0, 10, 10], d: "M0 0 L10 10" });
  });

  it("update numa cópia vira override e sobrevive a mudanças no componente", () => {
    const h = new History(base());
    const l = copyId("i1", "lbl");
    h.apply([{ op: "update", id: l, props: { text: "Cancelar", color: "#ff0000" } }], "a", "ov");
    expect((h.current.nodes.i1 as FrameNode).overrides).toEqual({ lbl: { text: "Cancelar", color: "#ff0000" } });
    h.apply([{ op: "update", id: "lbl", props: { fontSize: 20, text: "Outro" } }], "a", "comp");
    expect(kid(h.current, "i1", "lbl")).toMatchObject({ text: "Cancelar", fontSize: 20 });
    h.apply([{ op: "update", id: l, props: { text: null } }], "a", "reset");
    expect((h.current.nodes.i1 as FrameNode).overrides).toEqual({ lbl: { color: "#ff0000" } });
    expect((kid(h.current, "i1", "lbl") as TextNode).text).toBe("Outro");
    h.undo();
    h.undo();
    h.undo();
    expect((h.current.nodes.i1 as FrameNode).overrides).toBeUndefined();
    expect((kid(h.current, "i1", "lbl") as TextNode).text).toBe("OK");
  });

  it("fill da raiz vira override; geometria da raiz é recusada", () => {
    const doc = applyOps(base(), [{ op: "update", id: "i1", props: { fill: "#00aa00", x: 10 } }]).doc;
    expect(doc.nodes.i1).toMatchObject({ fill: "#00aa00", x: 10, overrides: { btn: { fill: "#00aa00" } } });
    const after = applyOps(doc, [{ op: "update", id: "btn", props: { fill: "#111111" } }]).doc;
    expect(after.nodes.i1).toMatchObject({ fill: "#00aa00" });
    expect(() => applyOps(base(), [{ op: "update", id: "i1", props: { width: 10 } }])).toThrow(/come from the component "btn"/);
  });

  it("regras: cópias não se movem, não se apagam, não recebem filhos", () => {
    const doc = base();
    const l = copyId("i1", "lbl");
    expect(() => applyOps(doc, [{ op: "update", id: l, props: { x: 5 } }])).toThrow(/only fill, color, text/);
    expect(() => applyOps(doc, [{ op: "delete", id: l }])).toThrow(/visible: false/);
    expect(() => applyOps(doc, [{ op: "move", id: l, parentId: null }])).toThrow(/a copy inside the instance/);
    expect(() => applyOps(doc, [{ op: "create", parentId: "i1", node: { type: "rect" } }])).toThrow(/is an instance/);
    expect(() => applyOps(doc, [{ op: "move", id: "btn", parentId: "i1" }])).toThrow(/is an instance/);
    expect(() => applyOps(doc, [{ op: "update", id: l, props: { fontSize: 3 } }])).toThrow(/got fontSize/);
    expect(() => applyOps(doc, [{ op: "create", node: { type: "rect", sourceId: "x" } }])).toThrow(/sourceId is generated/);
  });

  it("regras de fim de transação: componente precisa existir e não pode ser instância", () => {
    const doc = base();
    expect(() => applyOps(doc, [{ op: "delete", id: "btn" }])).toThrow(/component "btn" does not exist/);
    expect(() => applyOps(doc, [{ op: "update", id: "btn", props: { component: null } }])).toThrow(/is not a component/);
    expect(() => applyOps(doc, [{ op: "move", id: "i1", parentId: "btn" }])).toThrow(/component cycle: "btn" → "btn"/);
    expect(() => applyOps(doc, [{ op: "update", id: "i1", props: { component: true } }])).toThrow(/cannot be a component/);
    expect(() => applyOps(doc, [{ op: "delete", id: "i1" }, { op: "delete", id: "btn" }])).not.toThrow();
  });

  it("detach deixa frame comum com as mesmas cópias; desfazer volta à instância", () => {
    const h = new History(applyOps(base(), [{ op: "update", id: copyId("i1", "lbl"), props: { text: "X" } }]).doc);
    h.apply([{ op: "detach", ids: ["i1"] }], "a", "detach");
    const i1 = h.current.nodes.i1 as FrameNode;
    expect(i1.instanceOf).toBeUndefined();
    expect(i1.overrides).toBeUndefined();
    const l = kid(h.current, "i1", "lbl") as TextNode;
    expect(l.text).toBe("X");
    expect(l.sourceId).toBeUndefined();
    h.apply([{ op: "update", id: l.id, props: { x: 3 } }], "a", "mover");
    h.undo();
    h.undo();
    expect((h.current.nodes.i1 as FrameNode).instanceOf).toBe("btn");
    expect(kid(h.current, "i1", "lbl")).toMatchObject({ sourceId: "lbl", text: "X" });
  });

  it("apagar e desfazer uma instância restaura as cópias", () => {
    const h = new History(base());
    h.apply([{ op: "delete", id: "i1" }], "a", "del");
    expect(h.current.nodes[copyId("i1", "lbl")]).toBeUndefined();
    h.undo();
    expect(kid(h.current, "i1", "lbl")).toMatchObject({ sourceId: "lbl" });
  });

  it("groups dentro do componente são copiados; instância num group ajusta a caixa", () => {
    const doc = applyOps(base(), [
      { op: "update", id: "btn", props: { layout: null } },
      { op: "update", id: "ico", props: { x: 50, y: 5 } },
      { op: "group", ids: ["lbl", "ico"], id: "g" },
    ]).doc;
    const gc = kid(doc, "i1", "g");
    expect(gc).toMatchObject({ type: "group", sourceId: "g", width: 60, height: 20 });
    expect((doc.nodes.i1 as FrameNode).children).toEqual([copyId("i1", "g")]);
    const wrap = applyOps(doc, [{ op: "group", ids: ["i1"], id: "outer" }, { op: "update", id: "i1", props: { scale: 3 } }]).doc;
    expect(wrap.nodes.outer).toMatchObject({ width: 360, height: 120 });
  });

  it("props de texto, boolean e variante, e slot preenchido pela instância", () => {
    const doc = applyOps(createDocument("T", "d"), [
      {
        op: "create",
        node: {
          type: "frame",
          id: "btn",
          component: true,
          width: 120,
          height: 40,
          componentProps: [
            { name: "label", type: "text", default: "OK" },
            { name: "disabled", type: "boolean", default: false },
            { name: "size", type: "variant", options: ["sm", "md"], default: "md" },
          ],
          children: [
            { type: "text", id: "lbl", text: "OK", width: 40, height: 20, bind: { text: "label" } },
            { type: "ellipse", id: "dot", width: 8, height: 8, bind: { visible: "disabled" } },
            { type: "rect", id: "sm", width: 10, height: 10, bind: { variant: { size: "sm" } } },
            { type: "frame", id: "icon", slot: "icon", width: 16, height: 16, children: [{ type: "rect", id: "ph", width: 4, height: 4 }] },
          ],
        },
      },
      { op: "create", node: { type: "ellipse", id: "gem", width: 12, height: 12, fill: "#00aa00" } },
      {
        op: "create",
        node: {
          type: "frame",
          id: "i1",
          instanceOf: "btn",
          x: 200,
          propValues: { label: "Enviar", disabled: false, size: "md" },
          slots: { icon: ["gem"] },
        },
      },
    ]).doc;
    expect(kid(doc, "i1", "lbl")).toMatchObject({ text: "Enviar" });
    expect(kid(doc, "i1", "dot")).toMatchObject({ visible: false });
    expect(doc.nodes[copyId("i1", "sm")]).toBeUndefined();
    const icon = kid(doc, "i1", "icon") as FrameNode;
    expect(icon.children).toEqual([copyId("i1", "icon/gem")]);
    expect(doc.nodes[copyId("i1", "icon/gem")]).toMatchObject({ type: "ellipse", fill: "#00aa00", sourceId: "icon/gem" });
    expect(doc.nodes[copyId("i1", "ph")]).toBeUndefined();
  });

  it("instância dentro de componente aceita override pelo caminho", () => {
    const doc = applyOps(createDocument("T", "d"), [
      {
        op: "create",
        node: {
          type: "frame",
          id: "btn",
          component: true,
          width: 80,
          height: 32,
          fill: "#3355ff",
          children: [{ type: "text", id: "lbl", text: "OK", width: 20, height: 16 }],
        },
      },
      {
        op: "create",
        node: {
          type: "frame",
          id: "card",
          component: true,
          width: 200,
          height: 80,
          children: [{ type: "frame", id: "btnInst", instanceOf: "btn", x: 8, y: 8 }],
        },
      },
      { op: "create", node: { type: "frame", id: "c1", instanceOf: "card", x: 300, overrides: { "btnInst/lbl": { text: "Salvar" } } } },
    ]).doc;
    const nested = doc.nodes[copyId("c1", "btnInst")] as FrameNode;
    expect(nested.instanceOf).toBe("btn");
    expect(doc.nodes[copyId(nested.id, "lbl")]).toMatchObject({ text: "Salvar", sourceId: "lbl" });
    const h = new History(doc);
    const label = copyId(nested.id, "lbl");
    h.apply([{ op: "update", id: label, props: { text: "Cancelar" } }], "a", "path");
    expect((h.current.nodes.c1 as FrameNode).overrides).toEqual({ "btnInst/lbl": { text: "Cancelar" } });
    expect((h.current.nodes[copyId(copyId("c1", "btnInst"), "lbl")] as TextNode).text).toBe("Cancelar");
  });

  it("renderiza a instância como frame comum", () => {
    const { html } = renderHTML(base(), { rootId: "i1" });
    expect(html).toContain(`data-paprika-id="${copyId("i1", "lbl")}"`);
    expect(html).toContain("OK");
  });

  it("fill dado na raiz da instância na criação vira override do componente", () => {
    const doc = applyOps(base(), [
      { op: "create", node: { type: "frame", id: "i2", instanceOf: "btn", x: 400, fill: "#ff0000" } },
      { op: "create", node: { type: "frame", id: "i3", instanceOf: "btn", x: 600, fill: "#3355ff" } },
    ]).doc;
    expect(doc.nodes.i2).toMatchObject({ fill: "#ff0000", overrides: { btn: { fill: "#ff0000" } } });
    expect(doc.nodes.i3).toMatchObject({ fill: "#3355ff" });
    expect((doc.nodes.i3 as FrameNode).overrides).toBeUndefined();
    const moved = applyOps(doc, [{ op: "update", id: "btn", props: { fill: "#00ff00" } }]).doc;
    expect(moved.nodes.i2).toMatchObject({ fill: "#ff0000" });
    expect(moved.nodes.i3).toMatchObject({ fill: "#00ff00" });
  });

  function variants(extra: Record<string, unknown> = {}): Document {
    return applyOps(createDocument("T", "d"), [
      {
        op: "create",
        node: {
          type: "frame",
          id: "card",
          component: true,
          width: 200,
          height: 100,
          layout: { mode: "column", gap: 0, padding: 0 },
          componentProps: [{ name: "estado", type: "variant", options: ["vazio", "importando", "pronto"], default: "vazio" }],
          children: [
            { type: "rect", id: "v0", width: 200, height: 40, bind: { variant: { estado: "vazio" } } },
            { type: "rect", id: "v1", width: 200, height: 40, bind: { variant: { estado: ["importando", "pronto"] } } },
            { type: "rect", id: "v2", width: 200, height: 40, bind: { variant: { estado: "pronto" } } },
          ],
          ...extra,
        },
      },
      { op: "create", node: { type: "frame", id: "inst", instanceOf: "card", x: 300, propValues: { estado: "pronto" } } },
    ]).doc;
  }

  it("bind.variant aceita lista de opções", () => {
    const doc = variants();
    expect(doc.nodes[copyId("inst", "v0")]).toBeUndefined();
    expect(doc.nodes[copyId("inst", "v1")]).toBeDefined();
    expect(doc.nodes[copyId("inst", "v2")]).toBeDefined();
    const other = applyOps(doc, [{ op: "update", id: "inst", props: { propValues: { estado: "importando" } } }]).doc;
    expect(other.nodes[copyId("inst", "v1")]).toBeDefined();
    expect(other.nodes[copyId("inst", "v2")]).toBeUndefined();
    expect(() =>
      applyOps(doc, [{ op: "update", id: "v1", props: { bind: { variant: { estado: ["pronto", "nada"] } } } }]),
    ).toThrow(/variant bind/);
  });

  it("o componente principal mostra só a variante padrão sem mexer na árvore", () => {
    const doc = variants();
    expect(Object.keys(doc.nodes).filter((k) => ["v0", "v1", "v2"].includes(k))).toEqual(["v0", "v1", "v2"]);
    expect(nodeStyle(doc, doc.nodes.v0!).display).not.toBe("none");
    expect(nodeStyle(doc, doc.nodes.v1!).display).toBe("none");
    expect(nodeStyle(doc, doc.nodes.v2!).display).toBe("none");
    const { html } = renderHTML(doc, { rootId: "card" });
    expect(html).toMatch(/data-paprika-id="v1"[^>]*display:\s*none/);
    const boxes = layout(doc);
    expect(boxes.v0).toMatchObject({ y: 0, height: 40 });
    expect(boxes.v1).toBeUndefined();
    expect(lintDocument(doc).filter((x) => x.rule === "layout-overflow")).toEqual([]);
    expect(nodeStyle(doc, doc.nodes[copyId("inst", "v1")]!).display).not.toBe("none");
  });
});

describe("instance copies on a master edit", () => {
  const seed = (): Document =>
    applyOps(createDocument("T", "d"), [
      {
        op: "create",
        node: {
          type: "frame",
          id: "btn",
          component: true,
          width: 120,
          height: 40,
          componentProps: [{ name: "label", type: "text", default: "OK" }],
          children: [
            { type: "text", id: "lbl", text: "OK", bind: { text: "label" } },
            { type: "frame", id: "icon", slot: "icon", width: 16, height: 16 },
          ],
        },
      },
      {
        op: "create",
        node: {
          type: "frame",
          id: "box",
          x: 300,
          width: 40,
          height: 40,
          children: [{ type: "frame", id: "inner", component: true, width: 20, height: 20, componentProps: [{ name: "tone", type: "text", default: "a" }] }],
        },
      },
      { op: "create", node: { type: "frame", id: "i1", instanceOf: "btn", x: 0, y: 100, slots: { icon: ["box"] } } },
      { op: "create", node: { type: "frame", id: "i2", instanceOf: "btn", x: 0, y: 200 } },
    ] as never).doc;

  it("keeps the copies where they were in the node map", () => {
    const doc = seed();
    const before = Object.keys(doc.nodes);
    const next = applyOps(doc, [{ op: "update", id: "lbl", props: { opacity: 0.5 } }]).doc;
    expect(Object.keys(next.nodes)).toEqual(before);
    expect(next.nodes[copyId("i2", "lbl")]?.opacity).toBe(0.5);
  });

  it("drops componentProps from the copy of a component in slot content", () => {
    const doc = seed();
    const copies = Object.values(doc.nodes).filter((n) => "sourceId" in n && n.sourceId !== undefined);
    expect(copies.length).toBeGreaterThan(0);
    for (const n of copies) expect("componentProps" in n).toBe(false);
  });

  it("scales typed size tokens on scaled instances and re-scales when tokens change (fb#38)", () => {
    const d1 = applyOps(createDocument("T", "d"), [
      { op: "set_tokens", tokens: { "sz.fs": 16, "sz.gap": 8, "sz.pad": 12, "sz.sw": 2, "sz.rad": 6 } },
      { op: "set_tokens", mode: "compact", tokens: { "sz.fs": 12, "sz.gap": 4 } },
      {
        op: "create",
        node: {
          type: "frame",
          id: "badge",
          component: true,
          width: 100,
          height: 40,
          radius: "$sz.rad",
          stroke: { color: "#000", width: "$sz.sw" },
          layout: { mode: "row", gap: "$sz.gap", padding: "$sz.pad" },
          children: [{ type: "text", id: "lbl", text: "Hi", fontSize: "$sz.fs" }],
        },
      },
      { op: "create", node: { type: "frame", id: "big", instanceOf: "badge", scale: 2 } },
      { op: "create", node: { type: "frame", id: "compactBig", instanceOf: "badge", scale: 2, mode: "compact" } },
    ]).doc;

    const big = d1.nodes.big as FrameNode;
    expect(big.width).toBe(200);
    expect(big.height).toBe(80);
    expect(big.radius).toBe(12);
    expect(big.stroke?.width).toBe(4);
    expect(big.layout?.gap).toBe(16);
    expect(big.layout?.padding).toBe(24);
    expect((d1.nodes[copyId("big", "lbl")] as { fontSize: number }).fontSize).toBe(32);

    const compact = d1.nodes.compactBig as FrameNode;
    expect(compact.layout?.gap).toBe(8);
    expect((d1.nodes[copyId("compactBig", "lbl")] as { fontSize: number }).fontSize).toBe(24);

    const d2 = applyOps(d1, [{ op: "set_tokens", tokens: { "sz.fs": 20 } }]).doc;
    expect((d2.nodes[copyId("big", "lbl")] as { fontSize: number }).fontSize).toBe(40);
  });
});
