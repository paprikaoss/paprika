#!/usr/bin/env node
// Prancha "PAP-A-218 — Ergonomia do compositor de comentários e referências externas":
// (1) Rodapé dedicado e discreto no TextArea para o contador (N/2000), fora da área de rolagem;
// (2) Alça vertical de redimensionamento no campo livre até altura máxima limitada (sem vazar do viewport);
// (3) Anexos de referência externa (imagens e links/URLs com rótulo opcional) no NewPinForm, PinCard,
//     SQLite, /api/pins, sync de time (Loro) e MCP (list_pins / wait_for_pins).
//
// Uso:
//   node docs/en-US/design/draw-comment-references.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]
import { pathToFileURL } from "node:url";
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { kbd, note, THEMES } from "./board-kit.mjs";

const TICKET = "PAP-A-218";
const PAGE = "Compositor de comentários e referências (PAP-A-218)";

const ACCENT = {
  light: {
    action: "#C4321F",
    onAction: "#FFFFFF",
    selectInk: "#167683",
    infoBg: "#E0F2F5",
    infoBorder: "#1FA3B5",
    footerBg: "#F6EEDF",
    scrollTrack: "#EFE6D5",
    scrollThumb: "#C8BBA6",
    greenInk: "#1E7B54",
    greenBg: "#E3F5EC",
    agentDot: "#7C6CF0",
    thumbA: "#E0F2F5",
    thumbB: "#1FA3B5",
    thumbC: "#C4321F",
  },
  dark: {
    action: "#CC3A27",
    onAction: "#FFFFFF",
    selectInk: "#4CC7D8",
    infoBg: "#274456",
    infoBorder: "#4CC7D8",
    footerBg: "#191E30",
    scrollTrack: "#1A1F33",
    scrollThumb: "#495377",
    greenInk: "#5BD09B",
    greenBg: "#1B352D",
    agentDot: "#9A8DF7",
    thumbA: "#274456",
    thumbB: "#4CC7D8",
    thumbC: "#E06D5E",
  },
};

const CLOSE = "M18 6 L6 18 M6 6 L18 18";
const CROSSHAIR = "M12 2v4 M12 18v4 M2 12h4 M18 12h4 M12 19a7 7 0 1 0 0-14 7 7 0 0 0 0 14Z";
const IMAGE_ICON = "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z M9 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z M21 15l-5-5L5 21";
const LINK_ICON = "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71 M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71";
const EXT_ICON = "M15 3h6v6 M10 14L21 3 M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6";
const TRASH_ICON = "M3 6h18 M8 6V4h8v2 M6 6l1 14h10l1-14";
const CHEV_DOWN = "M6 9l6 6 6-6";
const GRIP_RESIZE = "M6 10h12 M6 14h12";

const icon = (name, d, color, size = 14) => ({
  type: "path",
  name,
  width: size,
  height: size,
  viewBox: [0, 0, 24, 24],
  d,
  stroke: { color, width: 1.9 },
  strokeCap: "round",
  strokeJoin: "round",
});

const spacer = (name) => ({ type: "frame", name, width: "fill", height: 1 });
const hr = (c, name) => ({ type: "rect", name, width: "fill", height: 1, fill: c.line });

function pinBadge(a, name, n) {
  return {
    type: "frame",
    name,
    width: 24,
    height: 24,
    radius: 999,
    fill: a.action,
    layout: { mode: "row", gap: 0, padding: 0, align: "center", justify: "center", wrap: false },
    children: [T(`${name} · n`, String(n), { fontSize: 12, fontWeight: 700, color: a.onAction })],
  };
}

function btn(c, a, name, label, { primary = false, compact = false, iconD = null } = {}) {
  return row(
    name,
    {
      h: compact ? 26 : 30,
      gap: 5,
      pad: compact ? [0, 8, 0, 8] : [0, 11, 0, 11],
      radius: 6,
      fill: primary ? a.action : c.surface,
      ...(primary ? {} : { stroke: { color: c.line, width: 1 } }),
    },
    [
      ...(iconD ? [icon(`${name} · ic`, iconD, primary ? a.onAction : c.ink, 12)] : []),
      T(`${name} · txt`, label, {
        fontSize: 12,
        fontWeight: 600,
        color: primary ? a.onAction : c.ink,
      }),
    ],
  );
}

