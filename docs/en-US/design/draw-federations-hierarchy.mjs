#!/usr/bin/env node
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { card, note, THEMES } from "./board-kit.mjs";
import { button, pill, wrapped } from "./settings-kit.mjs";

const args = boardArgs("draw-federations-hierarchy.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard("federations-hierarchy", args.url, args.workspace);

const NETWORK = "M16 16h6v6h-6z M2 16h6v6H2z M9 2h6v6H9z M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3 M12 12V8";
const LIB = "M4 3h4v18H4z M10 3h4v18h-4z M15.5 4.2l3.9-1 4.6 17.4-3.9 1z";
const SHIELD = "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z";
const REFRESH = "M21 12a9 9 0 1 1-2.64-6.36L21 8 M21 3v5h-5";
const SEND = "M22 2L11 13 M22 2l-7 20-4-9-9-4 20-7z";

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

const iconBadge = (c, name, d, tone = "neutral") => {
  const fill = tone === "ok" ? c.okSoft : tone === "select" ? c.selectSoft : c.surface;
  const color = tone === "ok" ? c.okInk : tone === "select" ? c.link : c.muted;
  return {
    type: "frame",
    name,
    width: 34,
    height: 34,
    radius: 8,
    fill,
    stroke: { color: c.line, width: 1 },
    layout: { mode: "row", gap: 0, padding: 9, align: "center", justify: "center", wrap: false },
    children: [icon(`${name} · ic`, d, color, 16)],
  };
};

const smallBtn = (c, name, label, kind = "secondary", icPath) => {
  const style =
    kind === "primary"
      ? { fill: c.accent, color: "#FFFFFF" }
      : kind === "danger"
        ? { fill: c.panel, color: c.danger, stroke: c.danger, strokeWidth: 1.5 }
        : kind === "off"
          ? { fill: c.surface, color: c.muted, stroke: c.line, strokeWidth: 1 }
          : { fill: c.bg, color: c.ink, stroke: c.line, strokeWidth: 1 };
  return row(
    name,
    {
      h: 30,
      gap: 6,
      pad: [0, 12, 0, 12],
      radius: 8,
      fill: style.fill,
      align: "center",
      ...(style.stroke ? { stroke: { color: style.stroke, width: style.strokeWidth } } : {}),
    },
    [
      ...(icPath ? [icon(`${name} · ic`, icPath, style.color, 13)] : []),
      T(`${name} · txt`, label, { fontSize: 12, fontWeight: 600, color: style.color }),
    ],
  );
};

const tabs = (c, name, items, activeIdx) =>
  row(
    name,
    { w: "fill", h: 36, gap: 2, pad: 3, radius: 10, fill: c.panel, stroke: { color: c.line, width: 1 } },
    items.map((label, i) =>
      row(
        `${name} · ${i}`,
        {
          w: "fill",
          h: 28,
          radius: 7,
          align: "center",
          ...(i === activeIdx ? { fill: c.surface, stroke: { color: c.line, width: 1 } } : {}),
        },
        [T(`${name} · ${i} · t`, label, { width: "fill", textAlign: "center", fontSize: 12, fontWeight: i === activeIdx ? 700 : 500, color: i === activeIdx ? c.ink : c.muted })],
      ),
    ),
  );

function pageHeader(c, name, on) {
  return row(name, { w: "fill", gap: 16, align: "start" }, [
    row(`${name} · esq`, { w: "fill", gap: 12, align: "start" }, [
      iconBadge(c, `${name} · emblema`, NETWORK, on ? "ok" : "neutral"),
      col(`${name} · textos`, { w: "fill", gap: 4 }, [
        row(`${name} · linha`, { gap: 10 }, [
          T(`${name} · título`, "Federações (F2P)", { fontSize: 22, fontWeight: 800, color: c.ink }),
          pill(c, `${name} · estado`, on ? "Ligada" : "Desligada", on ? "ok" : "off"),
        ]),
        wrapped(`${name} · lead`, "Siga bibliotecas de outros servidores e publique as suas, pelo ActivityPub. Tudo que vem de fora é só leitura.", { fontSize: 13, color: c.muted, chars: 76 }),
      ]),
    ]),
    ...(on ? [smallBtn(c, `${name} · desligar`, "Desligar", "danger")] : []),
  ]);
}

function statusCard(c, name, { live, text, queued }) {
  return col(name, { w: "fill", gap: 10, pad: [12, 16, 12, 16], radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
    row(`${name} · topo`, { w: "fill", gap: 10 }, [
      { type: "ellipse", name: `${name} · ponto`, width: 8, height: 8, fill: live ? c.okInk : c.muted },
      T(`${name} · texto`, text, { width: "fill", fontSize: 13, fontWeight: 500, color: c.ink }),
    ]),
    hr(c, `${name} · linha`),
    row(`${name} · fila`, { w: "fill", gap: 8 }, [
      icon(`${name} · send`, SEND, c.muted, 13),
      T(`${name} · fila · rot`, "Entregas", { fontSize: 12, fontWeight: 600, color: c.muted }),
      pill(c, `${name} · fila · val`, queued, "neutral"),
    ]),
  ]);
}

function emptyCard(c, name, d, text) {
  return col(name, { w: "fill", gap: 8, pad: [22, 16, 22, 16], radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 }, align: "center" }, [
    iconBadge(c, `${name} · ic`, d, "neutral"),
    T(`${name} · texto`, text, { fontSize: 13, color: c.muted }),
  ]);
}

