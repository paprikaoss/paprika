#!/usr/bin/env node
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { THEMES } from "./board-kit.mjs";

const args = boardArgs("draw-empty-states.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard("empty-states", args.url, args.workspace);

const ACCENT = {
  dark: { action: "#CC3A27", field: "#686E84", red: "#EE4A35", glow: "#FF9A7C", yellow: "#FFC233", green: "#3FA75B", select: "#4CC7D8" },
  light: { action: "#C4321F", field: "#978A7B", red: "#E23B2E", glow: "#FF9A7C", yellow: "#F4B41A", green: "#2E8B4A", select: "#1FA3B5" },
};

const px = (name, x, y, s, fill, radius = 3) => ({
  type: "rect",
  name,
  x,
  y,
  width: s,
  height: s,
  radius,
  fill,
});

function illustration(c, a, name, kind, scale = 1) {
  const w = Math.round(160 * scale);
  const h = Math.round(120 * scale);
  const s = (n) => Math.round(n * scale);
  const dashed = {
    type: "rect",
    name: `${name} · frame`,
    x: s(32),
    y: s(20),
    width: s(96),
    height: s(72),
    radius: s(8),
    fill: c.surface,
    stroke: { color: a.field, width: 1.5, dash: [6, 4] },
  };
  const accents = [
    px(`${name} · y`, s(136), s(10), s(10), a.yellow, 2.5),
    px(`${name} · g`, s(146), s(28), s(8), a.green, 2),
    px(`${name} · b`, s(16), s(96), s(8), a.select, 2),
  ];
  let motif = [];
  if (kind === "first-use") {
    motif = [
      px(`${name} · p1`, s(73), s(31), s(14), a.red),
      px(`${name} · p2`, s(55), s(49), s(14), a.red),
      px(`${name} · p3`, s(73), s(49), s(14), a.glow),
      px(`${name} · p4`, s(91), s(49), s(14), a.red),
      px(`${name} · p5`, s(73), s(67), s(14), a.red),
    ];
  } else if (kind === "favorites") {
    motif = [
      {
        type: "path",
        name: `${name} · star`,
        x: s(60),
        y: s(36),
        width: s(40),
        height: s(40),
        viewBox: [0, 0, 24, 24],
        d: "M12 2.5 L14.9 8.4 L21.4 9.3 L16.7 13.9 L17.8 20.4 L12 17.3 L6.2 20.4 L7.3 13.9 L2.6 9.3 L9.1 8.4 Z",
        fill: a.yellow,
      },
    ];
  } else if (kind === "archived") {
    motif = [
      {
        type: "rect",
        name: `${name} · lid`,
        x: s(56),
        y: s(38),
        width: s(48),
        height: s(10),
        radius: 3,
        fill: a.field,
      },
      {
        type: "rect",
        name: `${name} · box`,
        x: s(60),
        y: s(51),
        width: s(40),
        height: s(25),
        radius: 4,
        fill: c.panel,
        stroke: { color: a.field, width: 1.5 },
      },
      {
        type: "rect",
        name: `${name} · slot`,
        x: s(73),
        y: s(59),
        width: s(14),
        height: s(4),
        radius: 2,
        fill: a.field,
      },
    ];
  } else if (kind === "recent") {
    motif = [
      {
        type: "ellipse",
        name: `${name} · dial`,
        x: s(62),
        y: s(38),
        width: s(36),
        height: s(36),
        fill: c.selectSoft,
        stroke: { color: a.select, width: 2 },
      },
      {
        type: "path",
        name: `${name} · hands`,
        x: s(70),
        y: s(46),
        width: s(20),
        height: s(20),
        viewBox: [0, 0, 24, 24],
        d: "M12 6 V12 L16 14.5",
        stroke: { color: a.select, width: 2.4 },
        strokeCap: "round",
        strokeJoin: "round",
      },
    ];
  } else {
    motif = [
      { type: "rect", name: `${name} · b1`, x: s(52), y: s(42), width: s(56), height: s(7), radius: 3, fill: a.field },
      { type: "rect", name: `${name} · b2`, x: s(52), y: s(54), width: s(42), height: s(7), radius: 3, fill: a.field },
      { type: "rect", name: `${name} · b3`, x: s(52), y: s(66), width: s(28), height: s(7), radius: 3, fill: a.field },
    ];
  }
  return {
    type: "frame",
    name,
    width: w,
    height: h,
    children: [dashed, ...motif, ...accents],
  };
}

function emptyStateBox(c, a, name, { kind, title, description, cta, size = "md" }) {
  const sm = size === "sm";
  const children = [
    illustration(c, a, `${name} · ilus`, kind, sm ? 0.6 : 1),
    T(`${name} · titulo`, title, { fontSize: sm ? 13 : 14, fontWeight: 600, color: c.ink, textAlign: "center" }),
  ];
  if (description) {
    children.push(
      T(`${name} · desc`, description, {
        width: 420,
        fontSize: sm ? 12 : 13,
        lineHeight: 1.45,
        color: c.muted,
        textAlign: "center",
      }),
    );
  }
  if (cta) {
    children.push(
      row(`${name} · cta`, { h: 36, pad: [0, 16, 0, 16], radius: 8, fill: a.action, align: "center" }, [
        T(`${name} · cta-txt`, cta, { fontSize: 13, fontWeight: 600, color: "#FFFFFF" }),
      ]),
    );
  }
  return col(
    name,
    {
      w: "fill",
      gap: sm ? 10 : 14,
      pad: sm ? [24, 20, 24, 20] : [32, 24, 32, 24],
      radius: sm ? 8 : 12,
      fill: c.bg,
      stroke: { color: c.line, width: 1 },
      align: "center",
    },
    children,
  );
}

function sidebar(c, name, active) {
  const items = ["Workspaces", "Recentes", "Favoritos", "Bibliotecas", "Arquivados"];
  return col(
    name,
    { w: 224, h: "fill", gap: 4, pad: [16, 12, 16, 12], fill: c.panel, stroke: { color: c.line, width: 1 } },
    items.map((label) =>
      row(
        `${name} · ${label}`,
        {
          w: "fill",
          h: 34,
          pad: [0, 10, 0, 10],
          radius: 8,
          fill: label === active ? c.surface : undefined,
        },
        [T(`${name} · ${label} · t`, label, { fontSize: 13, fontWeight: label === active ? 600 : 500, color: label === active ? c.ink : c.muted })],
      ),
    ),
  );
}

function segmented(c, name, active) {
  const items = ["Todos", "Favoritos", "Arquivados"];
  return row(
    name,
    { h: 34, gap: 2, pad: 3, radius: 9, fill: c.panel, stroke: { color: c.line, width: 1 } },
    items.map((label) =>
      row(
        `${name} · ${label}`,
        {
          h: 26,
          pad: [0, 12, 0, 12],
          radius: 6,
          fill: label === active ? c.surface : undefined,
          stroke: label === active ? { color: c.line, width: 1 } : undefined,
        },
        [T(`${name} · ${label} · t`, label, { fontSize: 12, fontWeight: 600, color: label === active ? c.ink : c.muted })],
      ),
    ),
  );
}

function screenShell(themeKey, name, activeNav, headerTitle, headerRight, body) {
  const c = THEMES[themeKey];
  return row(
    name,
    { w: 1120, h: 460, fill: c.bg, stroke: { color: c.line, width: 1 }, radius: 14, clip: true, align: "stretch" },
    [
      sidebar(c, `${name} · nav`, activeNav),
      col(`${name} · main`, { w: "fill", h: "fill", gap: 24, pad: [28, 40, 28, 40] }, [
        row(`${name} · head`, { w: "fill", gap: 16, align: "center" }, [
          T(`${name} · h1`, headerTitle, { width: "fill", fontSize: 28, fontWeight: 700, color: c.ink }),
          ...(headerRight ? [headerRight] : []),
        ]),
        body,
      ]),
    ],
  );
}

const dark = THEMES.dark;
const darkA = ACCENT.dark;
const light = THEMES.light;
const lightA = ACCENT.light;

const boards = [
  {
    key: "overview-favorites-dark",
    label: "Visão geral · Favoritos e Arquivados (escuro, largura total + mesmo EmptyState)",
    tree: col("Visão geral · Favoritos e Arquivados (escuro)", { w: 1200, gap: 28, pad: 40, fill: dark.canvas }, [
      T("titulo-dark", "Estados vazios consistentes — largura total, mesmo EmptyState, sem CTA quando desnecessário", {
        fontSize: 18,
        fontWeight: 700,
        color: dark.ink,
      }),
      screenShell(
        "dark",
        "Favoritos · vazio",
        "Favoritos",
        "Favoritos",
        segmented(dark, "fav-seg", "Favoritos"),
        emptyStateBox(dark, darkA, "fav-empty", {
          kind: "favorites",
          title: "Nenhum workspace favorito ainda.",
          description: "Clique na estrela de um card ou escolha Favoritar no menu para mantê-lo aqui.",
        }),
      ),
      screenShell(
        "dark",
        "Arquivados · vazio",
        "Arquivados",
        "Arquivados",
        segmented(dark, "arq-seg", "Arquivados"),
        emptyStateBox(dark, darkA, "arq-empty", {
          kind: "archived",
          title: "Nenhum workspace arquivado.",
          description: "Workspaces e bibliotecas arquivados aparecem aqui para restaurar ou excluir depois.",
        }),
      ),
    ]),
  },
  {
    key: "variants-light",
    label: "Catálogo de estados vazios · md com CTA, md sem CTA, sm compacto (claro)",
    tree: col("Catálogo de estados vazios (claro)", { w: 1200, gap: 24, pad: 40, fill: light.canvas }, [
      T("titulo-light", "Variantes do mesmo EmptyState — Bibliotecas (com CTA), Recentes (sem CTA), Lista interna compacta (size=sm)", {
        fontSize: 18,
        fontWeight: 700,
        color: light.ink,
      }),
      emptyStateBox(light, lightA, "lib-empty", {
        kind: "first-use",
        title: "Nenhuma biblioteca ainda. Crie uma para compartilhar componentes entre workspaces.",
        cta: "Nova biblioteca",
      }),
      emptyStateBox(light, lightA, "recent-empty", {
        kind: "recent",
        title: "Nenhum workspace aberto recentemente.",
        description: "Abra qualquer workspace para vê-lo listado aqui na ordem em que você abriu.",
      }),
      col("card-nested", { w: "fill", gap: 12, pad: 20, radius: 12, fill: light.panel, stroke: { color: light.line, width: 1 } }, [
        T("card-nested · h", "Listas internas / Configurações / Diálogos (EmptyState size=\"sm\")", {
          fontSize: 14,
          fontWeight: 700,
          color: light.ink,
        }),
        emptyStateBox(light, lightA, "nested-empty", {
          kind: "empty",
          size: "sm",
          title: "Você não bloqueou nada.",
        }),
      ]),
    ]),
  },
];

const { roots } = await redrawBoardPage(call, "Estados vazios · consistência", boards);
for (const r of roots) {
  const lint = await call("lint_design", { rootId: r.id, issues: false });
  console.log(r.key, "lint:", textOf(lint).slice(0, 300));
}
if (args.png === "sim") {
  await saveBoardShots(call, "empty-states-consistency", roots, (r) => `${r.key}.png`);
}
await close();