function iconBtn(c, name, d, color, bordered = false) {
  return {
    type: "frame",
    name,
    width: 24,
    height: 24,
    radius: 6,
    ...(bordered ? { fill: c.surface, stroke: { color: c.line, width: 1 } } : {}),
    layout: { mode: "row", gap: 0, padding: 0, align: "center", justify: "center", wrap: false },
    children: [icon(`${name} · svg`, d, color, 13)],
  };
}

function thumbPreview(c, a, name, size = 28) {
  return {
    type: "frame",
    name,
    width: size,
    height: size,
    radius: 5,
    fill: a.thumbA,
    stroke: { color: c.line, width: 1 },
    clip: true,
    children: [
      { type: "rect", name: `${name} · bar`, x: 4, y: 4, width: size - 8, height: 5, radius: 2, fill: a.thumbB },
      { type: "rect", name: `${name} · b1`, x: 4, y: 13, width: 8, height: 11, radius: 2, fill: c.panel },
      { type: "rect", name: `${name} · b2`, x: 16, y: 13, width: 8, height: 11, radius: 2, fill: a.thumbC },
    ],
  };
}

function textAreaMock(c, a, name, { text, counter, bodyHeight, showScroll = false, resizing = false, focused = false }) {
  return col(
    name,
    {
      w: "fill",
      gap: 0,
      radius: 8,
      fill: c.bg,
      stroke: { color: focused || resizing ? a.infoBorder : c.line, width: focused || resizing ? 1.5 : 1 },
      clip: true,
    },
    [
      row(`${name} · área texto`, { w: "fill", h: bodyHeight, gap: 6, pad: [10, 6, 10, 10], align: "start" }, [
        T(`${name} · conteúdo`, text, {
          width: "fill",
          fontSize: 12.5,
          lineHeight: 1.45,
          color: c.ink,
        }),
        ...(showScroll
          ? [
              {
                type: "frame",
                name: `${name} · scrollbar`,
                width: 6,
                height: bodyHeight - 20,
                radius: 999,
                fill: a.scrollTrack,
                children: [
                  {
                    type: "rect",
                    name: `${name} · thumb`,
                    x: 1,
                    y: 12,
                    width: 4,
                    height: Math.max(24, Math.round((bodyHeight - 20) * 0.48)),
                    radius: 999,
                    fill: a.scrollThumb,
                  },
                ],
              },
            ]
          : []),
      ]),
      hr(c, `${name} · divisor`),
      row(
        `${name} · rodapé`,
        {
          w: "fill",
          h: 26,
          gap: 8,
          pad: [0, 10, 0, 10],
          fill: resizing ? a.infoBg : a.footerBg,
        },
        [
          row(`${name} · alça`, { gap: 4, pad: [2, 6, 2, 6], radius: 4, ...(resizing ? { fill: c.panel, stroke: { color: a.infoBorder, width: 1 } } : {}) }, [
            icon(`${name} · grip`, GRIP_RESIZE, resizing ? a.selectInk : c.muted, 12),
            T(`${name} · dica`, resizing ? "220 / 280 px" : "Redimensionar", {
              fontSize: 12,
              fontWeight: resizing ? 600 : 400,
              color: resizing ? a.selectInk : c.muted,
            }),
          ]),
          spacer(`${name} · sp`),
          T(`${name} · contador`, counter, {
            fontSize: 12,
            fontWeight: 500,
            color: resizing ? c.ink : c.muted,
          }),
        ],
      ),
    ],
  );
}