function shell(c, name, children, h = 580) {
  return col(name, { w: 780, h, gap: 16, pad: 28, radius: 14, fill: c.bg, stroke: { color: c.line, width: 1 }, clip: true }, children);
}

function sceneFollowingEmpty(c) {
  return col("Cena 1 · Seguindo (vazio)", { w: 780, gap: 10 }, [
    T("Cena 1 · t", "1 · Seguindo (estado vazio · sem listener)", { fontSize: 14, fontWeight: 700, color: c.ink }),
    note(c, "Cena 1 · d", "Cabeçalho com emblema Network e Desligar destrutivo no topo; card de status dividido entre estado e fila de entregas; formulário de seguir enquadrado em card próprio e estado vazio intencional."),
    shell(
      c,
      "Federações · vazio",
      [
        pageHeader(c, "Vazio · topo", true),
        statusCard(c, "Vazio · status", { live: false, text: "Sem listener: as bibliotecas seguidas chegam lendo o outbox a cada 30 minutos", queued: "0 na fila" }),
        tabs(c, "Vazio · abas", ["Seguindo (0)", "Publicadas (1)", "Bloqueios (0)"], 0),
        col("Vazio · form", { w: "fill", gap: 10, pad: 16, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
          T("Vazio · form · rot", "Seguir biblioteca", { fontSize: 12, fontWeight: 700, color: c.ink }),
          row("Vazio · form · linha", { w: "fill", gap: 8 }, [
            row("Vazio · input", { w: "fill", h: 34, pad: [0, 12, 0, 12], radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
              T("Vazio · ph", "@biblioteca@servidor.org", { width: "fill", fontSize: 13, color: c.muted }),
            ]),
            button(c, "Vazio · seguir", "Seguir", "primary", undefined, 34),
          ]),
          T("Vazio · hint", "A versão atual chega agora e as próximas chegam sozinhas. Fica só leitura, com a origem.", { width: "fill", fontSize: 12, color: c.muted }),
        ]),
        emptyCard(c, "Vazio · lista", LIB, "Você ainda não segue nenhuma biblioteca de fora."),
      ],
      560,
    ),
  ]);
}

function sceneFollowingPopulated(c) {
  const followRow = (name, { acct, ver, statusLabel, statusTone, meta, error }) =>
    row(name, { w: "fill", gap: 12, pad: [12, 16, 12, 16], align: "center" }, [
      iconBadge(c, `${name} · ic`, LIB, "select"),
      col(`${name} · info`, { w: "fill", gap: 4 }, [
        row(`${name} · l1`, { gap: 6 }, [
          T(`${name} · acct`, acct, { fontSize: 13, fontWeight: 600, fontFamily: "JetBrains Mono", color: c.ink }),
          ...(ver ? [pill(c, `${name} · v`, ver, "neutral")] : []),
          pill(c, `${name} · st`, statusLabel, statusTone),
        ]),
        T(`${name} · meta`, meta, { width: "fill", fontSize: 12, color: error ? c.danger : c.muted }),
      ]),
      smallBtn(c, `${name} · poll`, "Conferir agora", "secondary", REFRESH),
      smallBtn(c, `${name} · unf`, "Deixar de seguir", "secondary"),
    ]);

  return col("Cena 2 · Seguindo (preenchido)", { w: 780, gap: 10 }, [
    T("Cena 2 · t", "2 · Seguindo (com bibliotecas e listener ativo)", { fontSize: 14, fontWeight: 700, color: c.ink }),
    note(c, "Cena 2 · d", "Lista agrupada num único container (rounded-xl border-line divide-y) em vez de cards soltos, com emblema de biblioteca, badges de versão/origem e ações alinhadas."),
    shell(
      c,
      "Federações · preenchido",
      [
        pageHeader(c, "Cheio · topo", true),
        statusCard(c, "Cheio · status", { live: true, text: "Listener em 127.0.0.1:4778 · https://paprika.example.org", queued: "2 na fila" }),
        tabs(c, "Cheio · abas", ["Seguindo (2)", "Publicadas (1)", "Bloqueios (1)"], 0),
        col("Cheio · lista", { w: "fill", gap: 0, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 }, clip: true }, [
          followRow("Cheio · r1", { acct: "icones@design.coop", ver: "v4", statusLabel: "De fora · só leitura", statusTone: "ok", meta: "Conferida em 14/12/26, 15:20" }),
          hr(c, "Cheio · sep"),
          followRow("Cheio · r2", { acct: "mapas@geo.social", statusLabel: "Aguardando aceite", statusTone: "warn", meta: "Última tentativa falhou: timeout após 10 s", error: true }),
        ]),
      ],
      470,
    ),
  ]);
}

