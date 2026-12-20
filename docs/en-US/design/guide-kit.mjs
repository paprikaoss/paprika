// Peças das pranchas desenhadas com os componentes do guia "Interface · marca (nov/2026)": temas escuro e claro,
// instâncias por chave do guia, diálogo com X de fechar (novo), linha chave-valor, cabeçalho da prancha com a fileira de
// cenários, e o fim comum (lint de todas as raízes + PNGs). Só define funções: importar este arquivo não desenha nada.
import { readFileSync } from "node:fs";
import { ensureWordmarkComponent, WORDMARK_COMPONENT_IDS, wordmarkComponentSpec, wordmarkInstance } from "../../../scripts/brand/trio-pixel.mjs";
import { col, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";

export { ensureWordmarkComponent, WORDMARK_COMPONENT_IDS, wordmarkComponentSpec, wordmarkInstance };

export const THEMES = {
  dark: { suffix: "escuro", bg: "#141827", panel: "#191E2F", tile: "#1E2336", line: "#2C3350", ink: "#EEF0F7", muted: "#9AA3BF", sel: "#4CC7D8", code: "#10131F", link: "#4CC7D8", shadow: "rgba(0,0,0,0.45)" },
  light: { suffix: "claro", bg: "#FBF4E6", panel: "#F6EDDC", tile: "#FFFFFF", line: "#EADFC9", ink: "#2A1A14", muted: "#6B5A50", sel: "#177A87", code: "#F4EBDA", link: "#0F5F6A", shadow: "rgba(42,26,20,0.16)" },
};

/** Lê o export do guia (`PAPRIKA_GUIDE_EXPORT`) e confere que ele tem as chaves `lib` (biblioteca) e `p7` (página 07). */
export function guideKit(lib, p7) {
  const guidePath = process.env.PAPRIKA_GUIDE_EXPORT;
  if (!guidePath) {
    console.error("PAPRIKA_GUIDE_EXPORT é obrigatório (export do guia .paprika.json)");
    process.exit(2);
  }
  const guide = JSON.parse(readFileSync(guidePath, "utf8")).nodes;
  const dark = (c) => c.suffix !== "claro";
  const compId = (isDark, key) => (lib.includes(key) ? `lib-${isDark ? "d" : "l"}-${key}` : `${isDark ? "p7d" : "p7l"}-${key}`);
  for (const key of [...lib, ...p7])
    for (const isDark of [true, false]) if (!guide[compId(isDark, key)]) throw new Error(`o export do guia não tem ${compId(isDark, key)}`);

  const inst = (c, key, name, props, extra = {}) => ({ type: "frame", name, instanceOf: compId(dark(c), key), ...(props ? { propValues: props } : {}), ...extra });
  const note = (c, name, text, o = {}) => T(name, text, { width: "fill", fontSize: 12, lineHeight: 1.45, color: c.muted, ...o });
  const hr = (c, name) => ({ type: "rect", name, width: "fill", height: 1, fill: c.line });
  const button = (c, name, rotulo, estilo = "primario") => inst(c, "botao", name, { estilo, rotulo });
  const closeButton = (c, name) => ({
    type: "frame", name: `${name} (novo: ícone X)`, width: 32, height: 32, radius: 8,
    layout: { mode: "row", gap: 0, padding: 7, align: "center", justify: "center", wrap: false },
    children: [{ type: "path", name: `${name} · X`, width: 18, height: 18, viewBox: [0, 0, 24, 24], d: "M18 6 L6 18 M6 6 L18 18", stroke: { color: c.muted, width: 2 } }],
  });
  const dialog = (c, name, title, body, actions) =>
    col(name, { w: 440, gap: 16, pad: 24, fill: c.tile, radius: 12, stroke: { color: c.line, width: 1 }, shadow: { x: 0, y: 12, blur: 32, color: c.shadow } }, [
      row(`${name} · topo`, { w: "fill", gap: 8 }, [T(`${name} · título`, title, { fontSize: 17, fontWeight: 700, color: c.ink, width: "fill" }), closeButton(c, `${name} · Fechar`)]),
      ...body,
      row(`${name} · ações`, { w: "fill", gap: 8 }, [{ type: "frame", name: `${name} · ações · espaço`, width: "fill", height: 1 }, ...actions]),
    ]);
  const kv = (c, name, k, v, size = 13) =>
    row(name, { w: "fill", gap: 8 }, [T(`${name} · chave`, k, { width: 120, fontSize: size, color: c.muted }), T(`${name} · valor`, v, { width: "fill", fontSize: size, fontWeight: 600, color: c.ink })]);

  /** Raiz da prancha: rótulo, título e texto do cabeçalho, depois os cenários lado a lado (título, texto e nó de cada um);
   * uma lista de listas desenha uma fileira de cenários por lista. */
  const board = (c, { page, label, title, text }, scenarios) =>
    col(`${page} · ${c.suffix}`, { w: "hug", gap: 28, pad: 48, fill: c.bg }, [
      col("Cabeçalho", { w: 1400, gap: 8 }, [
        T("Cabeçalho · rótulo", `${label} · ${c.suffix.toUpperCase()}`, { fontSize: 12, fontWeight: 700, color: c.sel, letterSpacing: 1 }),
        T("Cabeçalho · título", title, { fontSize: 28, fontWeight: 700, color: c.ink }),
        note(c, "Cabeçalho · texto", text),
      ]),
      ...(Array.isArray(scenarios[0])
        ? [col("Cenários", { gap: 56 }, scenarios.map((list, r) =>
            row(`Cenários · linha ${r + 1}`, { gap: 40, align: "start" }, list.map((s) => scenario(c, s, scenarios.flat().indexOf(s)))),
          ))]
        : [row("Cenários", { gap: 40, align: "start" }, scenarios.map((s, i) => scenario(c, s, i)))]),
    ]);
  /** Um cenário: título, texto e nó; `w` muda a largura da coluna (padrão 440). */
  const scenario = (c, s, i) =>
    col(`Cenário ${i + 1}`, { w: s.w ?? 440, gap: 12 }, [
      T(`Cenário ${i + 1} · título`, s.title, { fontSize: 14, fontWeight: 700, color: c.ink, width: "fill" }),
      note(c, `Cenário ${i + 1} · texto`, s.text),
      s.node,
    ]);

  const wordmarkInst = (c, name = "Paprika · letreiro", opts = {}) =>
    wordmarkInstance(WORDMARK_COMPONENT_IDS[dark(c) ? "dark" : "light"], { name, ...opts });

  return { guide, dark, compId, inst, wordmarkInst, note, hr, button, closeButton, dialog, kv, board };
}

/** Redesenha a página com uma raiz por tema, linta todas as raízes e, com `png`, salva `<file>-<sufixo>.png`. */
export async function drawBoard(call, { page, ticket, png, file }, themes, boardOf) {
  const { pageId, roots } = await redrawBoardPage(call, page, themes.map((c) => ({ tree: boardOf(c), label: `${page} ${c.suffix}`, suffix: c.suffix })));
  console.log(textOf(await call("lint_design", { rootIds: roots.map((r) => r.id) })).slice(0, 3000));
  if (png === "sim") await saveBoardShots(call, ticket, roots, (r) => `${file}-${r.suffix}.png`);
  console.log(JSON.stringify({ pageId, roots }));
}
