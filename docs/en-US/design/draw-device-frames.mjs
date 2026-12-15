#!/usr/bin/env node
// Pranchas "PAP-A-107 — Presets de tela e molduras/aros de dispositivo (Desktop, Notebook, Mobile)":
// (1) Molduras genéricas originais do Paprika ao redor de frames no canvas (Mobile iOS/Android com guias de
//     área segura e ilha/câmera, Notebook com tampa/dobradiça/base, Desktop com moldura/pedestal);
// (2) Controles no inspetor do Frame: seletor de Preset de tela (Mobile, Tablet, Notebook, Desktop) + botão
//     retrato/paisagem + seletor de Aro/Moldura + switch de guias de área segura;
// (3) Presets no MCP (`preset` em `create_nodes` + `deviceFrame` aditivo em `FrameNode`), camada decorativa
//     fora do conteúdo (excluída do export de código, opcional em imagem/demo).
//
// Uso:
//   node docs/en-US/design/draw-device-frames.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { note, THEMES } from "./board-kit.mjs";

const TICKET = "PAP-A-107";
const PAGE = "Presets e molduras de dispositivo (PAP-A-107)";
const args = boardArgs("draw-device-frames.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard(TICKET, args.url, args.workspace);

const PALETTE = {
  dark: {
    canvas: "#0F1220",
    frame: "#1A1F31",
    screen: "#151929",
    bezel: "#23293F",
    bezelEdge: "#3C4669",
    bezelBase: "#2B324D",
    select: "#4CC7D8",
    selectSoft: "#274456",
    selectSoftInk: "#4CC7D8",
    safe: "#EE4A35",
    safeInk: "#FF8577",
    fieldBg: "#141827",
    fieldBorder: "#686E84",
    card: "#242B42",
  },
  light: {
    canvas: "#F1E8D5",
    frame: "#FFFFFF",
    screen: "#FAF7F0",
    bezel: "#2A2422",
    bezelEdge: "#4A403C",
    bezelBase: "#3A3330",
    select: "#1FA3B5",
    selectSoft: "#E0F2F5",
    selectSoftInk: "#167683",
    safe: "#E23B2E",
    safeInk: "#B52418",
    fieldBg: "#FBF4E6",
    fieldBorder: "#978A7B",
    card: "#F6EEDF",
  },
};

const txt = (text, size, color, opts = {}) =>
  T(opts.name ?? text.slice(0, 28), text, {
    fontSize: size,
    color,
    fontWeight: opts.weight ?? 400,
    lineHeight: opts.lh ?? 1.35,
    ...(opts.w !== undefined ? { width: opts.w } : {}),
    ...(opts.grow !== undefined ? { layoutGrow: opts.grow } : {}),
    ...(opts.align !== undefined ? { textAlign: opts.align } : {}),
  });

const abs = (name, x, y, w, h, o = {}) => ({
  type: "frame",
  name,
  x,
  y,
  width: w,
  height: h,
  layout: { mode: "none" },
  ...o,
});

const absTxt = (name, text, x, y, o = {}) => ({
  type: "text",
  name,
  text,
  x,
  y,
  fontFamily: "Inter",
  fontSize: 12,
  ...o,
});

// Mini-conteúdo de app dentro da tela para demonstrar que a moldura fica FORA do conteúdo
function miniScreenContent(t, p, name, w, h, mobile = false) {
  const kids = [];
  if (mobile) {
    kids.push(abs(`${name} hdr`, 10, 28, w - 20, 22, { fill: p.card, radius: 6 }));
    kids.push(abs(`${name} c1`, 10, 58, w - 20, 44, { fill: p.selectSoft, radius: 8 }));
    kids.push(abs(`${name} c2`, 10, 110, w - 20, 32, { fill: p.card, radius: 6 }));
    kids.push(abs(`${name} c3`, 10, 148, w - 20, 32, { fill: p.card, radius: 6 }));
  } else {
    kids.push(abs(`${name} nav`, 10, 10, 44, h - 20, { fill: p.card, radius: 6 }));
    kids.push(abs(`${name} top`, 62, 10, w - 72, 20, { fill: p.card, radius: 5 }));
    kids.push(abs(`${name} hero`, 62, 38, w - 72, Math.max(24, Math.round(h * 0.36)), { fill: p.selectSoft, radius: 8 }));
    const rowY = 46 + Math.max(24, Math.round(h * 0.36));
    const half = Math.floor((w - 80) / 2);
    if (h - rowY > 20) {
      kids.push(abs(`${name} b1`, 62, rowY, half, h - rowY - 10, { fill: p.card, radius: 6 }));
      kids.push(abs(`${name} b2`, 70 + half, rowY, half, h - rowY - 10, { fill: p.card, radius: 6 }));
    }
  }
  return kids;
}

// Cenário 1: Galeria de aros genéricos originais no canvas (Mobile, Notebook, Desktop)
function sceneBezelGallery(t, p) {
  const W = 820;
  const H = 304;

  // 1. Mobile (iOS) com guias de área segura
  const mX = 36, mY = 30, mW = 132, mH = 230;
  const mobileBezel = [
    absTxt("Lbl mobile", "Mobile · iOS (390×844)", mX - 8, 10, { fontSize: 11, fontWeight: 600, color: t.muted, width: 152, textAlign: "center" }),
    // Aro externo (decorativo)
    abs("Bezel mobile", mX, mY, mW, mH, {
      fill: p.bezel,
      stroke: { color: p.bezelEdge, width: 1.5 },
      radius: 24,
      shadow: { x: 0, y: 8, blur: 20, color: "rgba(0,0,0,0.22)" },
      children: [
        // Tela (o Frame real)
        abs("Screen mobile", 8, 8, mW - 16, mH - 16, {
          fill: p.screen,
          radius: 17,
          clip: true,
          children: [
            ...miniScreenContent(t, p, "mob", mW - 16, mH - 16, true),
            // Guia de área segura superior (notch / ilha)
            abs("Safe top", 0, 0, mW - 16, 20, { fill: p.safe, opacity: 0.14 }),
            abs("Safe top line", 0, 20, mW - 16, 1, { fill: p.safe, opacity: 0.65 }),
            abs("Notch pill", Math.round((mW - 16 - 38) / 2), 5, 38, 10, { fill: p.bezel, radius: 999 }),
            // Guia de área segura inferior (home indicator)
            abs("Safe bot", 0, mH - 16 - 14, mW - 16, 14, { fill: p.safe, opacity: 0.14 }),
            abs("Safe bot line", 0, mH - 16 - 14, mW - 16, 1, { fill: p.safe, opacity: 0.65 }),
            abs("Home bar", Math.round((mW - 16 - 44) / 2), mH - 16 - 7, 44, 3, { fill: p.bezelEdge, radius: 999 }),
          ],
        }),
      ],
    }),
    absTxt("Safe note", "Guias de área segura + ilha", mX - 10, mY + mH + 8, { fontSize: 10, color: p.safeInk, width: 154, textAlign: "center" }),
  ];

  // 2. Notebook (13"/15")
  const nX = 212, nY = 56, nW = 248, nH = 166;
  const notebookBezel = [
    absTxt("Lbl notebook", "Notebook · 1440×900", nX, 10, { fontSize: 11, fontWeight: 600, color: t.muted, width: nW, textAlign: "center" }),
    // Tampa + moldura
    abs("Bezel notebook lid", nX, nY, nW, nH, {
      fill: p.bezel,
      stroke: { color: p.bezelEdge, width: 1.5 },
      radius: 12,
      shadow: { x: 0, y: 10, blur: 22, color: "rgba(0,0,0,0.22)" },
      children: [
        abs("Cam dot", Math.round(nW / 2 - 2), 4, 4, 4, { fill: p.bezelEdge, radius: 999 }),
        abs("Screen notebook", 10, 12, nW - 20, nH - 22, {
          fill: p.screen,
          radius: 4,
          clip: true,
          children: miniScreenContent(t, p, "nb", nW - 20, nH - 22, false),
        }),
      ],
    }),
    // Base do notebook + recorte de abertura
    abs("Bezel notebook base", nX - 18, nY + nH - 2, nW + 36, 12, {
      fill: p.bezelBase,
      stroke: { color: p.bezelEdge, width: 1 },
      radius: 6,
      children: [
        abs("Lip notch", Math.round((nW + 36) / 2 - 22), 0, 44, 4, { fill: p.bezelEdge, radius: 2 }),
      ],
    }),
    absTxt("Nb note", "Aro + base genéricos Paprika", nX, nY + nH + 22, { fontSize: 10, color: t.muted, width: nW, textAlign: "center" }),
  ];

  // 3. Desktop (Mac / PC)
  const dX = 516, dY = 44, dW = 266, dH = 172;
  const desktopBezel = [
    absTxt("Lbl desktop", "Desktop · 1920×1080", dX, 10, { fontSize: 11, fontWeight: 600, color: t.muted, width: dW, textAlign: "center" }),
    abs("Bezel desktop", dX, dY, dW, dH, {
      fill: p.bezel,
      stroke: { color: p.bezelEdge, width: 1.5 },
      radius: 12,
      shadow: { x: 0, y: 10, blur: 22, color: "rgba(0,0,0,0.22)" },
      children: [
        abs("Screen desktop", 10, 10, dW - 20, dH - 28, {
          fill: p.screen,
          radius: 4,
          clip: true,
          children: miniScreenContent(t, p, "dt", dW - 20, dH - 28, false),
        }),
        abs("Chin dot", Math.round(dW / 2 - 3), dH - 12, 6, 6, { fill: p.bezelEdge, radius: 999 }),
      ],
    }),
    // Pedestal / suporte
    abs("Stand neck", Math.round(dX + dW / 2 - 18), dY + dH, 36, 26, { fill: p.bezelBase, stroke: { color: p.bezelEdge, width: 1 } }),
    abs("Stand foot", Math.round(dX + dW / 2 - 48), dY + dH + 24, 96, 8, { fill: p.bezelBase, stroke: { color: p.bezelEdge, width: 1 }, radius: 4 }),
    absTxt("Dt note", "Trocável em 1 clique no inspetor", dX, dY + dH + 40, { fontSize: 10, color: t.muted, width: dW, textAlign: "center" }),
  ];

  return abs("Cena 1 · Galeria de aros", 0, 0, W, H, {
    fill: p.canvas,
    radius: 10,
    stroke: { color: t.line, width: 1 },
    clip: true,
    children: [...mobileBezel, ...notebookBezel, ...desktopBezel],
  });
}

// Cenário 2: Seção "Dispositivo" no inspetor do Frame
function sceneInspectorDevice(t, p) {
  const seg = (items, active) =>
    row(
      `Seg ${active}`,
      { w: "fill", pad: 3, gap: 3, radius: 8, fill: p.fieldBg, stroke: { color: t.line, width: 1 } },
      items.map((label) =>
        row(
          `SegItem ${label}`,
          {
            h: 26,
            pad: [0, 8],
            radius: 6,
            align: "center",
            grow: 1,
            fill: label === active ? t.panel : undefined,
            stroke: label === active ? { color: p.select, width: 1 } : undefined,
          },
          [txt(label, 11, label === active ? p.selectSoftInk : t.muted, { weight: label === active ? 700 : 500, align: "center", w: "fill" })],
        ),
      ),
    );

  return col(
    "Cena 2 · Inspetor Dispositivo",
    {
      w: 492,
      h: 304,
      pad: 16,
      gap: 12,
      radius: 10,
      fill: t.panel,
      stroke: { color: t.line, width: 1 },
    },
    [
      row("Sec head", { w: "fill", align: "center" }, [
        txt("DISPOSITIVO E PRESET", 11, t.muted, { weight: 700, grow: 1 }),
        row("Tag frame", { pad: [2, 8], radius: 999, fill: p.selectSoft }, [
          txt("Frame", 10, p.selectSoftInk, { weight: 600 }),
        ]),
      ]),
      col("Preset block", { w: "fill", gap: 6 }, [
        txt("Tamanho pronto (Preset)", 12, t.ink, { weight: 600, w: "fill" }),
        row("Preset row", { w: "fill", gap: 8, align: "center" }, [
          row("Preset select", { h: 34, pad: [0, 10], gap: 8, radius: 6, fill: p.fieldBg, stroke: { color: p.fieldBorder, width: 1 }, align: "center", grow: 1 }, [
            txt("Mobile iOS · 390 × 844", 12, t.ink, { weight: 500, grow: 1 }),
            { type: "path", name: "Chev down", width: 12, height: 12, viewBox: [0, 0, 24, 24], d: "M6 9 L12 15 L18 9", stroke: { color: t.muted, width: 2 } },
          ]),
          row("Orientation btn", { h: 34, pad: [0, 10], gap: 6, radius: 6, fill: p.fieldBg, stroke: { color: p.fieldBorder, width: 1 }, align: "center" }, [
            txt("Retrato", 11, t.ink, { weight: 600 }),
            { type: "path", name: "Swap icon", width: 13, height: 13, viewBox: [0, 0, 24, 24], d: "M7 16 L3 12 L7 8 M3 12 H21 M17 8 L21 12 L17 16", stroke: { color: t.muted, width: 1.8 } },
          ]),
        ]),
      ]),
      col("Bezel block", { w: "fill", gap: 6 }, [
        txt("Moldura / aro do frame", 12, t.ink, { weight: 600, w: "fill" }),
        seg(["Nenhum", "Mobile", "Tablet", "Notebook", "Desktop"], "Mobile"),
      ]),
      row("Safe area row", { w: "fill", pad: [8, 10], radius: 8, fill: p.fieldBg, stroke: { color: t.line, width: 1 }, align: "center", gap: 10 }, [
        col("Safe copy", { gap: 2, grow: 1 }, [
          txt("Guias de área segura e notch", 12, t.ink, { weight: 600, w: "fill" }),
          txt("Exibe zonas de status e gesto como guias no canvas", 11, t.muted, { w: "fill" }),
        ]),
        row("Switch ON", { w: 36, h: 20, radius: 999, fill: p.select, pad: [2, 2, 2, 18], align: "center" }, [
          abs("Thumb", 0, 0, 16, 16, { fill: "#FFFFFF", radius: 999 }),
        ]),
      ]),
      txt("Aplica ao frame selecionado sem alterar filhos nem exportar no código HTML/React.", 11, t.muted, { w: "fill" }),
    ],
  );
}

// Cenário 3: Tabela de presets + contrato MCP aditivo 1.x
function scenePresetsAndMcp(t, p) {
  const pill = (label, dim) =>
    row(`Preset ${label}`, { pad: [4, 9], gap: 5, radius: 8, fill: p.fieldBg, stroke: { color: t.line, width: 1 }, align: "center" }, [
      txt(label, 11, t.ink, { weight: 600 }),
      txt(dim, 11, t.muted),
    ]);

  return col(
    "Cena 3 · Catálogo e MCP",
    {
      w: "fill",
      pad: 16,
      gap: 12,
      radius: 10,
      fill: t.panel,
      stroke: { color: t.line, width: 1 },
    },
    [
      col("Block presets", { w: "fill", gap: 6 }, [
        txt("Presets built-in (UI + MCP)", 12, t.ink, { weight: 700, w: "fill" }),
        row("Row presets", { w: "fill", gap: 8, align: "center" }, [
          pill("ios-phone", "390×844"),
          pill("android-phone", "412×915"),
          pill("ios-tablet", "820×1180"),
          pill("android-tablet", "800×1280"),
          pill("notebook-13", "1280×800"),
          pill("notebook-15", "1440×900"),
          pill("desktop-mac", "1440×900"),
          pill("desktop-pc", "1920×1080"),
        ]),
      ]),
      row("Row rules", { w: "fill", gap: 16, align: "start" }, [
        col("Rule 1", { w: 430, gap: 3 }, [
          txt("Contorno do frame (ADR 0010 já entregue)", 12, t.ink, { weight: 700, w: "fill" }),
          txt("Retângulo, Elipse e Path continuam em Aparência › Contorno; presets e aros complementam o Frame sem alterar o contorno existente.", 11, t.muted, { w: "fill" }),
        ]),
        col("Rule 2", { w: 430, gap: 3 }, [
          txt("Camada decorativa fora do conteúdo", 12, t.ink, { weight: 700, w: "fill" }),
          txt("DeviceFramesOverlay pinta o aro em volta do frame no canvas (zero impacto no layout de filhos ou em export de código); opcional no export PNG/SVG.", 11, t.muted, { w: "fill" }),
        ]),
        col("Rule 3", { w: 430, gap: 3 }, [
          txt("Base pronta para demos interativos (PAP-A-221)", 12, t.ink, { weight: 700, w: "fill" }),
          txt("create_nodes aceita preset: \"ios-phone\" e deviceFrame: { kind, safeArea } (aditivo 1.x em TS + Go + MCP) e o player do PAP-A-221 reutiliza o mesmo aro.", 11, t.muted, { w: "fill" }),
        ]),
      ]),
    ],
  );
}

function board(mode) {
  const t = THEMES[mode];
  const p = PALETTE[mode];
  const label = mode === "dark" ? "Escuro" : "Claro";

  return col(
    `PAP-A-107 · Presets e molduras de dispositivo (${label})`,
    {
      w: 1440,
      pad: 36,
      gap: 20,
      fill: t.bg,
    },
    [
      row("Cabeçalho", { w: "fill", gap: 16, align: "center" }, [
        col("Títulos", { w: 1260, gap: 4 }, [
          txt("PAP-A-107 · Presets de tamanho e molduras de dispositivo (Desktop, Notebook, Mobile)", 22, t.ink, { weight: 700, w: "fill" }),
          txt("Tamanhos prontos e aros trocáveis por frame para demos desktop, notebook, tablet e mobile, com guias de área segura — 100% desenhos genéricos originais do Paprika.", 13, t.muted, { w: "fill" }),
        ]),
        row("Tag modo", { pad: [5, 12], radius: 999, fill: p.selectSoft }, [
          txt(label, 12, p.selectSoftInk, { weight: 600 }),
        ]),
      ]),
      row("Linha principal", { w: "fill", gap: 20, align: "start" }, [
        col("Bloco galeria", { w: 852, pad: 16, gap: 10, radius: 12, fill: t.panel, stroke: { color: t.line, width: 1 } }, [
          txt("1 · Molduras genéricas ao redor de frames no canvas (com guias de área segura)", 14, t.ink, { weight: 700, w: "fill" }),
          sceneBezelGallery(t, p),
        ]),
        col("Bloco inspetor", { w: 496, gap: 0 }, [
          sceneInspectorDevice(t, p),
        ]),
      ]),
      scenePresetsAndMcp(t, p),
      note(
        t,
        "Nota de originalidade e performance",
        "Regra de originalidade: nenhuma marca ou asset de terceiros — aros são geometria limpa do próprio Paprika. Performance: DeviceFramesOverlay só monta elementos para frames com deviceFrame ativo (zero DOM extra nos demais frames).",
        "fill",
      ),
    ],
  );
}

try {
  const { roots } = await redrawBoardPage(call, PAGE, [
    { mode: "dark", suffix: "escuro", tree: board("dark"), label: "PAP-A-107 escuro" },
    { mode: "light", suffix: "claro", tree: board("light"), label: "PAP-A-107 claro" },
  ]);

  for (const r of roots) {
    const lint = await call("lint_design", { rootId: r.id });
    console.log(`lint ${r.suffix}:`, textOf(lint).slice(0, 600));
  }

  if (args.png === "sim") {
    await saveBoardShots(call, TICKET, roots, (r) => `device-frames-${r.suffix}.png`);
  }
} finally {
  await close();
}
