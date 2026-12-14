#!/usr/bin/env node
// Pranchas "PAP-A-153 — Rodadas e relatório de verificação visual no canvas":
// (1) Canvas ao vivo com dois boards verificados lado a lado:
//     - "Login · Claro" aprovado (98,4%) com pílula de score ancorada acima do frame;
//     - "Login · Escuro" reprovado (91,8%) com overlay de diff anotado (vermelho = diferença,
//       amarelo = anti-aliasing, azul = máscara com motivo) + legenda e controle de opacidade;
// (2) Painel de relatório de verificação (acionado por pílula discreta no cabeçalho apenas quando
//     o workspace tem relatório publicado): seletor de rodadas R1/R2/R3 (máx. 3), controles globais
//     de overlay (Diff / Captura / Oculto + opacidade), lista por tela e modo com salto de câmera
//     e seção de decisão humana após 3 rodadas ("Aprovar mesmo assim" / "Solicitar ajuste");
// (3) Estados resumidos: pílulas do cabeçalho e guarda anti-trapaça / regressão.
//
// Uso:
//   node docs/en-US/design/draw-verify-canvas.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { note, THEMES } from "./board-kit.mjs";

const TICKET = "PAP-A-153";
const PAGE = "Verificação visual no canvas (PAP-A-153)";
const args = boardArgs("draw-verify-canvas.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard(TICKET, args.url, args.workspace);

const ACCENT = {
  light: {
    action: "#C4321F",
    onAction: "#FFFFFF",
    selectInk: "#136C78",
    selectFill: "#1FA3B5",
    selectSoft: "#E0F2F5",
    greenBg: "#E3F5EC",
    greenInk: "#176140",
    greenDot: "#2E8B4A",
    dangerBg: "#FDECEC",
    dangerInk: "#A62317",
    dangerBorder: "#E56B61",
    warnBg: "#FDF2D8",
    warnInk: "#7A4B06",
    warnDot: "#D9921F",
    diffRed: "#C92A22",
    diffYellow: "#D9921F",
    diffBlue: "#1E60CC",
    diffMagenta: "#B83280",
    mockDarkBg: "#191E30",
    mockDarkPanel: "#232940",
    mockDarkInk: "#E8ECF6",
    mockDarkMuted: "#9DA7C2",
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
    dangerBg: "#3B1C20",
    dangerInk: "#FF9F96",
    dangerBorder: "#D9564A",
    warnBg: "#362A14",
    warnInk: "#F5C970",
    warnDot: "#FFC233",
    diffRed: "#C92A22",
    diffYellow: "#FFC233",
    diffBlue: "#1E60CC",
    diffMagenta: "#E36BB0",
    mockDarkBg: "#141827",
    mockDarkPanel: "#1E2438",
    mockDarkInk: "#E8ECF6",
    mockDarkMuted: "#9DA7C2",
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

const iconCheck = (color, name, size = 12) => ({
  type: "path",
  name,
  width: size,
  height: size,
  viewBox: [0, 0, 24, 24],
  d: "M5 13 L10 18 L19 7",
  stroke: { color, width: 2.4 },
});

const iconAlert = (color, name, size = 12) => ({
  type: "path",
  name,
  width: size,
  height: size,
  viewBox: [0, 0, 24, 24],
  d: "M12 4 L21 19 L3 19 Z M12 10 L12 14 M12 17 L12 17.5",
  stroke: { color, width: 2 },
});

const iconEye = (color, name, size = 12) => ({
  type: "path",
  name,
  width: size,
  height: size,
  viewBox: [0, 0, 24, 24],
  d: "M2 12 C5 7 19 7 22 12 C19 17 5 17 2 12 Z M12 9 A3 3 0 1 0 12 15 A3 3 0 1 0 12 9",
  stroke: { color, width: 1.9 },
});

const iconShield = (color, name, size = 13) => ({
  type: "path",
  name,
  width: size,
  height: size,
  viewBox: [0, 0, 24, 24],
  d: "M12 3 L19 6 L19 12 C19 16.5 16 19.5 12 21 C8 19.5 5 16.5 5 12 L5 6 Z",
  stroke: { color, width: 2 },
});

const dot = (color, size = 8, name = "Ponto") => ({
  type: "ellipse",
  name,
  width: size,
  height: size,
  fill: color,
});

const pill = (text, bg, color, borderColor = null) =>
  row(
    `Pílula ${text}`,
    {
      w: "hug",
      h: "hug",
      pad: [4, 10, 4, 10],
      radius: 999,
      fill: bg,
      ...(borderColor ? { stroke: { color: borderColor, width: 1 } } : {}),
    },
    [txt(text, 12, color, { weight: 600, lh: 1.2 })],
  );

const button = (label, bg, color, opts = {}) => ({
  ...row(
    `Botão ${label}`,
    {
      w: opts.w ?? "hug",
      h: opts.h ?? 32,
      gap: 6,
      pad: [0, opts.px ?? 12, 0, opts.px ?? 12],
      radius: 8,
      fill: bg,
      ...(opts.stroke ? { stroke: opts.stroke } : {}),
    },
    [
      ...(opts.icon ? [opts.icon] : []),
      txt(label, opts.size ?? 12, color, { weight: 600, lh: 1.2 }),
    ],
  ),
  layout: {
    mode: "row",
    gap: 6,
    padding: [0, opts.px ?? 12, 0, opts.px ?? 12],
    align: "center",
    justify: "center",
    wrap: false,
  },
});

const verifiedBoardLight = (t, a) =>
  col(
    "Board 1 — Login Claro",
    { w: 320, h: "hug", gap: 8 },
    [
      row(
        "Pílula score Claro",
        {
          w: "hug",
          h: 28,
          gap: 7,
          pad: [0, 8, 0, 10],
          radius: 999,
          fill: a.greenBg,
          stroke: { color: a.greenDot, width: 1 },
        },
        [
          iconCheck(a.greenInk, "Ícone aprovado"),
          txt("Login · Claro", 12, a.greenInk, { weight: 600, lh: 1.2 }),
          txt("98,4%", 12, a.greenInk, { weight: 700, lh: 1.2 }),
          row(
            "Botão overlay claro",
            { w: "hug", h: 20, gap: 4, pad: [0, 6, 0, 6], radius: 999, fill: t.panel, stroke: { color: t.line, width: 1 } },
            [iconEye(t.muted, "Olho claro", 11), txt("Diff", 12, t.muted, { weight: 500, lh: 1.1 })],
          ),
        ],
      ),
      col(
        "Frame Login Claro",
        {
          w: 320,
          h: 340,
          gap: 12,
          pad: 20,
          radius: 12,
          fill: "#FAF5EB",
          stroke: { color: a.greenDot, width: 2 },
        },
        [
          txt("Entrar no Paprika", 16, "#1E1917", { weight: 700, lh: 1.2 }),
          txt("Acesse seu workspace local com senha.", 12, "#5F554E", { lh: 1.35, w: "fill" }),
          row(
            "Campo senha claro",
            { w: "fill", h: 34, pad: [0, 10, 0, 10], radius: 8, fill: "#FFFFFF", stroke: { color: "#D9CFC3", width: 1 } },
            [txt("••••••••••••", 12, "#5F554E", { lh: 1.2 })],
          ),
          button("Desbloquear", "#C4321F", "#FFFFFF", { w: "fill", h: 34 }),
          txt("Esqueceu a senha? Use o código de recuperação.", 12, "#5F554E", { lh: 1.35, w: "fill" }),
        ],
      ),
    ],
  );

const verifiedBoardDarkDiff = (t, a) =>
  col(
    "Board 2 — Login Escuro (Diff ativo)",
    { w: 348, h: "hug", gap: 8 },
    [
      row(
        "Pílula score Escuro",
        {
          w: "hug",
          h: 28,
          gap: 7,
          pad: [0, 8, 0, 10],
          radius: 999,
          fill: a.dangerBg,
          stroke: { color: a.dangerBorder, width: 1 },
        },
        [
          iconAlert(a.dangerInk, "Ícone falha"),
          txt("Login · Escuro", 12, a.dangerInk, { weight: 600, lh: 1.2 }),
          txt("91,8%", 12, a.dangerInk, { weight: 700, lh: 1.2 }),
          row(
            "Botão overlay escuro ativo",
            { w: "hug", h: 20, gap: 4, pad: [0, 7, 0, 7], radius: 999, fill: a.action },
            [iconEye(a.onAction, "Olho ativo", 11), txt("Diff 80%", 12, a.onAction, { weight: 600, lh: 1.1 })],
          ),
        ],
      ),
      col(
        "Frame Login Escuro com Diff",
        {
          w: 348,
          h: 340,
          gap: 12,
          pad: 20,
          radius: 12,
          fill: a.mockDarkBg,
          stroke: { color: a.dangerBorder, width: 2 },
        },
        [
          row(
            "Linha título com máscara",
            { w: "fill", h: "hug", gap: 8 },
            [
              txt("Entrar no Paprika", 16, a.mockDarkInk, { weight: 700, lh: 1.2, grow: 1 }),
              row(
                "Região mascarada",
                { w: "hug", h: 22, pad: [0, 8, 0, 8], radius: 4, fill: a.diffBlue },
                [txt("Máscara: relógio", 12, "#FFFFFF", { weight: 600, lh: 1.1 })],
              ),
            ],
          ),
          txt("Acesse seu workspace local com senha.", 12, a.mockDarkMuted, { lh: 1.35, w: "fill" }),
          row(
            "Campo com halo AA",
            { w: "fill", h: 34, pad: [0, 10, 0, 10], radius: 8, fill: a.mockDarkPanel, stroke: { color: a.diffYellow, width: 2 } },
            [txt("••••••••••••", 12, a.mockDarkMuted, { lh: 1.2 })],
          ),
          col(
            "Região diff vermelha CTA",
            { w: "fill", h: "hug", gap: 6, pad: 8, radius: 10, fill: "#4A181D", stroke: { color: a.diffRed, width: 2 } },
            [
              button("Desbloquear", "#CC3A27", "#FFFFFF", { w: "fill", h: 34 }),
              row(
                "Etiqueta diff",
                { w: "fill", h: 26, gap: 6, pad: [0, 8, 0, 8], radius: 6, fill: a.diffRed },
                [
                  dot("#FFFFFF", 6, "Ponto diff"),
                  txt("Botão deslocado +6 px (3.120 px)", 12, "#FFFFFF", { weight: 600, lh: 1.2 }),
                ],
              ),
            ],
          ),
          row(
            "Aviso contraste no texto",
            { w: "fill", h: 28, gap: 6, pad: [0, 8, 0, 8], radius: 6, fill: a.warnBg },
            [
              dot(a.warnDot, 7, "Ponto contraste"),
              txt("Contraste 3,8:1 abaixo de AA (4,5:1)", 12, a.warnInk, { weight: 600, lh: 1.2 }),
            ],
          ),
        ],
      ),
    ],
  );

const legendBar = (t, a) =>
  row(
    "Legenda do overlay diff",
    {
      w: "hug",
      h: 38,
      gap: 12,
      pad: [0, 14, 0, 14],
      radius: 999,
      fill: t.panel,
      stroke: { color: t.line, width: 1 },
      shadow: { x: 0, y: 6, blur: 18, spread: 0, color: "#0000001A" },
    },
    [
      row("Legenda vermelho", { w: "hug", h: "hug", gap: 5 }, [dot(a.diffRed, 8), txt("Diferença", 12, t.ink, { weight: 500, lh: 1.2 })]),
      row("Legenda amarelo", { w: "hug", h: "hug", gap: 5 }, [dot(a.diffYellow, 8), txt("Anti-aliasing", 12, t.ink, { weight: 500, lh: 1.2 })]),
      row("Legenda azul", { w: "hug", h: "hug", gap: 5 }, [dot(a.diffBlue, 8), txt("Máscara", 12, t.ink, { weight: 500, lh: 1.2 })]),
      row("Legenda magenta", { w: "hug", h: "hug", gap: 5 }, [dot(a.diffMagenta, 8), txt("Tamanho", 12, t.ink, { weight: 500, lh: 1.2 })]),
      row("Separador", { w: 1, h: 16, fill: t.line }, []),
      txt("Opacidade 80%", 12, t.muted, { weight: 600, lh: 1.2 }),
      row(
        "Trilha opacidade",
        { w: 80, h: 12, pad: [0, 0, 0, 0], radius: 999, fill: t.line },
        [
          row("Preenchimento slider", { w: 60, h: 6, radius: 999, fill: a.selectFill }, []),
          dot(a.selectFill, 10, "Thumb slider"),
        ],
      ),
    ],
  );

const screenRow = (t, a, { title, modeLabel, score, ok, active = false, badge = null }) =>
  row(
    `Tela ${title} ${modeLabel}`,
    {
      w: "fill",
      h: "hug",
      gap: 8,
      pad: [8, 10, 8, 10],
      radius: 8,
      fill: active ? a.selectSoft : t.panel,
      stroke: { color: active ? a.selectFill : t.line, width: 1 },
    },
    [
      ok ? iconCheck(a.greenInk, `Ok ${title}`) : iconAlert(a.dangerInk, `Falha ${title}`),
      col(
        `Meta ${title}`,
        { w: "fill", h: "hug", gap: 3 },
        [
          row(
            `Linha ${title}`,
            { w: "fill", h: "hug", gap: 8 },
            [
              txt(`${title} · ${modeLabel}`, 12, t.ink, { weight: 600, lh: 1.2, grow: 1 }),
              txt(score, 12, ok ? a.greenInk : a.dangerInk, { weight: 700, lh: 1.2 }),
            ],
          ),
          ...(badge ? [txt(badge, 12, a.dangerInk, { weight: 500, lh: 1.25, w: "fill" })] : []),
        ],
      ),
    ],
  );

const roundTab = (label, active, t, a) => ({
  ...row(
    `Rodada ${label}`,
    {
      w: "fill",
      h: 28,
      radius: 7,
      fill: active ? a.action : t.surface,
      ...(active ? {} : { stroke: { color: t.line, width: 1 } }),
    },
    [txt(label, 12, active ? a.onAction : t.muted, { weight: active ? 700 : 600, lh: 1.2 })],
  ),
  layout: { mode: "row", gap: 0, padding: 0, align: "center", justify: "center", wrap: false },
});

const reportPanelCard = (t, a) =>
  col(
    "Painel de verificação visual",
    {
      w: "fill",
      h: 512,
      gap: 12,
      pad: 16,
      radius: 14,
      fill: t.panel,
      stroke: { color: t.line, width: 1 },
      shadow: { x: 0, y: 10, blur: 28, spread: 0, color: "#00000022" },
    },
    [
      row(
        "Cabeçalho painel",
        { w: "fill", h: "hug", gap: 8 },
        [
          iconShield(a.action, "Escudo verificação", 15),
          txt("Verificação visual", 14, t.ink, { weight: 700, lh: 1.2, grow: 1 }),
          pill("3/4 aprovadas", a.dangerBg, a.dangerInk, a.dangerBorder),
        ],
      ),
      row(
        "Seletor de rodadas",
        { w: "fill", h: "hug", gap: 6 },
        [
          roundTab("R1 · 88,2%", false, t, a),
          roundTab("R2 · 93,0%", false, t, a),
          roundTab("R3 · 91,8%", true, t, a),
        ],
      ),
      row(
        "Controles overlay",
        { w: "fill", h: "hug", gap: 8 },
        [
          txt("Camada", 12, t.muted, { weight: 600, lh: 1.2 }),
          row(
            "Segmented overlay",
            { w: "hug", h: 28, gap: 2, pad: 2, radius: 8, fill: t.surface, stroke: { color: t.line, width: 1 } },
            [
              row("Seg Diff", { w: "hug", h: 24, pad: [0, 10, 0, 10], radius: 6, fill: a.selectSoft }, [txt("Diff", 12, a.selectInk, { weight: 700, lh: 1.2 })]),
              row("Seg Captura", { w: "hug", h: 24, pad: [0, 10, 0, 10], radius: 6 }, [txt("Captura", 12, t.muted, { weight: 500, lh: 1.2 })]),
              row("Seg Oculto", { w: "hug", h: 24, pad: [0, 10, 0, 10], radius: 6 }, [txt("Oculto", 12, t.muted, { weight: 500, lh: 1.2 })]),
            ],
          ),
          txt("Limiar 95%", 12, t.muted, { weight: 500, lh: 1.2, grow: 1, align: "right" }),
        ],
      ),
      col(
        "Lista de telas",
        { w: "fill", h: "hug", gap: 6 },
        [
          screenRow(t, a, { title: "Login", modeLabel: "Claro", score: "98,4%", ok: true }),
          screenRow(t, a, {
            title: "Login",
            modeLabel: "Escuro",
            score: "91,8%",
            ok: false,
            active: true,
            badge: "Score < 95% · Contraste 3,8:1 no rodapé",
          }),
          screenRow(t, a, { title: "Overview", modeLabel: "Claro", score: "97,1%", ok: true }),
          screenRow(t, a, { title: "Overview", modeLabel: "Escuro", score: "96,5%", ok: true }),
        ],
      ),
      col(
        "Seção decisão humana",
        { w: "fill", h: "hug", gap: 8, pad: 12, radius: 10, fill: a.warnBg, stroke: { color: a.warnDot, width: 1 } },
        [
          row(
            "Título decisão",
            { w: "fill", h: "hug", gap: 6 },
            [
              dot(a.warnDot, 8, "Ponto decisão"),
              txt("3 rodadas concluídas — decisão humana necessária", 12, a.warnInk, { weight: 700, lh: 1.2 }),
            ],
          ),
          row(
            "Campo nota decisão",
            { w: "fill", h: 30, pad: [0, 10, 0, 10], radius: 7, fill: t.panel, stroke: { color: t.line, width: 1 } },
            [txt("Nota opcional (ex.: margem aceita na v1.3)", 12, t.muted, { lh: 1.2 })],
          ),
          row(
            "Ações decisão",
            { w: "fill", h: "hug", gap: 8 },
            [
              button("Aprovar mesmo assim", t.panel, t.ink, { w: "fill", h: 30, stroke: { color: t.line, width: 1 } }),
              button("Solicitar ajuste", a.action, a.onAction, { w: "fill", h: 30 }),
            ],
          ),
        ],
      ),
    ],
  );

const edgeStatesCard = (t, a) =>
  col(
    "Estados e gatilho no cabeçalho",
    {
      w: "fill",
      h: 224,
      gap: 12,
      pad: 16,
      radius: 14,
      fill: t.panel,
      stroke: { color: t.line, width: 1 },
    },
    [
      txt("Pílula no cabeçalho (só aparece com relatório publicado)", 12, t.ink, { weight: 700, lh: 1.2 }),
      row(
        "Pílulas cabeçalho",
        { w: "fill", h: "hug", gap: 8 },
        [
          row(
            "Pílula cabeçalho falha",
            { w: "hug", h: 28, gap: 6, pad: [0, 10, 0, 10], radius: 999, fill: a.dangerBg, stroke: { color: a.dangerBorder, width: 1 } },
            [iconShield(a.dangerInk, "Escudo falha", 12), txt("Verificação · R3/3 · 3/4", 12, a.dangerInk, { weight: 600, lh: 1.2 })],
          ),
          row(
            "Pílula cabeçalho ok",
            { w: "hug", h: 28, gap: 6, pad: [0, 10, 0, 10], radius: 999, fill: a.greenBg, stroke: { color: a.greenDot, width: 1 } },
            [iconCheck(a.greenInk, "Check ok", 12), txt("Verificação · R2/3 · 4/4", 12, a.greenInk, { weight: 600, lh: 1.2 })],
          ),
        ],
      ),
      col(
        "Alerta anti-trapaça",
        { w: "fill", h: "hug", gap: 6, pad: 12, radius: 10, fill: a.dangerBg, stroke: { color: a.dangerBorder, width: 1 } },
        [
          row(
            "Título anti-trapaça",
            { w: "fill", h: "hug", gap: 6 },
            [iconAlert(a.dangerInk, "Alerta guarda", 13), txt("Guarda anti-trapaça e regressão", 12, a.dangerInk, { weight: 700, lh: 1.2 })],
          ),
          txt("Falha imediata se o frame mudar, uma máscara não tiver motivo, o hash do comparador divergir ou uma tela aprovada regredir.", 12, t.ink, { lh: 1.4, w: "fill" }),
        ],
      ),
    ],
  );

const board = (themeKey, title) => {
  const t = THEMES[themeKey];
  const a = ACCENT[themeKey];

  const leftCanvasStage = col(
    "Palco do canvas com overlay de verificação",
    {
      w: 772,
      h: 750,
      gap: 12,
      pad: 16,
      radius: 14,
      fill: t.panel,
      stroke: { color: t.line, width: 1 },
    },
    [
      row(
        "Cabeçalho do palco",
        { w: "fill", h: "hug", gap: 8 },
        [
          txt("Overlay direto sobre os frames verificados", 13, t.ink, { weight: 700, lh: 1.2, grow: 1 }),
          pill("Clique no selo para alternar Diff", a.selectSoft, a.selectInk),
        ],
      ),
      {
        ...col(
          "Área do canvas",
          {
            w: "fill",
            h: 660,
            gap: 28,
            pad: [28, 20, 24, 20],
            radius: 12,
            fill: t.canvas,
            stroke: { color: t.line, width: 1 },
          },
          [
            {
              ...row(
                "Frames verificados lado a lado",
                { w: "fill", h: "hug", gap: 20, align: "start" },
                [verifiedBoardLight(t, a), verifiedBoardDarkDiff(t, a)],
              ),
              layout: { mode: "row", gap: 20, padding: 0, align: "start", justify: "center", wrap: false },
            },
            {
              ...row("Barra legenda centralizada", { w: "fill", h: "hug" }, [legendBar(t, a)]),
              layout: { mode: "row", gap: 0, padding: 0, align: "center", justify: "center", wrap: false },
            },
          ],
        ),
        layout: { mode: "column", gap: 28, padding: [28, 20, 24, 20], align: "start", justify: "center", wrap: false },
      },
    ],
  );

  const rightColumn = col(
    "Coluna painel e estados",
    { w: "fill", h: 750, gap: 14 },
    [reportPanelCard(t, a), edgeStatesCard(t, a)],
  );

  return col(
    title,
    {
      w: 1320,
      h: 950,
      gap: 18,
      pad: 28,
      radius: 18,
      fill: t.surface,
      stroke: { color: t.line, width: 1 },
    },
    [
      row(
        "Cabeçalho da prancha",
        { w: "fill", h: "hug", gap: 12 },
        [
          col(
            "Título e subtítulo",
            { w: "fill", h: "hug", gap: 4 },
            [
              txt(`${TICKET} · Rodadas e relatório de verificação visual no canvas (${themeKey === "light" ? "Claro" : "Escuro"})`, 20, t.ink, { weight: 700, lh: 1.2 }),
              txt("Até 3 rodadas gerador × discriminador, decisão humana explícita, overlay de diff e score por tela/modo sobre a prancha.", 13, t.muted, { lh: 1.35 }),
            ],
          ),
          pill(themeKey === "light" ? "Tema claro" : "Tema escuro", t.surface, t.muted, t.line),
        ],
      ),
      row(
        "Conteúdo principal",
        { w: "fill", h: 750, gap: 20, align: "start" },
        [leftCanvasStage, rightColumn],
      ),
      note(
        t,
        "Nota de desempenho",
        "Zero custo em repouso: workspaces sem relatório publicado não renderizam o botão no cabeçalho nem o overlay no canvas; atualizações chegam sob demanda pelo /ws.",
      ),
    ],
  );
};

const { roots } = await redrawBoardPage(call, PAGE, [
  { tree: board("light", `${TICKET} — Verificação visual (Claro)`), label: `Desenhar ${TICKET} claro`, file: "01-verify-claro.png" },
  { tree: board("dark", `${TICKET} — Verificação visual (Escuro)`), label: `Desenhar ${TICKET} escuro`, file: "01-verify-escuro.png" },
]);

const lint = await call("lint_design", { rootIds: roots.map((r) => r.id) });
console.log(textOf(lint));

if (args.png) {
  await saveBoardShots(call, TICKET, roots, (r) => r.file);
}

await close();