function refRow(c, a, name, { kind, title, detail, removable = false, external = false }) {
  return row(
    name,
    {
      w: "fill",
      gap: 8,
      pad: [6, 6, 6, 8],
      radius: 7,
      fill: c.bg,
      stroke: { color: c.line, width: 1 },
    },
    [
      kind === "image"
        ? thumbPreview(c, a, `${name} · mini`, 28)
        : {
            type: "frame",
            name: `${name} · icbox`,
            width: 24,
            height: 24,
            radius: 5,
            fill: c.surface,
            layout: { mode: "row", gap: 0, padding: 0, align: "center", justify: "center", wrap: false },
            children: [icon(`${name} · link`, LINK_ICON, a.selectInk, 13)],
          },
      col(`${name} · meta`, { w: "fill", gap: 1 }, [
        T(`${name} · título`, title, { width: "fill", fontSize: 12.5, fontWeight: 600, color: c.ink }),
        T(`${name} · detalhe`, detail, { width: "fill", fontSize: 12, color: c.muted }),
      ]),
      ...(removable ? [iconBtn(c, `${name} · rm`, CLOSE, c.muted)] : []),
      ...(external ? [iconBtn(c, `${name} · abrir`, EXT_ICON, c.muted)] : []),
    ],
  );
}

function columnShell(c, title, desc, body) {
  return col(title, { w: 372, gap: 12, pad: 18, fill: c.tile, radius: 12, stroke: { color: c.line, width: 1 } }, [
    T(`${title} · título`, title, { width: "fill", fontSize: 14, fontWeight: 700, color: c.ink }),
    note(c, `${title} · desc`, desc),
    ...body,
  ]);
}

