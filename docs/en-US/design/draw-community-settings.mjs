#!/usr/bin/env node
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { card, note, THEMES } from "./board-kit.mjs";
import { button, pill, wrapped } from "./settings-kit.mjs";

const args = boardArgs("draw-community-settings.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard("community-settings", args.url, args.workspace);

const INTRO = "Explorar e Federações vêm desligados e ligam separados, depois dos riscos. Só admins mudam aqui; agentes nunca ligam.";
const NAV_ITEMS = ["Perfil", "Segurança", "Agentes", "Backups", "Time", "Comunidade"];

const GLOBE = "M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20 M2 12h20 M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10";
const NETWORK = "M16 16h6v6h-6z M2 16h6v6H2z M9 2h6v6H9z M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3 M12 12V8";
const PLUS = "M12 5v14 M5 12h14";
const WARN = "M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z M12 9v4 M12 17h.01";
const INFO = "M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20 M12 16v-4 M12 8h.01";

const icon = (name, d, color, size = 16) => ({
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

const hr = (c, name) => ({ type: "rect", name, width: "fill", height: 1, fill: c.line });

const iconBadge = (c, name, d, on) => ({
  type: "frame",
  name,
  width: 34,
  height: 34,
  radius: 8,
  fill: on ? c.okSoft : c.surface,
  stroke: { color: c.line, width: 1 },
  layout: { mode: "row", gap: 0, padding: 9, align: "center", justify: "center", wrap: false },
  children: [icon(`${name} · ícone`, d, on ? c.okInk : c.muted, 16)],
});

const statusStrip = (c, name, text, live) =>
  row(name, { w: "fill", gap: 8, pad: [10, 12, 10, 12], radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
    { type: "ellipse", name: `${name} · ponto`, width: 8, height: 8, fill: live ? c.okInk : c.muted },
    T(`${name} · texto`, text, { width: "fill", fontSize: 13, fontWeight: 500, color: c.ink }),
  ]);

const inlineNotice = (c, name, tone, text) => {
  const isWarn = tone === "warn";
  const isErr = tone === "error";
  const fill = isWarn ? c.warnSoft : "rgba(0,0,0,0)";
  const color = isWarn ? c.warnInk : isErr ? c.danger : c.muted;
  return row(name, { w: "fill", gap: 8, pad: isWarn ? [8, 10, 8, 10] : [2, 0, 2, 0], radius: 6, ...(isWarn ? { fill } : {}), align: "start" }, [
    icon(`${name} · ícone`, isWarn || isErr ? WARN : INFO, color, 14),
    wrapped(`${name} · texto`, text, { fontSize: 12, color, chars: 90 }),
  ]);
};

const smallButton = (c, name, label, kind = "secondary", withPlus = false) => {
  const style =
    kind === "primary"
      ? { fill: c.accent, color: "#FFFFFF" }
      : kind === "danger"
        ? { fill: c.panel, color: c.danger, stroke: c.danger, strokeWidth: 1.5 }
        : { fill: c.bg, color: c.ink, stroke: c.line, strokeWidth: 1 };
  return row(
    name,
    {
      h: 28,
      gap: 6,
      pad: [0, 12, 0, 12],
      radius: 8,
      fill: style.fill,
      align: "center",
      ...(style.stroke ? { stroke: { color: style.stroke, width: style.strokeWidth } } : {}),
    },
    [
      ...(withPlus ? [icon(`${name} · mais`, PLUS, style.color, 13)] : []),
      T(`${name} · rótulo`, label, { fontSize: 12, fontWeight: 600, color: style.color }),
    ],
  );
};

const emptyBox = (c, name, text) =>
  row(name, { w: "fill", pad: [10, 12, 10, 12], radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
    T(`${name} · texto`, text, { width: "fill", fontSize: 12, color: c.muted }),
  ]);

function navBar(c, name) {
  return col(name, { w: 220, h: "fill", gap: 4, pad: [20, 12, 20, 12], fill: c.panel, stroke: { color: c.line, width: 1 } }, [
    T(`${name} · voltar`, "← Workspaces", { fontSize: 12, fontWeight: 600, color: c.link }),
    T(`${name} · título`, "Configurações", { fontSize: 18, fontWeight: 800, color: c.ink }),
    { type: "rect", name: `${name} · vão`, width: "fill", height: 8, fill: "rgba(0,0,0,0)" },
    ...NAV_ITEMS.map((label) => {
      const active = label === "Comunidade";
      return row(`${name} · ${label}`, { w: "fill", h: 34, gap: 8, pad: [0, 10, 0, 10], radius: 8, ...(active ? { fill: c.selectSoft } : {}) }, [
        { type: "rect", name: `${name} · ${label} · marca`, width: 3, height: 16, radius: 2, fill: active ? c.accent : "rgba(0,0,0,0)" },
        T(`${name} · ${label} · texto`, label, { width: "fill", fontSize: 13, fontWeight: active ? 700 : 500, color: active ? c.ink : c.muted }),
      ]);
    }),
  ]);
}

function communityPage(c, name, cards, h = 760) {
  return row(name, { w: 1040, h, gap: 0, fill: c.bg, radius: 14, clip: true, stroke: { color: c.line, width: 1 }, align: "start" }, [
    navBar(c, `${name} · menu`),
    col(`${name} · conteúdo`, { w: "fill", gap: 18, pad: [28, 36, 28, 36] }, [
      col(`${name} · topo`, { w: "fill", gap: 6 }, [
        T(`${name} · título`, "Comunidade", { fontSize: 22, fontWeight: 800, color: c.ink }),
        wrapped(`${name} · intro`, INTRO, { fontSize: 13, color: c.muted, chars: 102 }),
      ]),
      ...cards,
    ]),
  ]);
}

function featureCard(c, name, { title, iconPath, on, statusText, statusLive, offText, notice, body = [], footerLeft, footerAction }) {
  const hasFooter = Boolean(footerLeft || footerAction);
  return col(name, { w: "fill", gap: 14, pad: 20, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
    row(`${name} · cabeça`, { w: "fill", gap: 12, align: "center" }, [
      iconBadge(c, `${name} · emblema`, iconPath, on),
      col(`${name} · títulos`, { w: "fill", gap: 2 }, [
        T(`${name} · título`, title, { width: "fill", fontSize: 15, fontWeight: 700, color: c.ink }),
      ]),
      pill(c, `${name} · estado`, on ? "Ligado" : "Desligado", on ? "ok" : "off"),
    ]),
    ...(statusText ? [statusStrip(c, `${name} · status`, statusText, statusLive)] : []),
    ...(offText ? [wrapped(`${name} · texto`, offText, { fontSize: 13, color: c.muted, chars: 98 })] : []),
    ...(notice ? [inlineNotice(c, `${name} · aviso`, notice.tone, notice.text)] : []),
    ...body,
    ...(hasFooter
      ? [
          hr(c, `${name} · divisória`),
          row(`${name} · rodapé`, { w: "fill", gap: 12, align: "center" }, [
            ...(footerLeft
              ? [T(`${name} · auditoria`, footerLeft, { width: "fill", fontSize: 12, color: c.muted })]
              : []),
            ...(footerAction ? [footerAction] : []),
          ]),
        ]
      : []),
  ]);
}

function exploreModeration(c, name, { lists = [], blocks = [], canChange = true }) {
  return col(name, { w: "fill", gap: 14 }, [
    col(`${name} · listas`, { w: "fill", gap: 8 }, [
      row(`${name} · listas · cabeça`, { w: "fill", gap: 8, align: "center" }, [
        T(`${name} · listas · título`, "LISTAS DE BLOQUEIO", { fontSize: 12, fontWeight: 700, letterSpacing: 0.7, color: c.muted }),
        ...(lists.length > 0 ? [pill(c, `${name} · listas · contagem`, String(lists.length), "neutral")] : []),
        { type: "frame", name: `${name} · listas · espaço`, width: "fill", height: 1 },
        ...(canChange ? [smallButton(c, `${name} · listas · adicionar`, "Adicionar lista…", "secondary", true)] : []),
      ]),
      lists.length === 0
        ? emptyBox(c, `${name} · listas · vazio`, "Nenhuma lista de bloqueio seguida.")
        : col(
            `${name} · listas · caixa`,
            { w: "fill", gap: 0, radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 }, clip: true },
            lists.flatMap((l, i) => [
              ...(i > 0 ? [hr(c, `${name} · listas · sep ${i}`)] : []),
              row(`${name} · lista ${i + 1}`, { w: "fill", gap: 12, pad: [10, 12, 10, 12], align: "center" }, [
                col(`${name} · lista ${i + 1} · textos`, { w: "fill", gap: 2 }, [
                  T(`${name} · lista ${i + 1} · nome`, `${l.name} · ${l.entries} entradas`, { width: "fill", fontSize: 13, fontWeight: 600, color: c.ink }),
                  T(`${name} · lista ${i + 1} · meta`, l.meta, { width: "fill", fontSize: 12, color: l.error ? c.danger : c.muted }),
                ]),
                ...(canChange ? [smallButton(c, `${name} · lista ${i + 1} · remover`, "Remover", "secondary")] : []),
              ]),
            ]),
          ),
    ]),
    col(`${name} · bloqueios`, { w: "fill", gap: 8 }, [
      row(`${name} · bloqueios · cabeça`, { w: "fill", gap: 8, align: "center" }, [
        T(`${name} · bloqueios · título`, "PUBLICADORES E BIBLIOTECAS QUE VOCÊ BLOQUEOU", { fontSize: 12, fontWeight: 700, letterSpacing: 0.7, color: c.muted }),
        ...(blocks.length > 0 ? [pill(c, `${name} · bloqueios · contagem`, String(blocks.length), "neutral")] : []),
      ]),
      blocks.length === 0
        ? emptyBox(c, `${name} · bloqueios · vazio`, "Você não bloqueou nada.")
        : col(
            `${name} · bloqueios · caixa`,
            { w: "fill", gap: 0, radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 }, clip: true },
            blocks.flatMap((b, i) => [
              ...(i > 0 ? [hr(c, `${name} · bloqueios · sep ${i}`)] : []),
              row(`${name} · bloqueio ${i + 1}`, { w: "fill", gap: 10, pad: [10, 12, 10, 12], align: "center" }, [
                pill(c, `${name} · bloqueio ${i + 1} · tipo`, b.kind, "neutral"),
                T(`${name} · bloqueio ${i + 1} · valor`, b.value, { width: "fill", fontSize: 12, fontFamily: "JetBrains Mono", color: c.ink }),
                ...(canChange ? [smallButton(c, `${name} · bloqueio ${i + 1} · desbloquear`, "Desbloquear", "secondary")] : []),
              ]),
            ]),
          ),
    ]),
  ]);
}

function sceneOnEmpty(c) {
  return communityPage(
    c,
    "Comunidade · ligados (vazio)",
    [
      featureCard(c, "Explorar · vazio", {
        title: "Explorar",
        iconPath: GLOBE,
        on: true,
        statusText: "Anunciando 1 biblioteca · 0 pares",
        statusLive: true,
        body: [exploreModeration(c, "Explorar · mod · vazio", { lists: [], blocks: [] })],
        footerLeft: "Ligado por app em 09/12/26, 13:41 · termo v1",
        footerAction: smallButton(c, "Explorar · vazio · desligar", "Desligar", "danger"),
      }),
      featureCard(c, "Federações · sem listener", {
        title: "Federações (F2P)",
        iconPath: NETWORK,
        on: true,
        statusText: "Sem listener: as bibliotecas seguidas chegam lendo o outbox",
        statusLive: false,
        footerLeft: "Ligado por app em 09/12/26, 13:41 · termo v2",
        footerAction: smallButton(c, "Federações · vazio · desligar", "Desligar", "danger"),
      }),
    ],
    790,
  );
}

function sceneOnPopulated(c) {
  return communityPage(
    c,
    "Comunidade · ligados (preenchidos)",
    [
      featureCard(c, "Explorar · cheio", {
        title: "Explorar",
        iconPath: GLOBE,
        on: true,
        statusText: "Anunciando 3 bibliotecas · 14 pares",
        statusLive: true,
        body: [
          exploreModeration(c, "Explorar · mod · cheio", {
            lists: [
              { name: "lista.paprikaspice.org", entries: 12, meta: "buscada 14/12/26" },
              { name: "mod.estudio.example", entries: 4, meta: "a última busca falhou: timeout após 10 s", error: true },
            ],
            blocks: [
              { kind: "Publicador", value: "ed25519:3F9A21C0E84B…7BC2" },
              { kind: "Biblioteca", value: "spam-ui-kit@ed25519:A01D…44E9" },
            ],
          }),
        ],
        footerLeft: "Ligado por Leonardo em 08/12/26, 21:40 · termo v1",
        footerAction: smallButton(c, "Explorar · cheio · desligar", "Desligar", "danger"),
      }),
      featureCard(c, "Federações · listener ativo", {
        title: "Federações (F2P)",
        iconPath: NETWORK,
        on: true,
        statusText: "Listener em 127.0.0.1:4778",
        statusLive: true,
        footerLeft: "Ligado por Leonardo em 08/12/26, 21:41 · termo v2",
        footerAction: smallButton(c, "Federações · cheio · desligar", "Desligar", "danger"),
      }),
    ],
    940,
  );
}

function sceneOff(c) {
  return communityPage(
    c,
    "Comunidade · desligados",
    [
      featureCard(c, "Explorar · desligado", {
        title: "Explorar",
        iconPath: GLOBE,
        on: false,
        offText: "Nada é anunciado nem buscado. As bibliotecas instaladas pelo Explorar ficam, só leitura.",
        footerAction: button(c, "Explorar · ligar", "Ver os riscos e ligar…", "primary", undefined, 30),
      }),
      featureCard(c, "Federações · desligada", {
        title: "Federações (F2P)",
        iconPath: NETWORK,
        on: false,
        offText: "Ninguém de fora alcança este Paprika. As bibliotecas que vieram de fora ficam, só leitura.",
        footerAction: button(c, "Federações · ligar", "Ver os riscos e ligar…", "primary", undefined, 30),
      }),
    ],
    560,
  );
}

function sceneRestricted(c) {
  return communityPage(
    c,
    "Comunidade · travado e termos novos",
    [
      featureCard(c, "Explorar · travado", {
        title: "Explorar",
        iconPath: GLOBE,
        on: false,
        notice: { tone: "warn", text: "Travado desligado nesta instância por PAPRIKA_EXPLORE=off." },
      }),
      featureCard(c, "Federações · termo novo", {
        title: "Federações (F2P)",
        iconPath: NETWORK,
        on: false,
        notice: { tone: "warn", text: "O termo mudou nesta versão: a federação fica desligada até você aceitar de novo." },
        footerLeft: "Só um admin do time muda isto.",
      }),
    ],
    540,
  );
}

function board(c) {
  return col(`Comunidade · ${c.suffix}`, { gap: 28, pad: 32, fill: c.bg, radius: 16 }, [
    col("Cabeçalho", { gap: 6 }, [
      T("Cabeçalho · título", "Configurações › Comunidade — Redesign", { fontSize: 20, fontWeight: 700, color: c.ink }),
      wrapped(
        "Cabeçalho · texto",
        "Hierarquia clara entre estado ao vivo (StatusLine em faixa interna), subseções de moderação com botão Adicionar lista… no cabeçalho da lista de bloqueio e rodapé separado com registro de consentimento à esquerda e Desligar (destrutivo) à direita.",
        { width: 2104, fontSize: 13, color: c.muted, chars: 260 },
      ),
    ]),
    row("Linha 1", { gap: 24, align: "start" }, [sceneOnEmpty(c), sceneOnPopulated(c)]),
    row("Linha 2", { gap: 24, align: "start" }, [sceneOff(c), sceneRestricted(c)]),
    card(
      c,
      "Decisões de design",
      "Decisões de design",
      "Mudanças visuais e estruturais em Settings › Community.",
      [
        note(c, "D1", "1. Cabeçalho com ícone de identificação (Globe / Network) em emblema discreto e Tag de estado à direita."),
        note(c, "D2", "2. Estado operacional destacado numa faixa interna (bg-bg + StatusLine) separado do registro de auditoria."),
        note(c, "D3", "3. Adicionar lista… sobe para o cabeçalho de Listas de bloqueio, com ícone + e contador quando preenchido."),
        note(c, "D4", "4. Subseções de moderação em caixas internas com divide-y divide-line e estado vazio consistente."),
        note(c, "D5", "5. Rodapé separado por hairline: consentimento (quem/quando/versão) à esquerda e Desligar (destructive) à direita."),
        note(c, "D6", "6. Estados de bloqueio por env, termo atualizado e erros usam InlineNotice (warning / error / info)."),
      ],
      1040,
    ),
  ]);
}

const { pageId, roots } = await redrawBoardPage(
  call,
  "Configurações · comunidade",
  ["dark", "light"].map((key) => ({ tree: board(THEMES[key]), label: `Comunidade ${THEMES[key].suffix}`, suffix: THEMES[key].suffix })),
);
console.log(textOf(await call("lint_design", { rootIds: roots.map((r) => r.id), issues: false })));
if (args.png === "sim") await saveBoardShots(call, "community-settings", roots, (r) => `community-${r.suffix}.png`);
console.log(JSON.stringify({ pageId, roots }));
await close();
