#!/usr/bin/env node
// Pranchas "PAP-A-159 — Chat no canvas":
// (1) Estado expandido flutuante no rodapé do canvas (mensagens de pessoas + agentes, chips de nó PAP-A-125,
//     faixa ao vivo "digitando / respondendo", compositor com seletor Para, Citar seleção e contador N/4000);
// (2) Estado recolhido no rodapé (pílula compacta com badge de não lidas, agente respondendo e atalho Shift+C)
//     + deslocamento automático quando a toolbar está em bottom;
// (3) Estados de borda: vazio sem agente conectado (atalho Conectar agente) e papel Leitor (somente leitura).
//
// Uso:
//   node docs/en-US/design/draw-canvas-chat.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { kbd, note, THEMES } from "./board-kit.mjs";

const TICKET = "PAP-A-159";
const PAGE = "Chat no canvas (PAP-A-159)";
const args = boardArgs("draw-canvas-chat.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard(TICKET, args.url, args.workspace);

const ACCENT = {
  light: {
    action: "#C4321F",
    onAction: "#FFFFFF",
    selectInk: "#136C78",
    selectFill: "#1FA3B5",
    selectSoft: "#E0F2F5",
    greenBg: "#E3F5EC",
    greenInk: "#196745",
    greenDot: "#2E8B4A",
    warnBg: "#FDF2D8",
    warnInk: "#7A4B06",
    warnDot: "#E0A43B",
    agent1: "#F4B41A",
    agent1Ink: "#2A1A14",
    agent2: "#2C8547",
    agent2Ink: "#FFFFFF",
    userBg: "#C4321F",
    userInk: "#FFFFFF",
    canvasGrid: "#E3D8C2",
  },
  dark: {
    action: "#CC3A27",
    onAction: "#FFFFFF",
    selectInk: "#4CC7D8",
    selectFill: "#4CC7D8",
    selectSoft: "#1F3B4B",
    greenBg: "#183328",
    greenInk: "#6AD6A5",
    greenDot: "#3FA75B",
    warnBg: "#362A14",
    warnInk: "#F5C970",
    warnDot: "#FFC233",
    agent1: "#FFC233",
    agent1Ink: "#141827",
    agent2: "#3FA75B",
    agent2Ink: "#141827",
    userBg: "#CC3A27",
    userInk: "#FFFFFF",
    canvasGrid: "#20263D",
  },
};

const iconChat = (color, name, size = 14) => ({
  type: "path",
  name,
  width: size,
  height: size,
  viewBox: [0, 0, 24, 24],
  d: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",
  stroke: { color, width: 2 },
});

const iconChevronDown = (color, name) => ({
  type: "path",
  name,
  width: 14,
  height: 14,
  viewBox: [0, 0, 24, 24],
  d: "M6 9 L12 15 L18 9",
  stroke: { color, width: 2 },
});

const iconArrowUpRight = (color, name) => ({
  type: "path",
  name,
  width: 12,
  height: 12,
  viewBox: [0, 0, 24, 24],
  d: "M7 17 L17 7 M8 7 L17 7 L17 16",
  stroke: { color, width: 2.3 },
});

const iconSend = (color, name) => ({
  type: "path",
  name,
  width: 14,
  height: 14,
  viewBox: [0, 0, 24, 24],
  d: "M12 19 L12 5 M6 11 L12 5 L18 11",
  stroke: { color, width: 2.2 },
});

const iconTarget = (color, name) => ({
  type: "path",
  name,
  width: 14,
  height: 14,
  viewBox: [0, 0, 24, 24],
  d: "M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm0 6a4 4 0 1 0 4 4 4 4 0 0 0-4-4z",
  stroke: { color, width: 1.9 },
});

const dot = (name, size, fill) => ({ type: "ellipse", name, width: size, height: size, fill });
const hr = (c, name) => ({ type: "rect", name, width: "fill", height: 1, fill: c.line });

function pill(name, label, bg, fg, extra = {}) {
  return row(
    name,
    {
      h: extra.h ?? 22,
      gap: 5,
      pad: [0, 8, 0, 8],
      radius: 999,
      fill: bg,
      ...(extra.border ? { stroke: { color: extra.border, width: 1 } } : {}),
    },
    [
      ...(extra.leading ? [extra.leading] : []),
      T(`${name} · t`, label, { fontSize: 12, fontWeight: 600, color: fg }),
    ],
  );
}

function avatar(name, initials, bg, fg) {
  return row(name, { w: 22, h: 22, radius: 999, fill: bg, align: "center", pad: [0, 0, 0, 0] }, [
    T(`${name} · i`, initials, { width: "fill", fontSize: 12, fontWeight: 700, color: fg, textAlign: "center" }),
  ]);
}

function nodeChip(c, a, name, label) {
  return row(
    name,
    {
      h: 22,
      gap: 4,
      pad: [0, 8, 0, 6],
      radius: 999,
      fill: a.selectSoft,
      stroke: { color: a.selectFill, width: 1 },
    },
    [
      iconArrowUpRight(a.selectInk, `${name} · ic`),
      T(`${name} · l`, label, { fontSize: 12, fontWeight: 600, color: c.ink }),
    ],
  );
}

function messageRow(c, a, name, { initials, avatarBg, avatarFg, author, badge, toLabel, time, body, chips = [] }) {
  return col(name, { w: "fill", gap: 6, pad: [10, 14, 10, 14] }, [
    row(`${name} · meta`, { w: "fill", gap: 8 }, [
      avatar(`${name} · av`, initials, avatarBg, avatarFg),
      T(`${name} · autor`, author, { fontSize: 13, fontWeight: 600, color: c.ink }),
      ...(badge ? [pill(`${name} · b`, badge, c.surface, c.muted, { h: 20, border: c.line })] : []),
      pill(`${name} · to`, toLabel, c.surface, c.muted, { h: 20, border: c.line }),
      T(`${name} · time`, time, { fontSize: 12, color: c.muted }),
    ]),
    T(`${name} · body`, body, { width: "fill", fontSize: 13, lineHeight: 1.48, color: c.ink }),
    ...(chips.length > 0
      ? [
          row(
            `${name} · chips`,
            { w: "fill", gap: 6 },
            chips.map((label, i) => nodeChip(c, a, `${name} · chip-${i}`, label)),
          ),
        ]
      : []),
  ]);
}

function expandedDock(c, a, name, w = 520) {
  return col(
    name,
    {
      w,
      h: 468,
      gap: 0,
      fill: c.panel,
      radius: 14,
      stroke: { color: c.line, width: 1 },
      shadow: { x: 0, y: 14, blur: 32, spread: 0, color: c.shadow },
    },
    [
      // Cabeçalho
      row(`${name} · header`, { w: "fill", h: 44, gap: 10, pad: [0, 12, 0, 14], fill: c.surface, radius: [13, 13, 0, 0] }, [
        iconChat(c.ink, `${name} · h-ic`, 15),
        T(`${name} · h-title`, "Chat", { fontSize: 13, fontWeight: 700, color: c.ink }),
        pill(`${name} · h-agents`, "2 agentes conectados", a.greenBg, a.greenInk, {
          h: 22,
          leading: dot(`${name} · h-dot`, 6, a.greenDot),
        }),
        { type: "frame", name: `${name} · h-sp`, width: "fill", height: 1 },
        kbd(c, `${name} · h-kbd`, "Shift+C"),
        row(
          `${name} · h-close`,
          { w: 28, h: 28, radius: 6, fill: c.panel, stroke: { color: c.line, width: 1 }, pad: [0, 7, 0, 7] },
          [iconChevronDown(c.muted, `${name} · h-down`)],
        ),
      ]),
      hr(c, `${name} · sep-1`),
      // Carregar anteriores
      row(`${name} · older`, { w: "fill", h: 32, pad: [0, 14, 0, 14], fill: c.panel }, [
        T(`${name} · older-t`, "Carregar mensagens anteriores (12)", { fontSize: 12, fontWeight: 600, color: a.selectInk }),
      ]),
      hr(c, `${name} · sep-2`),
      // Fluxo de mensagens
      col(`${name} · list`, { w: "fill", gap: 0, fill: c.panel }, [
        messageRow(c, a, `${name} · m1`, {
          initials: "L",
          avatarBg: a.userBg,
          avatarFg: a.userInk,
          author: "Leonardo",
          toLabel: "Para: claude",
          time: "2 min",
          body: "Alinha o card de planos com o design system e aumenta o contraste do selo Popular.",
          chips: ["Card de planos", "Selo Popular"],
        }),
        hr(c, `${name} · m-sep`),
        messageRow(c, a, `${name} · m2`, {
          initials: "C",
          avatarBg: a.agent1,
          avatarFg: a.agent1Ink,
          author: "claude",
          badge: "Agente",
          toLabel: "Para: pessoas",
          time: "1 min",
          body: "Atualizei os tokens para $surface/$accent e subi o contraste do selo para 7.4:1 (AAA). Conferi com lint_design (0 erros).",
          chips: ["Card de planos"],
        }),
      ]),
      // Faixa ao vivo de atividade
      row(`${name} · live`, { w: "fill", h: 28, gap: 8, pad: [0, 14, 0, 14], fill: a.warnBg }, [
        dot(`${name} · live-d`, 7, a.warnDot),
        T(`${name} · live-t`, "claude está respondendo… (editando nós)", { width: "fill", fontSize: 12, fontWeight: 600, color: a.warnInk }),
      ]),
      hr(c, `${name} · sep-3`),
      // Compositor
      col(`${name} · composer`, { w: "fill", gap: 8, pad: [10, 12, 12, 12], fill: c.surface, radius: [0, 0, 13, 13] }, [
        row(`${name} · to-row`, { w: "fill", gap: 8 }, [
          T(`${name} · to-l`, "Para", { fontSize: 12, fontWeight: 600, color: c.muted }),
          row(
            `${name} · to-sel`,
            { h: 26, gap: 6, pad: [0, 8, 0, 10], radius: 6, fill: c.panel, stroke: { color: c.line, width: 1 } },
            [
              dot(`${name} · to-d`, 7, a.agent1),
              T(`${name} · to-v`, "claude (agente)", { fontSize: 12, fontWeight: 600, color: c.ink }),
              iconChevronDown(c.muted, `${name} · to-ch`),
            ],
          ),
          { type: "frame", name: `${name} · to-sp`, width: "fill", height: 1 },
          row(
            `${name} · cite`,
            { h: 26, gap: 5, pad: [0, 9, 0, 8], radius: 6, fill: c.panel, stroke: { color: c.line, width: 1 } },
            [
              iconTarget(a.selectInk, `${name} · cite-ic`),
              T(`${name} · cite-t`, "Citar seleção", { fontSize: 12, fontWeight: 600, color: c.ink }),
            ],
          ),
        ]),
        row(
          `${name} · input-box`,
          { w: "fill", gap: 8, pad: [8, 8, 8, 12], radius: 10, fill: c.panel, stroke: { color: a.selectFill, width: 1.5 }, align: "end" },
          [
            col(`${name} · input-col`, { w: "fill", gap: 6 }, [
              T(`${name} · input-t`, "Pode revisar também o espaçamento do rodapé na versão mobile?", {
                width: "fill",
                fontSize: 13,
                lineHeight: 1.45,
                color: c.ink,
              }),
              row(`${name} · input-foot`, { w: "fill", gap: 8 }, [
                T(`${name} · input-hint`, "Enter envia · Shift+Enter quebra linha", { width: "fill", fontSize: 12, color: c.muted }),
                T(`${name} · input-cnt`, "62/4000", { fontSize: 12, color: c.muted }),
              ]),
            ]),
            row(
              `${name} · send`,
              { w: 32, h: 32, radius: 8, fill: a.action, pad: [0, 9, 0, 9] },
              [iconSend(a.onAction, `${name} · send-ic`)],
            ),
          ],
        ),
      ]),
    ],
  );
}

function collapsedPill(c, a, name, { unread = 0, liveText = "" } = {}) {
  return row(
    name,
    {
      h: 40,
      gap: 8,
      pad: [0, 12, 0, 14],
      radius: 999,
      fill: c.panel,
      stroke: { color: c.line, width: 1 },
      shadow: { x: 0, y: 8, blur: 20, spread: 0, color: c.shadow },
    },
    [
      iconChat(c.ink, `${name} · ic`, 15),
      T(`${name} · label`, "Chat", { fontSize: 13, fontWeight: 600, color: c.ink }),
      ...(unread > 0
        ? [
            row(`${name} · badge`, { h: 20, pad: [0, 7, 0, 7], radius: 999, fill: a.action }, [
              T(`${name} · badge-t`, String(unread), { fontSize: 12, fontWeight: 700, color: a.onAction }),
            ]),
          ]
        : []),
      ...(liveText
        ? [
            pill(`${name} · live`, liveText, a.warnBg, a.warnInk, {
              h: 22,
              leading: dot(`${name} · live-d`, 6, a.warnDot),
            }),
          ]
        : []),
      kbd(c, `${name} · kbd`, "Shift+C"),
    ],
  );
}

function emptyCard(c, a, name, w = "fill") {
  return col(
    name,
    {
      w,
      h: 220,
      gap: 0,
      fill: c.panel,
      radius: 14,
      stroke: { color: c.line, width: 1 },
      shadow: { x: 0, y: 10, blur: 24, spread: 0, color: c.shadow },
    },
    [
      row(`${name} · header`, { w: "fill", h: 42, gap: 8, pad: [0, 12, 0, 14], fill: c.surface, radius: [13, 13, 0, 0] }, [
        iconChat(c.ink, `${name} · ic`, 15),
        T(`${name} · title`, "Chat", { fontSize: 13, fontWeight: 700, color: c.ink }),
        pill(`${name} · off`, "Nenhum agente conectado", c.panel, c.muted, { h: 22, border: c.line }),
        { type: "frame", name: `${name} · sp`, width: "fill", height: 1 },
        iconChevronDown(c.muted, `${name} · down`),
      ]),
      hr(c, `${name} · sep`),
      col(`${name} · body`, { w: "fill", gap: 12, pad: 20, align: "center" }, [
        T(`${name} · h`, "Converse com seus agentes MCP no canvas", {
          width: "fill",
          fontSize: 14,
          fontWeight: 600,
          color: c.ink,
          textAlign: "center",
        }),
        T(
          `${name} · p`,
          "O Paprika não usa modelo próprio nem chave de API. Mensagens ficam salvas no workspace e são lidas pelos agentes conectados via MCP.",
          { width: "fill", fontSize: 12, lineHeight: 1.5, color: c.muted, textAlign: "center" },
        ),
        row(
          `${name} · cta`,
          { h: 32, pad: [0, 14, 0, 14], radius: 8, fill: a.action },
          [T(`${name} · cta-t`, "Conectar agente", { fontSize: 13, fontWeight: 600, color: a.onAction })],
        ),
      ]),
    ],
  );
}

function viewerCard(c, a, name, w = "fill") {
  return col(
    name,
    {
      w,
      h: 228,
      gap: 0,
      fill: c.panel,
      radius: 14,
      stroke: { color: c.line, width: 1 },
      shadow: { x: 0, y: 10, blur: 24, spread: 0, color: c.shadow },
    },
    [
      row(`${name} · header`, { w: "fill", h: 42, gap: 8, pad: [0, 12, 0, 14], fill: c.surface, radius: [13, 13, 0, 0] }, [
        iconChat(c.ink, `${name} · ic`, 15),
        T(`${name} · title`, "Chat", { fontSize: 13, fontWeight: 700, color: c.ink }),
        pill(`${name} · role`, "Leitor", c.panel, c.muted, { h: 22, border: c.line }),
        { type: "frame", name: `${name} · sp`, width: "fill", height: 1 },
        iconChevronDown(c.muted, `${name} · down`),
      ]),
      hr(c, `${name} · sep-1`),
      messageRow(c, a, `${name} · m1`, {
        initials: "C",
        avatarBg: a.agent2,
        avatarFg: a.agent2Ink,
        author: "codex",
        badge: "Agente",
        toLabel: "Para: pessoas",
        time: "5 min",
        body: "Revisei o fluxo de checkout e alinhei os estados de erro com o guia da marca.",
        chips: ["Checkout"],
      }),
      hr(c, `${name} · sep-2`),
      row(`${name} · ro`, { w: "fill", gap: 8, pad: [12, 14, 12, 14], fill: c.surface, radius: [0, 0, 13, 13] }, [
        T(`${name} · ro-t`, "Seu papel é leitor — você acompanha a conversa, mas não pode enviar mensagens. Comentaristas podem participar normalmente.", {
          width: "fill",
          fontSize: 12,
          lineHeight: 1.45,
          color: c.muted,
        }),
      ]),
    ],
  );
}

function miniCanvasContext(c, a, name, w = 780) {
  return col(
    name,
    {
      w,
      gap: 16,
      pad: 20,
      fill: c.canvas,
      radius: 14,
      stroke: { color: c.line, width: 1 },
      align: "center",
    },
    [
      // Topo: mini toolbar ancorada no topo
      row(
        `${name} · topbar`,
        { h: 36, gap: 8, pad: [0, 12, 0, 12], radius: 10, fill: c.panel, stroke: { color: c.line, width: 1 } },
        [
          T(`${name} · tb`, "Toolbar (topo)   V   F   R   O   T   P   ·   Pin", { fontSize: 12, fontWeight: 600, color: c.muted }),
        ],
      ),
      // Mini artboard no canvas
      row(`${name} · artboards`, { w: "fill", gap: 18, pad: [8, 24, 8, 24], align: "start" }, [
        col(
          `${name} · card1`,
          { w: 280, gap: 8, pad: 14, radius: 10, fill: c.tile, stroke: { color: a.selectFill, width: 2 } },
          [
            row(`${name} · c1h`, { w: "fill", gap: 8 }, [
              T(`${name} · c1t`, "Card de planos", { fontSize: 13, fontWeight: 700, color: c.ink }),
              pill(`${name} · c1p`, "Popular", a.action, a.onAction, { h: 20 }),
            ]),
            T(`${name} · c1b`, "Selecionado ao clicar no chip do chat (PAP-A-125).", { width: "fill", fontSize: 12, color: c.muted }),
          ],
        ),
        col(
          `${name} · card2`,
          { w: 240, gap: 8, pad: 14, radius: 10, fill: c.tile, stroke: { color: c.line, width: 1 } },
          [
            T(`${name} · c2t`, "Checkout mobile", { fontSize: 13, fontWeight: 700, color: c.ink }),
            T(`${name} · c2b`, "Área livre acima do chat flutuante.", { width: "fill", fontSize: 12, color: c.muted }),
          ],
        ),
      ]),
      // Dock expandido centralizado + ZoomBar à direita
      row(`${name} · bottom`, { w: "fill", gap: 14, align: "end" }, [
        { type: "frame", name: `${name} · sp-l`, width: 48, height: 1 },
        expandedDock(c, a, `${name} · dock`, 520),
        row(
          `${name} · zoom`,
          { h: 36, gap: 6, pad: [0, 10, 0, 10], radius: 10, fill: c.panel, stroke: { color: c.line, width: 1 } },
          [T(`${name} · zt`, "100% · GPU", { fontSize: 12, fontWeight: 600, color: c.muted })],
        ),
      ]),
    ],
  );
}

function board(mode) {
  const c = THEMES[mode];
  const a = ACCENT[mode];
  const title = mode === "light" ? "Tema claro" : "Tema escuro";
  return col(
    `Chat no canvas (${title})`,
    { w: 1320, gap: 24, pad: 36, fill: c.bg, radius: 18, stroke: { color: c.line, width: 1 } },
    [
      // Cabeçalho da prancha
      row("Cabeçalho da prancha", { w: "fill", gap: 16 }, [
        col("Título da prancha", { w: "fill", gap: 6 }, [
          T("Tag", "PAP-A-157..159 · ADR 0025 · DESIGN-FIRST", { fontSize: 12, fontWeight: 700, color: a.selectInk, letterSpacing: 0.7 }),
          T("Título", `Chat no canvas — ${title}`, { fontSize: 24, fontWeight: 700, color: c.ink }),
          T("Sub", "Canal compartilhado do workspace entre pessoas e agentes conectados via MCP (sem modelo nem chave de API no Paprika).", {
            width: "fill",
            fontSize: 13,
            color: c.muted,
          }),
        ]),
        pill("Status prancha", "1.x aditivo · Shift+C", c.tile, c.muted, { h: 28, border: c.line }),
      ]),
      // Linha principal: Contexto no canvas à esquerda + Estados recolhidos e de borda à direita
      row("Corpo principal", { w: "fill", gap: 24, align: "start" }, [
        col("Coluna esquerda · Canvas", { w: 780, gap: 14 }, [
          T("Sec 1", "1 · Chat expandido flutuante no rodapé do canvas", { fontSize: 14, fontWeight: 700, color: c.ink }),
          miniCanvasContext(c, a, "Contexto do canvas", 780),
          note(
            c,
            "Nota 1",
            "Posição: bottom-3 centralizado (sobe para bottom-16 se a toolbar estiver ancorada em bottom). Largura min(520px, 100% - 2rem) para manter a ZoomBar (bottom-3 end-3) sempre desobstruída.",
          ),
        ]),
        col("Coluna direita · Estados", { w: "fill", h: 730, gap: 18 }, [
          col("Sec 2 · Recolhido", { w: "fill", gap: 10 }, [
            T("Sec 2 t", "2 · Estado recolhido (pílula no rodapé)", { fontSize: 14, fontWeight: 700, color: c.ink }),
            row("Pílula padrão", { w: "fill", gap: 12, pad: 14, radius: 12, fill: c.canvas, stroke: { color: c.line, width: 1 } }, [
              collapsedPill(c, a, "Pílula ociosa", {}),
            ]),
            row("Pílula ativa", { w: "fill", gap: 12, pad: 14, radius: 12, fill: c.canvas, stroke: { color: c.line, width: 1 } }, [
              collapsedPill(c, a, "Pílula com não lidas", { unread: 2, liveText: "claude respondendo…" }),
            ]),
          ]),
          col("Sec 3 · Sem agente", { w: "fill", gap: 10 }, [
            T("Sec 3 t", "3 · Canal vazio / nenhum agente conectado", { fontSize: 14, fontWeight: 700, color: c.ink }),
            emptyCard(c, a, "Card vazio", "fill"),
          ]),
          col("Sec 4 · Leitor", { w: "fill", gap: 10 }, [
            T("Sec 4 t", "4 · Papel Leitor (somente leitura) vs Comentarista", { fontSize: 14, fontWeight: 700, color: c.ink }),
            viewerCard(c, a, "Card leitor", "fill"),
          ]),
        ]),
      ]),
    ],
  );
}

const boards = [
  { tree: board("light"), label: "PAP-A-159: Chat no canvas (claro)", mode: "light", suffix: "claro" },
  { tree: board("dark"), label: "PAP-A-159: Chat no canvas (escuro)", mode: "dark", suffix: "escuro" },
];

const { pageId, roots } = await redrawBoardPage(call, PAGE, boards);
console.log("pageId:", pageId, "roots:", roots);

for (const r of roots) {
  const lint = await call("lint_design", { rootId: r.id });
  console.log(`lint (${r.suffix}):`, textOf(lint).slice(0, 1200));
}

if (args.png === "sim") {
  await saveBoardShots(call, TICKET, roots, (r) => `01-chat-${r.suffix}.png`);
}

await close();