function scenePublished(c) {
  const pubRow = (name, { title, ver, meta, isPub, disabled }) =>
    row(name, { w: "fill", gap: 12, pad: [12, 16, 12, 16], align: "center" }, [
      iconBadge(c, `${name} · ic`, LIB, isPub ? "ok" : "neutral"),
      col(`${name} · info`, { w: "fill", gap: 3 }, [
        row(`${name} · l1`, { gap: 8 }, [
          T(`${name} · nome`, title, { fontSize: 13, fontWeight: 700, color: c.ink }),
          ...(ver ? [pill(c, `${name} · v`, ver, "neutral")] : []),
          ...(isPub ? [pill(c, `${name} · pub`, "Publicada fora", "ok")] : []),
        ]),
        T(`${name} · meta`, meta, { width: "fill", fontSize: 12, color: c.muted }),
      ]),
      isPub
        ? smallBtn(c, `${name} · act`, "Retirar", "danger")
        : smallBtn(c, `${name} · act`, "Publicar fora", disabled ? "off" : "primary"),
    ]);

  return col("Cena 3 · Publicadas", { w: 780, gap: 10 }, [
    T("Cena 3 · t", "3 · Aba Publicadas", { fontSize: 14, fontWeight: 700, color: c.ink }),
    note(c, "Cena 3 · d", "Bibliotecas locais num container único dividido: publicadas ganham emblema verde e ação Retirar (destructive); prontas para publicar destacam o botão primário Publicar fora."),
    shell(
      c,
      "Federações · publicadas",
      [
        pageHeader(c, "Pub · topo", true),
        tabs(c, "Pub · abas", ["Seguindo (2)", "Publicadas (1)", "Bloqueios (1)"], 1),
        col("Pub · lista", { w: "fill", gap: 0, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 }, clip: true }, [
          pubRow("Pub · r1", { title: "Marca", ver: "v3", meta: "Publicada fora como @marca · 7 seguidores", isPub: true }),
          hr(c, "Pub · sep 1"),
          pubRow("Pub · r2", { title: "Ícones Paprika", ver: "v1", meta: "Só neste Paprika" }),
          hr(c, "Pub · sep 2"),
          pubRow("Pub · r3", { title: "Rascunho", meta: "Sem versão publicada ainda", disabled: true }),
        ]),
      ],
      430,
    ),
  ]);
}

