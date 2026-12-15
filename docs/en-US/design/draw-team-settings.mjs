#!/usr/bin/env node
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { card, note, THEMES } from "./board-kit.mjs";
import { pill, wrapped } from "./settings-kit.mjs";

const args = boardArgs("draw-team-settings.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard("team-settings", args.url, args.workspace);

const INTRO = "O time continua na aba Time do editor. Aqui fica o resumo.";
const NAV_ITEMS = ["Perfil", "Segurança", "Agentes", "Backups", "Time", "Comunidade"];

const USERS = "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 7a4 4 0 1 0 0-8a4 4 0 0 0 0 8 M22 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75";
const USERS_CLEAN = "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8a4 4 0 0 0 0 8 M23 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75";
const BOT = "M12 8V4H8 M4 8h16v12H4z M2 14h2 M20 14h2 M9 13v2 M15 13v2";
const ARROW_RIGHT = "M5 12h14 M12 5l7 7-7 7";
const COPY = "M8 4h12v12H8z M4 8v12h12";

const icon = (name, d, color, size = 15) => ({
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

const hr = (c, name) => ({ type: "rect", name, width: "fill", height: 1, fill: c.line });

const iconBadge = (c, name, on) => ({
  type: "frame",
  name,
  width: 34,
  height: 34,
  radius: 8,
  fill: on ? c.okSoft : c.surface,
  stroke: { color: c.line, width: 1 },
  layout: { mode: "row", gap: 0, padding: 9, align: "center", justify: "center", wrap: false },
  children: [icon(`${name} · ic`, USERS_CLEAN, on ? c.okInk : c.muted, 16)],
});

const statusStrip = (c, name, text, live) =>
  row(name, { w: "fill", gap: 8, pad: [10, 12, 10, 12], radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
    { type: "ellipse", name: `${name} · ponto`, width: 8, height: 8, fill: live ? c.okInk : c.muted },
    T(`${name} · texto`, text, { width: "fill", fontSize: 13, fontWeight: 500, color: c.ink }),
  ]);

const actionBtn = (c, name, label, withArrow = true) =>
  row(name, { h: 30, gap: 6, pad: [0, 12, 0, 12], radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 }, align: "center" }, [
    T(`${name} · txt`, label, { fontSize: 12, fontWeight: 600, color: c.ink }),
    ...(withArrow ? [icon(`${name} · seta`, ARROW_RIGHT, c.muted, 13)] : []),
  ]);

const codeStrip = (c, name, cmd) =>
  row(name, { w: "fill", gap: 8, pad: [10, 12, 10, 12], radius: 8, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
    T(`${name} · cmd`, cmd, { width: "fill", fontSize: 12, fontFamily: "JetBrains Mono", color: c.ink }),
    row(`${name} · copy`, { gap: 4 }, [
      icon(`${name} · copy · ic`, COPY, c.link, 13),
      T(`${name} · copy · txt`, "Copiar", { fontSize: 12, fontWeight: 600, color: c.link }),
    ]),
  ]);

function navBar(c, name) {
  return col(name, { w: 220, h: "fill", gap: 4, pad: [20, 12, 20, 12], fill: c.panel, stroke: { color: c.line, width: 1 } }, [
    T(`${name} · voltar`, "← Workspaces", { fontSize: 12, fontWeight: 600, color: c.link }),
    T(`${name} · título`, "Configurações", { fontSize: 18, fontWeight: 800, color: c.ink }),
    { type: "rect", name: `${name} · vão`, width: "fill", height: 8, fill: "rgba(0,0,0,0)" },
    ...NAV_ITEMS.map((label) => {
      const active = label === "Time";
      return row(`${name} · ${label}`, { w: "fill", h: 34, gap: 8, pad: [0, 10, 0, 10], radius: 8, ...(active ? { fill: c.selectSoft } : {}) }, [
        { type: "rect", name: `${name} · ${label} · marca`, width: 3, height: 16, radius: 2, fill: active ? c.accent : "rgba(0,0,0,0)" },
        T(`${name} · ${label} · texto`, label, { width: "fill", fontSize: 13, fontWeight: active ? 700 : 500, color: active ? c.ink : c.muted }),
      ]);
    }),
  ]);
}

function teamPage(c, name, cards, h = 440) {
  return row(name, { w: 1040, h, gap: 0, fill: c.bg, radius: 14, clip: true, stroke: { color: c.line, width: 1 }, align: "start" }, [
    navBar(c, `${name} · menu`),
    col(`${name} · conteúdo`, { w: "fill", gap: 18, pad: [28, 36, 28, 36] }, [
      col(`${name} · topo`, { w: "fill", gap: 6 }, [
        T(`${name} · título`, "Time", { fontSize: 22, fontWeight: 800, color: c.ink }),
        wrapped(`${name} · intro`, INTRO, { fontSize: 13, color: c.muted, chars: 96 }),
      ]),
      ...cards,
    ]),
  ]);
}

function activeTeamCard(c, name, { teamName, roleBadge, peopleText, online, capValue, capTone }) {
  return col(name, { w: "fill", gap: 14, pad: 20, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
    row(`${name} · cabeça`, { w: "fill", gap: 12 }, [
      iconBadge(c, `${name} · emblema`, true),
      T(`${name} · título`, teamName, { width: "fill", fontSize: 15, fontWeight: 700, color: c.ink }),
      pill(c, `${name} · papel`, roleBadge, "ok"),
    ]),
    statusStrip(c, `${name} · presença`, peopleText, online),
    col(`${name} · agentes`, { w: "fill", gap: 6, pad: [12, 14, 12, 14], radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
      row(`${name} · agentes · topo`, { w: "fill", gap: 8 }, [
        icon(`${name} · bot`, BOT, c.muted, 14),
        T(`${name} · agentes · rot`, "SEUS AGENTES SEM TOKEN PODEM", { width: "fill", fontSize: 12, fontWeight: 700, letterSpacing: 0.5, color: c.muted }),
        ...(capTone ? [pill(c, `${name} · cap · tag`, capValue, capTone)] : []),
      ]),
      ...(!capTone ? [T(`${name} · cap · val`, capValue, { width: "fill", fontSize: 13, fontWeight: 600, color: c.ink })] : []),
      T(`${name} · agentes · nota`, "Agentes com token usam o escopo do token no lugar deste limite.", { width: "fill", fontSize: 12, color: c.muted }),
    ]),
    hr(c, `${name} · divisória`),
    row(`${name} · rodapé`, { w: "fill", gap: 12 }, [
      actionBtn(c, `${name} · abrir`, "Abrir os workspaces"),
    ]),
  ]);
}

function emptyTeamCard(c, name) {
  return col(name, { w: "fill", gap: 14, pad: 20, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
    row(`${name} · cabeça`, { w: "fill", gap: 12 }, [
      iconBadge(c, `${name} · emblema`, false),
      T(`${name} · título`, "Ainda sem time", { width: "fill", fontSize: 15, fontWeight: 700, color: c.ink }),
    ]),
    wrapped(`${name} · desc`, "Crie ou entre num time pela aba Time de qualquer workspace.", { fontSize: 13, color: c.muted, chars: 96 }),
    hr(c, `${name} · divisória`),
    row(`${name} · rodapé`, { w: "fill", gap: 12 }, [
      actionBtn(c, `${name} · abrir`, "Abrir os workspaces"),
    ]),
  ]);
}

function noTeamModeCard(c, name) {
  return col(name, { w: "fill", gap: 14, pad: 20, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
    row(`${name} · cabeça`, { w: "fill", gap: 12 }, [
      iconBadge(c, `${name} · emblema`, false),
      T(`${name} · título`, "Este Paprika roda sem o modo time", { width: "fill", fontSize: 15, fontWeight: 700, color: c.ink }),
    ]),
    wrapped(`${name} · desc`, "Inicie com paprika serve --team para dividir workspaces com outras pessoas.", { fontSize: 13, color: c.muted, chars: 96 }),
    codeStrip(c, `${name} · comando`, "paprika serve --team"),
  ]);
}

function board(c) {
  return col(`Time · ${c.suffix}`, { gap: 28, pad: 32, fill: c.bg, radius: 16 }, [
    col("Cabeçalho", { gap: 6 }, [
      T("Cabeçalho · título", "Configurações › Time — Hierarquia visual", { fontSize: 20, fontWeight: 700, color: c.ink }),
      wrapped(
        "Cabeçalho · texto",
        "Mesma gramática visual de Comunidade e Backups: emblema de ícone + papel à direita no cabeçalho, faixa interna com StatusLine de presença, sub-bloco estruturado para limite de agentes sem token e rodapé separado por hairline.",
        { width: 2104, fontSize: 13, color: c.muted, chars: 260 },
      ),
    ]),
    row("Linha 1", { gap: 24, align: "start" }, [
      teamPage(c, "Time · ativo (fundador)", [
        activeTeamCard(c, "Card · Paprika", {
          teamName: "Paprika",
          roleBadge: "Admin · Fundador",
          peopleText: "1 pessoa · 1 conectada",
          online: true,
          capValue: "Fazer o que você faz",
        }),
      ]),
      teamPage(c, "Time · ativo (com limite de agente)", [
        activeTeamCard(c, "Card · Estúdio Leo", {
          teamName: "Estúdio Leo",
          roleBadge: "Editor",
          peopleText: "4 pessoas · 2 conectadas",
          online: true,
          capValue: "Comentarista",
          capTone: "warn",
        }),
      ]),
    ]),
    row("Linha 2", { gap: 24, align: "start" }, [
      teamPage(c, "Time · ainda sem time", [emptyTeamCard(c, "Card · vazio")], 340),
      teamPage(c, "Time · sem modo time", [noTeamModeCard(c, "Card · sem modo")], 340),
    ]),
    card(
      c,
      "Decisões de design",
      "Decisões de design",
      "Melhorias de hierarquia em Settings › Team.",
      [
        note(c, "D1", "1. Cabeçalho ancorado: emblema Users (verde suave quando em um time, neutro quando sem time) + nome do time + Tag de papel alinhada à direita."),
        note(c, "D2", "2. Presença destacada numa faixa interna com StatusLine (ponto verde quando há membros online, neutro quando 0 online)."),
        note(c, "D3", "3. Permissões de agentes sem token ganham bloco próprio (bg-bg + ícone Bot + rótulo uppercase + valor/Tag em destaque + nota legível de 12 px)."),
        note(c, "D4", "4. Rodapé separado por hairline com o botão 'Abrir os workspaces' + seta direcional."),
        note(c, "D5", "5. Modo sem time exibe o comando `paprika serve --team` num bloco monospace copiável (padrão de Backups)."),
      ],
      1040,
    ),
  ]);
}

const { pageId, roots } = await redrawBoardPage(
  call,
  "Configurações · time",
  ["dark", "light"].map((key) => ({ tree: board(THEMES[key]), label: `Time ${THEMES[key].suffix}`, suffix: THEMES[key].suffix })),
);
console.log(textOf(await call("lint_design", { rootIds: roots.map((r) => r.id), issues: false })));
if (args.png === "sim") await saveBoardShots(call, "team-settings", roots, (r) => `team-settings-${r.suffix}.png`);
console.log(JSON.stringify({ pageId, roots }));
await close();
