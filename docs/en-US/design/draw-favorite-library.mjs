#!/usr/bin/env node
// Desenha a prancha "Favoritar biblioteca" (Overview Bibliotecas + filtro, Overview Favoritos com Workspaces + Bibliotecas,
// e diálogo Carregar biblioteca com favoritas ordenadas primeiro) nos temas escuro e claro.
// Uso: node docs/en-US/design/draw-favorite-library.mjs --url http://127.0.0.1:4777/mcp --workspace <id>
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { THEMES, note } from "./board-kit.mjs";

const { url, workspace } = boardArgs("node docs/en-US/design/draw-favorite-library.mjs --url http://127.0.0.1:4777/mcp --workspace <id>");
const PAGE = "Prancha · Favoritar biblioteca";

const STAR_D = "M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z";
const LIB_D = "M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20";

const starIcon = (color, filled, size = 14) => ({
  type: "path",
  name: filled ? "estrela · cheia" : "estrela · vazia",
  width: size,
  height: size,
  viewBox: [0, 0, 24, 24],
  d: STAR_D,
  ...(filled ? { fill: color } : {}),
  stroke: { color, width: 1.8 },
});

const pill = (c, name, text, tone = "neutral") => {
  const fill = tone === "select" ? c.selectSoft : c.surface;
  const color = tone === "select" ? c.select : c.muted;
  return row(name, { h: 22, pad: [0, 8, 0, 8], radius: 999, fill, stroke: { color: c.line, width: 1 } }, [
    T(`${name} · texto`, text, { fontSize: 12, fontWeight: 600, color }),
  ]);
};

const navItem = (c, label, count, active = false) =>
  row(
    `nav · ${label}`,
    {
      w: "fill",
      h: 32,
      gap: 8,
      pad: [0, 10, 0, 10],
      radius: 8,
      ...(active ? { fill: c.selectSoft } : {}),
    },
    [
      T(`nav · ${label} · texto`, label, { width: "fill", fontSize: 13, fontWeight: active ? 600 : 500, color: active ? c.ink : c.muted }),
      T(`nav · ${label} · contagem`, String(count), { fontSize: 12, fontWeight: 600, color: active ? c.ink : c.muted }),
    ],
  );

const sidebar = (c, activeKind, favCount) =>
  col(
    "Barra lateral",
    { w: 204, h: "fill", gap: 4, pad: 12, fill: c.panel, stroke: { color: c.line, width: 1 } },
    [
      navItem(c, "Workspaces", 4, activeKind === "workspaces"),
      navItem(c, "Recentes", 3, activeKind === "recent"),
      navItem(c, "Favoritos", favCount, activeKind === "favorites"),
      navItem(c, "Bibliotecas", 2, activeKind === "libraries"),
      navItem(c, "Arquivados", 1, activeKind === "archived"),
    ],
  );

const segmented = (c, items, active) =>
  row(
    "Filtro",
    { h: 34, gap: 2, pad: 3, radius: 8, fill: c.surface, stroke: { color: c.line, width: 1 } },
    items.map((label) =>
      row(
        `Filtro · ${label}`,
        { h: 28, pad: [0, 12, 0, 12], radius: 6, ...(label === active ? { fill: c.panel, stroke: { color: c.line, width: 1 } } : {}) },
        [T(`Filtro · ${label} · t`, label, { fontSize: 12, fontWeight: label === active ? 600 : 500, color: label === active ? c.ink : c.muted })],
      ),
    ),
  );

