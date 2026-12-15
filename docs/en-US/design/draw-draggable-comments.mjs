#!/usr/bin/env node
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { card, note, THEMES } from "./board-kit.mjs";
import { button, pill, wrapped } from "./settings-kit.mjs";

const args = boardArgs("draw-draggable-comments.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard("draggable-comments", args.url, args.workspace);

const GRIP_V = "M9 5h.01 M9 12h.01 M9 19h.01 M15 5h.01 M15 12h.01 M15 19h.01";
const CLOSE_X = "M18 6L6 18 M6 6l12 12";
const CROSSHAIR = "M12 2v4 M12 18v4 M2 12h4 M18 12h4 M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16";
const TRASH = "M3 6h18 M8 6V4h8v2 M19 6l-1 14H6L5 6";
const MOVE = "M5 9l-3 3 3 3 M9 5l3-3 3 3 M15 19l-3 3-3-3 M19 9l3 3-3 3 M2 12h20 M12 2v20";

const icon = (name, d, color, size = 14) => ({
  type: "path",
  name,
  width: size,
  height: size,
  viewBox: [0, 0, 24, 24],
  d,
  stroke: { color, width: 2 },
  strokeCap: "round",
  strokeJoin: "round",
});

const gripDots = (name, color) => ({
  type: "frame",
  name,
  width: 14,
  height: 16,
  layout: { mode: "row", gap: 3, padding: [2, 2, 2, 2], align: "center", justify: "center", wrap: false },
  children: [0, 1].map((colIdx) => ({
    type: "frame",
    name: `${name} · c${colIdx}`,
    width: "hug",
    height: "hug",
    layout: { mode: "column", gap: 3, padding: 0, align: "center", justify: "center", wrap: false },
    children: [0, 1, 2].map((rowIdx) => ({
      type: "ellipse",
      name: `${name} · d${colIdx}${rowIdx}`,
      width: 2.5,
      height: 2.5,
      fill: color,
    })),
  })),
});

const kbd = (c, name, text) =>
  row(name, { h: 20, pad: [0, 6, 0, 6], radius: 4, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
    T(`${name} · texto`, text, { fontSize: 12, fontWeight: 600, color: c.muted }),
  ]);

const badge = (c, name, n) => ({
  type: "frame",
  name,
  width: 24,
  height: 24,
  radius: 999,
  fill: c.accent,
  layout: { mode: "row", gap: 0, padding: 0, align: "center", justify: "center", wrap: false },
  children: [T(`${name} · n`, String(n), { fontSize: 12, fontWeight: 700, color: "#FFFFFF" })],
});

const segmentedRow = (c, name, items, activeIdx) =>
  row(
    name,
    { w: "fill", h: 30, gap: 2, pad: 2, radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } },
    items.map((label, i) =>
      row(
        `${name} · ${i}`,
        {
          w: "fill",
          h: 24,
          radius: 6,
          align: "center",
          ...(i === activeIdx ? { fill: c.surface, stroke: { color: c.line, width: 1 } } : {}),
        },
        [T(`${name} · ${i} · t`, label, { width: "fill", textAlign: "center", fontSize: 12, fontWeight: i === activeIdx ? 700 : 500, color: i === activeIdx ? c.ink : c.muted })],
      ),
    ),
  );

function commentsInbox(c, name, { dragging = false, hoverHandle = false } = {}) {
  const borderColor = dragging ? c.select : c.line;
  const gripColor = dragging ? c.select : hoverHandle ? c.ink : c.muted;
  return col(
    name,
    {
      w: 320,
      gap: 10,
      pad: 12,
      radius: 12,
      fill: c.panel,
      stroke: { color: borderColor, width: dragging ? 1.5 : 1 },
      shadow: { x: 0, y: dragging ? 20 : 12, blur: dragging ? 40 : 28, color: c.shadow },
    },
    [
      row(
        `${name} · topo`,
        {
          w: "fill",
          gap: 6,
          pad: [2, 4, 2, 2],
          radius: 6,
          ...(hoverHandle || dragging ? { fill: c.surface } : {}),
        },
        [
          gripDots(`${name} · alça`, gripColor),
          T(`${name} · título`, "Comments", { fontSize: 13, fontWeight: 700, color: c.ink }),
          kbd(c, `${name} · atalho`, "Shift I"),
          { type: "frame", name: `${name} · vão`, width: "fill", height: 1 },
          ...(dragging ? [pill(c, `${name} · arrastando`, "arrastando", "ok")] : []),
          icon(`${name} · fechar`, CLOSE_X, c.muted, 14),
        ],
      ),
      segmentedRow(c, `${name} · público`, ["For me 0", "Agents 1", "All"], 0),
      segmentedRow(c, `${name} · estado`, ["Open 0", "Resolved 0", "All"], 0),
      T(`${name} · vazio`, "No comments here.", { width: "fill", fontSize: 12, color: c.muted }),
      wrapped(`${name} · dica`, "Click an item to take the canvas to the comment. Resolved comments leave the canvas but stay here.", { fontSize: 12, color: c.muted, chars: 42 }),
    ],
  );
}