export function buildBoard(mode) {
  const c = THEMES[mode];
  const a = ACCENT[mode];

  // Column 1: TextArea ergonomics (scroll + quiet footer + resize cap)
  const col1 = columnShell(
    c,
    "1 · TextArea: rodapé dedicado + alça",
    "O contador N/2000 sai de cima do texto e vai para uma faixa discreta abaixo da área rolável, junto à alça vertical com teto de altura.",
    [
      col("C1 · estado padrão", { w: 334, gap: 8, pad: 14, fill: c.panel, radius: 10, stroke: { color: c.line, width: 1 } }, [
        T("C1 · lbl1", "Altura padrão com texto longo e rolagem", { width: "fill", fontSize: 12, fontWeight: 700, color: c.ink }),
        textAreaMock(c, a, "C1 · ta1", {
          text: "Alinhar o cabeçalho do plano Pro com a grade de 12 colunas e reduzir o espaço do subtítulo.\nManter contraste acima de 7:1 no badge de destaque e usar o raio dos cards…",
          counter: "412/2000",
          bodyHeight: 112,
          showScroll: true,
          focused: true,
        }),
        note(c, "C1 · n1", "Barra de rolagem e últimas linhas terminam acima do divisor: zero sobreposição com o contador.", 304),
      ]),
      col("C1 · estado expandido", { w: 334, gap: 8, pad: 14, fill: c.panel, radius: 10, stroke: { color: c.line, width: 1 } }, [
        T("C1 · lbl2", "Após arrastar a alça vertical (teto 280 px)", { width: "fill", fontSize: 12, fontWeight: 700, color: c.ink }),
        textAreaMock(c, a, "C1 · ta2", {
          text: "Prompt completo para o agente:\n1. Trocar o botão secundário por ghost no cabeçalho.\n2. Seguir a hierarquia da imagem anexada para a tabela comparativa.\n3. Garantir que o badge de economia não quebre em 2 linhas em 390 px.\n4. Conferir contraste WCAG AAA nos rótulos secundários.",
          counter: "684/2000",
          bodyHeight: 186,
          showScroll: false,
          resizing: true,
        }),
        note(c, "C1 · n2", "Redimensiona via CSS var sem setState no pointermove; teto limitado a min(280 px, 40 dvh) para não vazar do viewport.", 304),
      ]),
    ],
  );

  // Column 2: NewPinForm with external references (image + link inline form)
  const col2 = columnShell(
    c,
    "2 · Novo comentário com referências",
    "NewPinForm ativa o bloco de Referências com upload/colagem de imagem e formulário inline para URL com rótulo opcional.",
    [
      col(
        "C2 · bolha novo pin",
        {
          w: 334,
          gap: 10,
          pad: 14,
          fill: c.panel,
          radius: 10,
          stroke: { color: c.line, width: 1 },
          shadow: { x: 0, y: 8, blur: 20, color: c.shadow },
        },
        [
          row("C2 · topo", { w: "fill", gap: 8 }, [
            pinBadge(a, "C2 · badge", 4),
            T("C2 · título", "Novo comentário", { width: "fill", fontSize: 13.5, fontWeight: 700, color: c.ink }),
            iconBtn(c, "C2 · fechar", CLOSE, c.muted),
          ]),
          row("C2 · alvo", { gap: 6, pad: [4, 10, 4, 8], radius: 999, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
            icon("C2 · mira", CROSSHAIR, c.muted, 12),
            T("C2 · alvo txt", "Alvo: Card · plano Pro", { fontSize: 12, fontWeight: 600, color: c.ink }),
          ]),
          textAreaMock(c, a, "C2 · campo", {
            text: "Reconstruir este card seguindo a hierarquia da referência anexada e o guia de contraste.",
            counter: "91/2000",
            bodyHeight: 68,
            showScroll: false,
          }),
          col("C2 · refs", { w: "fill", gap: 6 }, [
            row("C2 · refs hdr", { w: "fill", gap: 6 }, [
              T("C2 · refs lbl", "Referências (2/6)", { width: "fill", fontSize: 12.5, fontWeight: 600, color: c.muted }),
              btn(c, a, "C2 · btn img", "Imagem", { compact: true, iconD: IMAGE_ICON }),
              btn(c, a, "C2 · btn link", "Link", { compact: true, iconD: LINK_ICON }),
            ]),
            // Inline add-link subform
            col("C2 · form link", { w: "fill", gap: 6, pad: 8, radius: 7, fill: c.surface, stroke: { color: a.infoBorder, width: 1 } }, [
              row("C2 · url input", { w: "fill", h: 28, pad: [0, 8, 0, 8], radius: 5, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
                T("C2 · url txt", "https://stripe.com/pricing", { width: "fill", fontSize: 12, color: c.ink }),
              ]),
              row("C2 · rotulo row", { w: "fill", gap: 6 }, [
                row("C2 · rotulo input", { w: "fill", h: 28, pad: [0, 8, 0, 8], radius: 5, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
                  T("C2 · rotulo txt", "Rótulo (opcional)", { width: "fill", fontSize: 12, color: c.muted }),
                ]),
                btn(c, a, "C2 · add link", "Adicionar", { compact: true, primary: true }),
              ]),
            ]),
            refRow(c, a, "C2 · ref1", {
              kind: "image",
              title: "ref-pricing-hero.png",
              detail: "1280×720 · 184 KB",
              removable: true,
            }),
            refRow(c, a, "C2 · ref2", {
              kind: "link",
              title: "Guia de contraste WCAG",
              detail: "w3.org/WAI/WCAG22",
              removable: true,
            }),
          ]),
          row("C2 · para", { w: "fill", gap: 8 }, [
            T("C2 · para lbl", "Para", { width: "fill", fontSize: 12.5, fontWeight: 600, color: c.muted }),
            row("C2 · para sel", { h: 28, gap: 6, pad: [0, 8, 0, 10], radius: 6, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
              T("C2 · para val", "Qualquer agente", { fontSize: 12.5, color: c.ink }),
              icon("C2 · para chev", CHEV_DOWN, c.muted, 12),
            ]),
          ]),
          hr(c, "C2 · hr"),
          row("C2 · rodapé", { w: "fill", gap: 6 }, [
            kbd(c, "C2 · k1", "Ctrl"),
            kbd(c, "C2 · k2", "Enter"),
            spacer("C2 · sp"),
            btn(c, a, "C2 · cancelar", "Cancelar"),
            btn(c, a, "C2 · enviar", "Enviar", { primary: true }),
          ]),
        ],
      ),
    ],
  );

  // Column 3: PinCard rendering persisted references + agent grounded reply
  const col3 = columnShell(
    c,
    "3 · PinCard com referências salvas",
    "O card exibe miniaturas e links clicáveis acima do status. O agente recebe as mesmas referências via list_pins e wait_for_pins.",
    [
      col(
        "C3 · card pin",
        {
          w: 334,
          gap: 10,
          pad: 14,
          fill: c.panel,
          radius: 10,
          stroke: { color: c.line, width: 1 },
          shadow: { x: 0, y: 8, blur: 20, color: c.shadow },
        },
        [
          row("C3 · topo", { w: "fill", gap: 8 }, [
            pinBadge(a, "C3 · badge", 4),
            T("C3 · autor", "você", { fontSize: 13, fontWeight: 600, color: c.ink }),
            T("C3 · tempo", "há 2 min", { fontSize: 12, color: c.muted }),
            spacer("C3 · sp"),
            iconBtn(c, "C3 · fechar", CLOSE, c.muted),
          ]),
          row("C3 · para", { w: "fill", gap: 8 }, [
            T("C3 · para lbl", "Para", { width: "fill", fontSize: 12.5, fontWeight: 600, color: c.muted }),
            row("C3 · para sel", { h: 26, gap: 6, pad: [0, 8, 0, 10], radius: 6, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
              T("C3 · para val", "Qualquer agente", { fontSize: 12, color: c.ink }),
              icon("C3 · para chev", CHEV_DOWN, c.muted, 12),
            ]),
          ]),
          T("C3 · texto", "Reconstruir este card seguindo a hierarquia da referência anexada e o guia de contraste.", {
            width: 304,
            fontSize: 13,
            lineHeight: 1.45,
            color: c.ink,
          }),
          col("C3 · refs", { w: "fill", gap: 6 }, [
            T("C3 · refs lbl", "REFERÊNCIAS (2)", { width: "fill", fontSize: 12, fontWeight: 700, letterSpacing: 0.6, color: c.muted }),
            refRow(c, a, "C3 · ref1", {
              kind: "image",
              title: "ref-pricing-hero.png",
              detail: "1280×720 · abrir imagem",
              external: true,
            }),
            refRow(c, a, "C3 · ref2", {
              kind: "link",
              title: "Guia de contraste WCAG",
              detail: "w3.org/WAI/WCAG22",
              external: true,
            }),
          ]),
          row("C3 · status row", { w: "fill", gap: 8 }, [
            row("C3 · chip", { h: 22, pad: [0, 8, 0, 8], radius: 999, fill: a.greenBg }, [
              T("C3 · chip txt", "aberto", { fontSize: 12, fontWeight: 600, color: a.greenInk }),
            ]),
            row("C3 · alvo", { gap: 4 }, [
              icon("C3 · mira", CROSSHAIR, c.muted, 12),
              T("C3 · alvo txt", "Card · plano Pro", { fontSize: 12, color: c.muted }),
            ]),
          ]),
          col("C3 · fio", { w: 304, gap: 4, pad: [0, 0, 0, 10] }, [
            row("C3 · reply hdr", { gap: 6 }, [
              { type: "ellipse", name: "C3 · dot", width: 8, height: 8, fill: a.agentDot },
              T("C3 · ag", "claude-code", { fontSize: 12.5, fontWeight: 600, color: c.ink }),
              T("C3 · ag t", "agora", { fontSize: 12, color: c.muted }),
            ]),
            T("C3 · reply txt", "Ajustei contraste para 7.2:1 conforme o link WCAG e apliquei o espaçamento da imagem de referência.", {
              width: 294,
              fontSize: 12.5,
              lineHeight: 1.4,
              color: c.ink,
            }),
          ]),
          row("C3 · input reply", { w: "fill", h: 32, pad: [0, 10, 0, 10], radius: 6, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
            T("C3 · ph", "Responder no fio…", { width: "fill", fontSize: 12.5, color: c.muted }),
          ]),
          row("C3 · acoes", { w: "fill", gap: 6 }, [
            btn(c, a, "C3 · responder", "Responder"),
            iconBtn(c, "C3 · mostrar", CROSSHAIR, c.ink, true),
            spacer("C3 · sp2"),
            iconBtn(c, "C3 · apagar", TRASH_ICON, a.action),
          ]),
          btn(c, a, "C3 · resolver", "Marcar resolvido", { primary: true }),
        ],
      ),
    ],
  );

  const rulesBar = row(
    "Contrato técnico e acessibilidade",
    { w: "fill", gap: 20, pad: 18, fill: c.tile, radius: 12, stroke: { color: c.line, width: 1 }, align: "start" },
    [
      col("Regra · textarea", { w: 358, gap: 6 }, [
        T("Regra · textarea título", "Ergonomia do TextArea", { width: 358, fontSize: 13, fontWeight: 700, color: c.ink }),
        note(c, "Regra · textarea desc", "Contador vive no rodapé fora do scroll (nunca sobrepõe linhas). Alça vertical atualiza CSS var no arraste (zero setState por pointermove), com teto de 280 px / 40 dvh e ajuste por teclado (Setas).", 358),
      ]),
      col("Regra · anexos", { w: 358, gap: 6 }, [
        T("Regra · anexos título", "Imagens e links externos", { width: 358, fontSize: 13, fontWeight: 700, color: c.ink }),
        note(c, "Regra · anexos desc", "Até 6 referências por pino. Imagens PNG/JPEG/WebP/GIF (upload ou Ctrl+V, até 5 MB) salvas como asset; links validados apenas para http(s) com rótulo opcional e abertura segura em nova aba.", 358),
      ]),
      col("Regra · ponta a ponta", { w: 358, gap: 6 }, [
        T("Regra · ponta a ponta título", "SQLite, HTTP, Loro e MCP", { width: 358, fontSize: 13, fontWeight: 700, color: c.ink }),
        note(c, "Regra · ponta a ponta desc", "Persistido em SQLite (pins), servido em /api/pins + rota de imagem, replicado no sync Loro (modo time) e incluído em list_pins / wait_for_pins para aterrar o agente.", 358),
      ]),
    ],
  );

  return col(`Prancha · Compositor e referências · ${c.suffix}`, { w: 1220, gap: 24, pad: 32, fill: c.bg }, [
    col("Cabeçalho da prancha", { w: "fill", gap: 6 }, [
      T("Rótulo", `PAP-A-218 · COMPOSITOR DE COMENTÁRIOS E REFERÊNCIAS · ${c.suffix.toUpperCase()}`, {
        fontSize: 12,
        fontWeight: 700,
        letterSpacing: 0.8,
        color: a.selectInk,
      }),
      T("Título", "Ergonomia do campo de comentário e anexos de referência externa", {
        fontSize: 22,
        fontWeight: 700,
        color: c.ink,
      }),
      note(
        c,
        "Resumo",
        "Remove a sobreposição do contador N/2000 com a rolagem, adiciona redimensionamento vertical com altura máxima controlada e liga referências externas (imagens e links) do formulário ao MCP.",
      ),
    ]),
    row("Fluxo principal", { w: "fill", gap: 20, align: "start" }, [col1, col2, col3]),
    rulesBar,
  ]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = boardArgs("draw-comment-references.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
  const { call, close } = await connectBoard(TICKET, args.url, args.workspace);

  const { roots } = await redrawBoardPage(call, PAGE, [
    { tree: buildBoard("light"), label: "Prancha PAP-A-218 (claro)", suffix: "claro" },
    { tree: buildBoard("dark"), label: "Prancha PAP-A-218 (escuro)", suffix: "escuro" },
  ]);

  for (const r of roots) {
    const lint = await call("lint_design", { rootIds: [r.id] });
    console.log(`lint ${r.suffix}:`, textOf(lint).slice(0, 800));
  }

  if (args.png === "sim") {
    await saveBoardShots(call, TICKET, roots, (r) => `${r.suffix}.png`);
  }

  await close();
}