function sceneBlocksAndOff(c) {
  return col("Cena 4 · Bloqueios e desligada", { w: 780, gap: 10 }, [
    T("Cena 4 · t", "4 · Aba Bloqueios + estado desligado", { fontSize: 14, fontWeight: 700, color: c.ink }),
    note(c, "Cena 4 · d", "Formulário de bloqueio enquadrado em card, lista com divisórias e ação Desbloquear; estado desligado alinhado ao padrão de Configurações › Comunidade."),
    shell(
      c,
      "Federações · bloqueios",
      [
        tabs(c, "Blk · abas", ["Seguindo (2)", "Publicadas (1)", "Bloqueios (1)"], 2),
        col("Blk · form", { w: "fill", gap: 10, pad: 14, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
          row("Blk · row", { w: "fill", gap: 8 }, [
            row("Blk · kind", { h: 34, gap: 2, pad: 2, radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
              row("Blk · dom", { h: 28, pad: [0, 10, 0, 10], radius: 6, fill: c.surface, stroke: { color: c.line, width: 1 } }, [T("Blk · dom · t", "Domínio", { fontSize: 12, fontWeight: 700, color: c.ink })]),
              row("Blk · act", { h: 28, pad: [0, 10, 0, 10], radius: 6 }, [T("Blk · act · t", "Ator", { fontSize: 12, color: c.muted })]),
            ]),
            row("Blk · input", { w: "fill", h: 34, pad: [0, 12, 0, 12], radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
              T("Blk · ph", "spam.example", { width: "fill", fontSize: 13, color: c.muted }),
            ]),
            smallBtn(c, "Blk · btn", "Bloquear", "secondary"),
          ]),
        ]),
        col("Blk · lista", { w: "fill", gap: 0, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 }, clip: true }, [
          row("Blk · r1", { w: "fill", gap: 10, pad: [10, 14, 10, 14] }, [
            iconBadge(c, "Blk · r1 · ic", SHIELD, "neutral"),
            pill(c, "Blk · r1 · kind", "Domínio", "neutral"),
            T("Blk · r1 · val", "spam.example", { width: "fill", fontSize: 12, fontFamily: "JetBrains Mono", color: c.ink }),
            T("Blk · r1 · dt", "08/12/26", { fontSize: 12, color: c.muted }),
            smallBtn(c, "Blk · r1 · unb", "Desbloquear", "secondary"),
          ]),
        ]),
        col("Off · card", { w: "fill", gap: 12, pad: 18, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
          row("Off · status", { w: "fill", gap: 8, pad: [10, 12, 10, 12], radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
            { type: "ellipse", name: "Off · ponto", width: 8, height: 8, fill: c.muted },
            T("Off · txt", "Desligada nesta instância", { width: "fill", fontSize: 13, fontWeight: 500, color: c.ink }),
          ]),
          T("Off · desc", "Ninguém de fora alcança este Paprika. As bibliotecas que vieram de fora ficam aqui, só leitura.", { width: "fill", fontSize: 13, color: c.muted }),
          hr(c, "Off · hr"),
          row("Off · foot", { gap: 8 }, [button(c, "Off · ligar", "Ver os riscos e ligar…", "primary", undefined, 32)]),
        ]),
      ],
      480,
    ),
  ]);
}

function board(c) {
  return col(`Federações · ${c.suffix}`, { gap: 28, pad: 32, fill: c.bg, radius: 16 }, [
    col("Cabeçalho", { gap: 6 }, [
      T("Cabeçalho · título", "Comunidade › Federações (F2P) — Hierarquia visual", { fontSize: 20, fontWeight: 700, color: c.ink }),
      wrapped(
        "Cabeçalho · texto",
        "Eleva a hierarquia visual da página Federações: cabeçalho ancorado com emblema Network e Desligar (destructive) alinhado ao topo, card de status estruturado (sem gap w-32 solto), formulários de Seguir e Bloquear em cards dedicados, listas divididas num container único e estados vazios claros.",
        { width: 1584, fontSize: 13, color: c.muted, chars: 200 },
      ),
    ]),
    row("Linha 1", { gap: 24, align: "start" }, [sceneFollowingEmpty(c), sceneFollowingPopulated(c)]),
    row("Linha 2", { gap: 24, align: "start" }, [scenePublished(c), sceneBlocksAndOff(c)]),
    card(
      c,
      "Decisões de design",
      "Decisões de design",
      "Ajustes de hierarquia visual em apps/web/src/components/frontends/community/federations.tsx.",
      [
        note(c, "D1", "1. Cabeçalho: emblema Network + título/Tag alinhados ao topo com Desligar em variant='destructive' (igual a Configurações › Comunidade)."),
        note(c, "D2", "2. Card de status: faixa de StatusLine separada por hairline da linha de Entregas (ícone + rótulo + Tag com contagem), eliminando o <StatusLine> inválido dentro de <dl> e o vão w-32."),
        note(c, "D3", "3. Formulários de Seguir e Bloquear em cards próprios (rounded-xl border-line bg-panel), conectando rótulo, campo, ação e explicação."),
        note(c, "D4", "4. Listas preenchidas agrupadas em container único com divide-y divide-line e emblemas de ícone; erros de busca em vermelho (text-red-ink) e avisos com InlineNotice."),
        note(c, "D5", "5. Estados vazios centralizados com borda tracejada (border-dashed) e ícone neutro, diferenciando-se claramente de inputs/barras de status."),
      ],
      1040,
    ),
  ]);
}

const { pageId, roots } = await redrawBoardPage(
  call,
  "Comunidade · Federações (F2P)",
  ["dark", "light"].map((key) => ({ tree: board(THEMES[key]), label: `Federações ${THEMES[key].suffix}`, suffix: THEMES[key].suffix })),
);
console.log(textOf(await call("lint_design", { rootIds: roots.map((r) => r.id), issues: false })));
if (args.png === "sim") await saveBoardShots(call, "federations-hierarchy", roots, (r) => `federations-${r.suffix}.png`);
console.log(JSON.stringify({ pageId, roots }));
await close();