function pinCard(c, name, { dragging = false } = {}) {
  return col(
    name,
    {
      w: 320,
      gap: 10,
      pad: 14,
      radius: 12,
      fill: c.panel,
      stroke: { color: dragging ? c.select : c.line, width: dragging ? 1.5 : 1 },
      shadow: { x: 0, y: dragging ? 20 : 12, blur: dragging ? 40 : 28, color: c.shadow },
    },
    [
      row(`${name} · topo`, { w: "fill", gap: 6 }, [
        gripDots(`${name} · alça`, dragging ? c.select : c.muted),
        badge(c, `${name} · n`, 6),
        T(`${name} · autor`, "you", { fontSize: 13, fontWeight: 600, color: c.ink }),
        T(`${name} · tempo`, "10 d ago", { fontSize: 12, color: c.muted }),
        { type: "frame", name: `${name} · vão`, width: "fill", height: 1 },
        icon(`${name} · fechar`, CLOSE_X, c.muted, 14),
      ]),
      row(`${name} · para`, { w: "fill", gap: 8 }, [
        T(`${name} · para · rot`, "To", { fontSize: 12, fontWeight: 600, color: c.muted }),
        row(`${name} · para · sel`, { w: "fill", h: 30, pad: [0, 10, 0, 10], radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
          T(`${name} · para · val`, "Any agent", { width: "fill", fontSize: 12, color: c.ink }),
        ]),
      ]),
      T(`${name} · corpo`, "Voltar ao overview.", { width: "fill", fontSize: 13, color: c.ink }),
      row(`${name} · meta`, { w: "fill", gap: 8 }, [
        pill(c, `${name} · chip`, "open", "warn"),
        icon(`${name} · alvo · ic`, CROSSHAIR, c.muted, 13),
        T(`${name} · alvo`, "Perfil · menu · voltar", { width: "fill", fontSize: 12, color: c.muted }),
      ]),
      row(`${name} · input`, { w: "fill", h: 34, pad: [0, 10, 0, 10], radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
        T(`${name} · ph`, "Reply in the thread…", { width: "fill", fontSize: 12, color: c.muted }),
      ]),
      row(`${name} · ações`, { w: "fill", gap: 6 }, [
        button(c, `${name} · responder`, "Reply", "secondary", undefined, 28),
        row(`${name} · mostrar`, { w: 28, h: 28, radius: 6, fill: c.bg, stroke: { color: c.line, width: 1 }, align: "center" }, [
          icon(`${name} · mostrar · ic`, CROSSHAIR, c.ink, 14),
        ]),
        { type: "frame", name: `${name} · ações · vão`, width: "fill", height: 1 },
        icon(`${name} · apagar`, TRASH, c.danger, 15),
      ]),
      button(c, `${name} · resolver`, "Mark resolved", "primary", undefined, 30),
    ],
  );
}

function composerCard(c, name, { dragging = false } = {}) {
  return col(
    name,
    {
      w: 336,
      gap: 10,
      pad: 14,
      radius: 12,
      fill: c.panel,
      stroke: { color: dragging ? c.select : c.line, width: dragging ? 1.5 : 1 },
      shadow: { x: 0, y: dragging ? 20 : 12, blur: dragging ? 40 : 28, color: c.shadow },
    },
    [
      row(`${name} · topo`, { w: "fill", gap: 6 }, [
        gripDots(`${name} · alça`, dragging ? c.select : c.muted),
        badge(c, `${name} · n`, 7),
        T(`${name} · título`, "New comment", { width: "fill", fontSize: 13, fontWeight: 700, color: c.ink }),
        icon(`${name} · fechar`, CLOSE_X, c.muted, 14),
      ]),
      row(`${name} · alvo`, { h: 24, gap: 6, pad: [0, 8, 0, 8], radius: 999, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
        icon(`${name} · alvo · ic`, CROSSHAIR, c.muted, 12),
        T(`${name} · alvo · t`, "Target: Hero · CTA", { fontSize: 12, color: c.ink }),
      ]),
      col(`${name} · campo`, { w: "fill", h: 86, gap: 6, pad: 10, radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
        T(`${name} · ph`, "Write a comment. E.g. break the title into 2 lines on mobile.", { width: "fill", fontSize: 12, color: c.muted }),
      ]),
      row(`${name} · rodapé`, { w: "fill", gap: 6 }, [
        kbd(c, `${name} · k1`, "Ctrl"),
        kbd(c, `${name} · k2`, "Enter"),
        { type: "frame", name: `${name} · vão`, width: "fill", height: 1 },
        button(c, `${name} · cancelar`, "Cancel", "secondary", undefined, 28),
        button(c, `${name} · enviar`, "Send", "primary", undefined, 28),
      ]),
    ],
  );
}