const cardBox = (c, { name, badge, meta, detail, favorited, isDark, showMenu = false }) => {
  const starBg = favorited ? (isDark ? "#3A2F14" : "#FFF3CD") : c.panel;
  const starStroke = favorited ? (isDark ? "#FFC233" : "#C48A00") : c.line;
  const starColor = favorited ? (isDark ? "#FFC233" : "#8A6100") : c.muted;

  return col(
    `Card · ${name}`,
    { w: 268, gap: 0, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 }, clip: true },
    [
      col(
        `Card · ${name} · preview`,
        { w: "fill", h: 126, pad: 10, fill: c.canvas, gap: 8 },
        [
          row(
            `Card · ${name} · ações`,
            { w: "fill", gap: 6 },
            [
              row(
                `Card · ${name} · favoritar`,
                { w: 26, h: 26, radius: 7, fill: starBg, stroke: { color: starStroke, width: 1 }, align: "center" },
                [row("pad", { w: "fill", h: "fill", pad: [0, 6, 0, 6] }, [starIcon(starColor, favorited, 13)])],
              ),
              row("spacer", { w: "fill", h: 1 }, []),
              row(
                `Card · ${name} · menu`,
                { h: 26, pad: [0, 8, 0, 8], radius: 7, fill: c.panel, stroke: { color: c.line, width: 1 } },
                [T("dots", "•••", { fontSize: 12, fontWeight: 700, color: c.muted })],
              ),
            ],
          ),
          showMenu
            ? col(
                "Menu aberto",
                { w: 170, pad: 6, gap: 2, radius: 8, fill: c.panel, stroke: { color: c.line, width: 1 } },
                [
                  row("m1", { w: "fill", h: 24, pad: [0, 8, 0, 8] }, [T("m1t", "Abrir", { fontSize: 12, color: c.ink })]),
                  row("m2", { w: "fill", h: 24, pad: [0, 8, 0, 8], radius: 4, fill: c.selectSoft }, [
                    T("m2t", favorited ? "Remover favorito" : "Favoritar", { fontSize: 12, fontWeight: 600, color: c.ink }),
                  ]),
                ],
              )
            : row(
                "mini preview",
                { w: "fill", h: 64, gap: 8, pad: [8, 12, 8, 12], radius: 8, fill: c.surface, stroke: { color: c.line, width: 1 } },
                [
                  row("dot1", { w: 48, h: 24, radius: 6, fill: c.selectSoft }, []),
                  row("dot2", { w: 72, h: 24, radius: 6, fill: c.panel, stroke: { color: c.line, width: 1 } }, []),
                ],
              ),
        ],
      ),
      col(
        `Card · ${name} · rodapé`,
        { w: "fill", gap: 4, pad: 14 },
        [
          row(`Card · ${name} · título`, { w: "fill", gap: 8 }, [
            T(`Card · ${name} · nome`, name, { width: "fill", fontSize: 14, fontWeight: 700, color: c.ink }),
            ...(badge ? [pill(c, `Card · ${name} · pill`, badge.label, badge.tone)] : []),
          ]),
          T(`Card · ${name} · meta`, meta, { width: "fill", fontSize: 12, color: c.muted }),
          ...(detail ? [T(`Card · ${name} · detalhe`, detail, { width: "fill", fontSize: 12, color: c.muted })] : []),
        ],
      ),
    ],
  );
};

function librariesViewFrame(c, isDark) {
  return col(
    `1 · View Bibliotecas (${c.suffix})`,
    { w: 860, gap: 16, pad: 24, fill: c.bg, radius: 14, stroke: { color: c.line, width: 1 } },
    [
      T("t1", "1. View Bibliotecas — estrela no card, item no menu e filtro Todos / Favoritos", { fontSize: 16, fontWeight: 700, color: c.ink }),
      row(
        "shell-lib",
        { w: "fill", h: 360, gap: 0, radius: 12, fill: c.bg, stroke: { color: c.line, width: 1 }, clip: true },
        [
          sidebar(c, "libraries", 2),
          col(
            "main-lib",
            { w: "fill", h: "fill", gap: 18, pad: 24 },
            [
              row("header-lib", { w: "fill", gap: 12 }, [
                col("title-lib", { w: "fill", gap: 4 }, [
                  T("h-lib", "Bibliotecas", { fontSize: 22, fontWeight: 700, color: c.ink }),
                  note(c, "lead-lib", "Componentes para usar em qualquer workspace."),
                ]),
                segmented(c, ["Todos", "Favoritos"], "Todos"),
                row("btn-new", { h: 34, pad: [0, 14, 0, 14], radius: 8, fill: c.select }, [
                  T("btn-new-t", "Nova biblioteca", { fontSize: 12, fontWeight: 700, color: c.onSelect }),
                ]),
              ]),
              row("grid-lib", { w: "fill", gap: 16, align: "start" }, [
                cardBox(c, {
                  name: "Marca Paprika",
                  badge: { label: "v3", tone: "neutral" },
                  meta: "25 componentes",
                  detail: "Carregada em 5 workspaces",
                  favorited: true,
                  isDark,
                  showMenu: true,
                }),
                cardBox(c, {
                  name: "Ícones base",
                  badge: { label: "não publicada", tone: "select" },
                  meta: "12 componentes",
                  detail: "Ainda não carregada",
                  favorited: false,
                  isDark,
                }),
              ]),
            ],
          ),
        ],
      ),
    ],
  );
}