function editorShell(c, name, overlayChildren) {
  return {
    type: "frame",
    name,
    width: 1040,
    height: 680,
    radius: 14,
    fill: c.canvas,
    clip: true,
    stroke: { color: c.line, width: 1 },
    children: [
      // Top header
      { type: "rect", name: `${name} · header`, x: 0, y: 0, width: 1040, height: 48, fill: c.panel, stroke: { color: c.line, width: 1 } },
      T(`${name} · doc`, "Paprika · Design workspace", { x: 16, y: 15, fontSize: 13, fontWeight: 700, color: c.ink }),
      // Left sidebar
      { type: "rect", name: `${name} · left`, x: 0, y: 48, width: 156, height: 632, fill: c.panel, stroke: { color: c.line, width: 1 } },
      T(`${name} · layers`, "LAYERS", { x: 16, y: 66, fontSize: 12, fontWeight: 700, color: c.muted }),
      // Right inspector
      { type: "rect", name: `${name} · right`, x: 884, y: 48, width: 156, height: 632, fill: c.panel, stroke: { color: c.line, width: 1 } },
      T(`${name} · props`, "PROPERTIES", { x: 900, y: 66, fontSize: 12, fontWeight: 700, color: c.muted }),
      // Sample artboard in the middle of the canvas
      { type: "rect", name: `${name} · artboard`, x: 300, y: 156, width: 440, height: 300, radius: 10, fill: c.panel, stroke: { color: c.line, width: 1 } },
      T(`${name} · artboard · label`, "Artboard · Hero", { x: 300, y: 136, fontSize: 12, fontWeight: 600, color: c.muted }),
      { type: "rect", name: `${name} · ab1`, x: 324, y: 184, width: 180, height: 18, radius: 4, fill: c.surface },
      { type: "rect", name: `${name} · ab2`, x: 324, y: 214, width: 320, height: 12, radius: 4, fill: c.surface },
      { type: "rect", name: `${name} · ab3`, x: 324, y: 242, width: 392, height: 140, radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } },
      ...overlayChildren,
    ],
  };
}

function sceneDefault(c) {
  return col("Cena 1 · Padrão", { w: 1040, gap: 10 }, [
    T("Cena 1 · título", "1 · Posição padrão com alça de arraste discreta", { fontSize: 14, fontWeight: 700, color: c.ink }),
    note(c, "Cena 1 · texto", "Os painéis abrem nas posições atuais, agora com grip sutil (GripVertical) nos cabeçalhos de Comments, PinCard e New comment. Clicar no X continua fechando normalmente."),
    editorShell(c, "Editor · padrão", [
      { ...col("Stack · padrão", { w: 320, gap: 10 }, [commentsInbox(c, "Inbox · padrão", { hoverHandle: true }), pinCard(c, "Card · padrão")]), x: 172, y: 66 },
      { ...composerCard(c, "Composer · padrão"), x: 532, y: 66 },
    ]),
  ]);
}

function sceneDragging(c) {
  return col("Cena 2 · Arrastando", { w: 1040, gap: 10 }, [
    T("Cena 2 · título", "2 · Durante o arraste (CSS vars sem setState por frame)", { fontSize: 14, fontWeight: 700, color: c.ink }),
    note(c, "Cena 2 · texto", "Ao arrastar pelo cabeçalho, o painel destaca a borda com --color-select, eleva a sombra e acompanha o ponteiro via --floating-x / --floating-y. Escape cancela e devolve à posição anterior."),
    editorShell(c, "Editor · arrastando", [
      // Ghost outline at original position
      { type: "rect", name: "Origem · fantasma", x: 172, y: 66, width: 320, height: 224, radius: 12, fill: "rgba(0,0,0,0)", stroke: { color: c.select, width: 1 } },
      T("Origem · texto", "Posição original", { x: 186, y: 80, fontSize: 12, fontWeight: 600, color: c.link }),
      // Lifted panel moved freely to the right/lower side
      { ...col("Stack · arrastando", { w: 320, gap: 10 }, [commentsInbox(c, "Inbox · arrastando", { dragging: true }), pinCard(c, "Card · arrastando", { dragging: true })]), x: 540, y: 108 },
      {
        ...row("Indicador · cursor", { h: 24, gap: 6, pad: [0, 8, 0, 8], radius: 999, fill: c.selectSoft, stroke: { color: c.select, width: 1 } }, [
          icon("Indicador · ic", MOVE, c.link, 12),
          T("Indicador · txt", "x: 540 · y: 108 · Esc cancela", { fontSize: 12, fontWeight: 600, color: c.link }),
        ]),
        x: 540,
        y: 74,
      },
    ]),
  ]);
}

function sceneRepositioned(c) {
  return col("Cena 3 · Reposicionado", { w: 1040, gap: 10 }, [
    T("Cena 3 · título", "3 · Livre em qualquer ponto + persistido e contido na janela", { fontSize: 14, fontWeight: 700, color: c.ink }),
    note(c, "Cena 3 · texto", "A posição fica salva em preferência local (persist.ts) e é sempre contida na viewport (margem 12 px), inclusive ao redimensionar a janela. Duplo clique ou Enter/Home na alça restaura a posição padrão."),
    editorShell(c, "Editor · reposicionado", [
      { ...col("Stack · livre", { w: 320, gap: 10 }, [commentsInbox(c, "Inbox · livre")]), x: 548, y: 420 },
      { ...composerCard(c, "Composer · livre"), x: 24, y: 380 },
    ]),
  ]);
}

function board(c) {
  return col(`Comentários arrastáveis · ${c.suffix}`, { gap: 28, pad: 32, fill: c.bg, radius: 16 }, [
    col("Cabeçalho", { gap: 6 }, [
      T("Cabeçalho · título", "Comentários · painel e compositor arrastáveis", { fontSize: 20, fontWeight: 700, color: c.ink }),
      wrapped(
        "Cabeçalho · texto",
        "Primitiva reutilizável FloatingPanel + FloatingPanelHandle sobre @ui-sdk/core (bindDrag + definePrimitive). Zero setState por pointermove; escreve --floating-x/--floating-y direto no DOM, persiste no commit, contém na viewport e suporta teclado (setas, Shift, Home/Enter, Escape).",
        { width: 2104, fontSize: 13, color: c.muted, chars: 260 },
      ),
    ]),
    row("Linha 1", { gap: 24, align: "start" }, [sceneDefault(c), sceneDragging(c)]),
    row("Linha 2", { gap: 24, align: "start" }, [
      sceneRepositioned(c),
      card(
        c,
        "Comportamento e acessibilidade",
        "Comportamento e acessibilidade",
        "Regras do FloatingPanel para Comments, PinCard e NewPinForm.",
        [
          note(c, "R1", "1. Arrastar pelo cabeçalho (Comments, PinCard ou New comment) move o painel flutuante livremente pela tela; botões internos (X) mantêm clique normal."),
          note(c, "R2", "2. Hot path zero-render: bindDrag escreve --floating-x / --floating-y direto no container e só emite onPositionCommit ao soltar."),
          note(c, "R3", "3. Escape cancela o arraste em andamento e restaura a posição anterior sem emitir commit."),
          note(c, "R4", "4. Duplo clique na alça (ou Enter / Home com foco na alça) devolve o painel para a posição padrão."),
          note(c, "R5", "5. Teclado: setas movem 16 px (48 px com Shift) mantendo o painel dentro da janela."),
          note(c, "R6", "6. Clamping automático (margem 12 px) no arraste e em window.resize; posições persistidas via src/lib/persist.ts."),
        ],
        1040,
      ),
    ]),
  ]);
}

const { pageId, roots } = await redrawBoardPage(
  call,
  "Comentários · painel arrastável",
  ["dark", "light"].map((key) => ({ tree: board(THEMES[key]), label: `Comentários arrastáveis ${THEMES[key].suffix}`, suffix: THEMES[key].suffix })),
);
console.log(textOf(await call("lint_design", { rootIds: roots.map((r) => r.id), issues: false })));
if (args.png === "sim") await saveBoardShots(call, "draggable-comments", roots, (r) => `draggable-comments-${r.suffix}.png`);
console.log(JSON.stringify({ pageId, roots }));
await close();