function favoritesViewFrame(c, isDark) {
  return col(
    `2 · View Favoritos (${c.suffix})`,
    { w: 860, gap: 16, pad: 24, fill: c.bg, radius: 14, stroke: { color: c.line, width: 1 } },
    [
      T("t2", "2. View Favoritos — Workspaces e Bibliotecas favoritadas na mesma tela (igual a Arquivados)", { fontSize: 16, fontWeight: 700, color: c.ink }),
      row(
        "shell-fav",
        { w: "fill", h: 520, gap: 0, radius: 12, fill: c.bg, stroke: { color: c.line, width: 1 }, clip: true },
        [
          sidebar(c, "favorites", 2),
          col(
            "main-fav",
            { w: "fill", h: "fill", gap: 16, pad: 24 },
            [
              row("header-fav", { w: "fill", gap: 12 }, [
                col("title-fav", { w: "fill", gap: 4 }, [
                  T("h-fav", "Favoritos", { fontSize: 22, fontWeight: 700, color: c.ink }),
                  note(c, "lead-fav", "1 workspace favorito. 1 biblioteca favorita."),
                ]),
                segmented(c, ["Todos", "Favoritos", "Arquivados"], "Favoritos"),
              ]),
              col("sec-ws", { w: "fill", gap: 8 }, [
                T("sec-ws-h", "WORKSPACES", { fontSize: 12, fontWeight: 700, color: c.muted, letterSpacing: 0.6 }),
                cardBox(c, { name: "Landing v2", meta: "128 nós · há 5 min", favorited: true, isDark }),
              ]),
              col("sec-lib", { w: "fill", gap: 8 }, [
                T("sec-lib-h", "BIBLIOTECAS", { fontSize: 12, fontWeight: 700, color: c.muted, letterSpacing: 0.6 }),
                cardBox(c, {
                  name: "Marca Paprika",
                  badge: { label: "v3", tone: "neutral" },
                  meta: "25 componentes",
                  detail: "Carregada em 5 workspaces",
                  favorited: true,
                  isDark,
                }),
              ]),
            ],
          ),
        ],
      ),
    ],
  );
}

function loadDialogFrame(c, isDark) {
  const starColor = isDark ? "#FFC233" : "#8A6100";
  const dialogRow = (name, version, detail, favorited, checked = false) =>
    col(
      `row · ${name}`,
      { w: "fill", gap: 3, pad: [8, 10, 8, 10], radius: 8, ...(checked ? { fill: c.selectSoft } : {}) },
      [
        row(`row-top · ${name}`, { w: "fill", gap: 8 }, [
          row("chk", { w: 16, h: 16, radius: 4, fill: checked ? c.select : c.surface, stroke: { color: checked ? c.select : c.line, width: 1 } }, []),
          T(`name · ${name}`, `${name} · v${version}`, { width: "fill", fontSize: 13, fontWeight: 600, color: c.ink }),
          ...(favorited ? [starIcon(starColor, true, 13)] : []),
        ]),
        row(`row-sub · ${name}`, { w: "fill", pad: [0, 0, 0, 24] }, [T(`det · ${name}`, detail, { fontSize: 12, color: c.muted })]),
      ],
    );

  return col(
    `3 · Carregar biblioteca (${c.suffix})`,
    { w: 500, gap: 16, pad: 24, fill: c.bg, radius: 14, stroke: { color: c.line, width: 1 } },
    [
      T("t3", "3. Diálogo Carregar biblioteca — favoritas primeiro", { fontSize: 16, fontWeight: 700, color: c.ink }),
      col(
        "dialog",
        { w: "fill", gap: 12, pad: 20, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } },
        [
          T("dlg-title", "Carregar biblioteca", { fontSize: 16, fontWeight: 700, color: c.ink }),
          row("dlg-search", { w: "fill", h: 34, pad: [0, 10, 0, 10], radius: 8, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
            T("dlg-ph", "Buscar bibliotecas…", { fontSize: 13, color: c.muted }),
          ]),
          col("dlg-list", { w: "fill", gap: 4 }, [
            dialogRow("Marca Paprika", 3, "25 componentes", true, true),
            dialogRow("UI Kit Mobile", 2, "40 componentes", true, false),
            dialogRow("Ícones legados", 1, "18 componentes", false, false),
          ]),
          row("dlg-footer", { w: "fill", gap: 8 }, [
            row("sp", { w: "fill", h: 1 }, []),
            row("btn-c", { h: 32, pad: [0, 12, 0, 12], radius: 8, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
              T("btn-ct", "Cancelar", { fontSize: 12, fontWeight: 600, color: c.ink }),
            ]),
            row("btn-ok", { h: 32, pad: [0, 14, 0, 14], radius: 8, fill: c.select }, [
              T("btn-okt", "Carregar", { fontSize: 12, fontWeight: 700, color: c.onSelect }),
            ]),
          ]),
        ],
      ),
    ],
  );
}

const sheet = (key) => {
  const c = THEMES[key];
  const isDark = key === "dark";
  return {
    key,
    label: `Prancha Favoritar biblioteca (${c.suffix})`,
    tree: col(
      `Favoritar biblioteca · ${c.suffix}`,
      { w: "hug", gap: 24, pad: 32, fill: c.canvas, radius: 16 },
      [
        row("linha-topo", { gap: 24, align: "start" }, [librariesViewFrame(c, isDark), loadDialogFrame(c, isDark)]),
        favoritesViewFrame(c, isDark),
      ],
    ),
  };
};

const { call, close } = await connectBoard("draw-favorite-library", url, workspace);
try {
  const { roots } = await redrawBoardPage(call, PAGE, [sheet("dark"), sheet("light")]);
  await saveBoardShots(call, "favorite-library", roots, (r) => `${r.key}.png`);
  for (const r of roots) {
    const lint = await call("lint_design", { rootId: r.id, issues: false });
    console.log(`lint ${r.key}:`, textOf(lint));
  }
} finally {
  await close();
}
