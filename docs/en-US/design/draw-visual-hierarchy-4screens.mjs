#!/usr/bin/env node
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { note, THEMES } from "./board-kit.mjs";
import { wrapped } from "./settings-kit.mjs";

const args = boardArgs("draw-visual-hierarchy-4screens.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard("visual-hierarchy-4screens", args.url, args.workspace);

const USER = "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M12 11a4 4 0 1 0 0-8a4 4 0 0 0 0 8";
const KEY = "M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778a5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4";
const SHIELD = "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z M9 12l2 2 4-4";
const TICKET = "M3 7h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4V7z M13 7v12";
const PHONE = "M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z M12 18h.01";
const MONITOR = "M2 4h20v12H2z M8 20h8 M12 16v4";
const ARCHIVE = "M3 4h18v4H3z M5 8v11a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8 M10 12h4";
const GLOBE = "M12 2a10 10 0 1 0 0 20a10 10 0 0 0 0-20z M2 12h20 M12 2a15.3 15.3 0 0 1 4 10a15.3 15.3 0 0 1-4 10a15.3 15.3 0 0 1-4-10a15.3 15.3 0 0 1 4-10z";
const LIB = "M4 3h4v18H4z M10 3h4v18h-4z M15.5 4.2l3.9-1 4.6 17.4-3.9 1z";
const SEARCH = "M11 19a8 8 0 1 0 0-16a8 8 0 0 0 0 16z M21 21l-4.35-4.35";
const COPY = "M8 4h12v12H8z M4 8v12h12";
const EYE = "M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z M12 15a3 3 0 1 0 0-6a3 3 0 0 0 0 6z";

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

const pill = (c, name, text, tone = "neutral") => {
  const tones = {
    neutral: { fill: c.surface, color: c.muted },
    ok: { fill: c.okSoft, color: c.okInk },
    warn: { fill: c.warnSoft, color: c.warnInk },
    select: { fill: c.selectSoft, color: c.link },
    off: { fill: c.surface, color: c.muted },
  };
  const t = tones[tone] ?? tones.neutral;
  return row(name, { h: 22, pad: [0, 8, 0, 8], radius: 999, fill: t.fill, align: "center" }, [
    T(`${name} · texto`, text, { fontSize: 11, fontWeight: 700, color: t.color }),
  ]);
};

const iconBadge = (c, name, d, tone = "neutral") => {
  const fill = tone === "ok" ? c.okSoft : tone === "select" ? c.selectSoft : tone === "warn" ? c.warnSoft : c.surface;
  const color = tone === "ok" ? c.okInk : tone === "select" ? c.link : tone === "warn" ? c.warnInk : c.muted;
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

const smallBtn = (c, name, label, kind = "secondary") => {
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
    [T(`${name} · txt`, label, { fontSize: 12, fontWeight: 600, color: style.color })],
  );
};

const secretInput = (c, name, label, hint) =>
  col(name, { w: "fill", gap: 5 }, [
    T(`${name} · rot`, label, { fontSize: 12, fontWeight: 600, color: c.ink }),
    row(`${name} · caixa`, { w: "fill", h: 34, gap: 8, pad: [0, 10, 0, 12], radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
      T(`${name} · val`, "••••••••••••", { width: "fill", fontSize: 12, color: c.muted }),
      icon(`${name} · olho`, EYE, c.muted, 14),
    ]),
    ...(hint ? [T(`${name} · dica`, hint, { width: "fill", fontSize: 12, color: c.muted })] : []),
  ]);

const cardHeader = (c, name, { d, tone = "neutral", title, description, aside, chars = 70 }) =>
  col(name, { w: "fill", gap: 6 }, [
    row(`${name} · linha`, { w: "fill", gap: 10 }, [
      iconBadge(c, `${name} · ic`, d, tone),
      T(`${name} · t`, title, { width: "fill", fontSize: 15, fontWeight: 700, color: c.ink }),
      ...(aside ? [aside] : []),
    ]),
    ...(description ? [wrapped(`${name} · desc`, description, { fontSize: 13, color: c.muted, chars })] : []),
  ]);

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

const shell = (c, name, w, children) =>
  col(name, { w, gap: 16, pad: 24, radius: 14, fill: c.bg, stroke: { color: c.line, width: 1 }, clip: true }, children);

const boardWrap = (title, subtitle, children) =>
  col(title, { gap: 20, pad: 28, fill: "#10131F" }, [
    col(`${title} · topo`, { gap: 4 }, [
      T(`${title} · h1`, title, { fontSize: 20, fontWeight: 800, color: "#EEF0F7" }),
      T(`${title} · sub`, subtitle, { fontSize: 13, color: "#9AA3BF" }),
    ]),
    row(`${title} · temas`, { gap: 24, align: "start" }, children),
  ]);

// ── 1. CONFIGURAÇÕES › PERFIL ────────────────────────────────────────────────
function profileView(c, label) {
  return shell(c, `Perfil · ${label}`, 720, [
    col(`Perfil · ${label} · topo`, { w: "fill", gap: 4 }, [
      T(`Perfil · ${label} · h1`, "Perfil", { fontSize: 22, fontWeight: 800, color: c.ink }),
      T(`Perfil · ${label} · intro`, "Quem é o dono deste Paprika. O nome aparece no histórico, nos pinos e para o time.", { width: "fill", fontSize: 13, color: c.muted }),
    ]),
    col(`Perfil · ${label} · dados`, { w: "fill", gap: 14, pad: 20, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
      cardHeader(c, `Perfil · ${label} · dados · cab`, { d: USER, tone: "neutral", title: "Dados" }),
      row(`Perfil · ${label} · form`, { w: "fill", gap: 14, align: "center" }, [
        {
          type: "frame",
          name: `Perfil · ${label} · avatar`,
          width: 48,
          height: 48,
          radius: 999,
          fill: c.select,
          layout: { mode: "row", gap: 0, padding: 0, align: "center", justify: "center", wrap: false },
          children: [T(`Perfil · ${label} · av · t`, "LM", { fontSize: 16, fontWeight: 800, color: c.onSelect })],
        },
        col(`Perfil · ${label} · campo`, { w: "fill", gap: 5 }, [
          T(`Perfil · ${label} · nome · rot`, "Nome", { fontSize: 12, fontWeight: 600, color: c.ink }),
          row(`Perfil · ${label} · nome · inp`, { w: "fill", h: 36, pad: [0, 12, 0, 12], radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
            T(`Perfil · ${label} · nome · val`, "Leonardo Moraes", { width: "fill", fontSize: 13, color: c.ink }),
          ]),
        ]),
      ]),
      hr(c, `Perfil · ${label} · hr`),
      row(`Perfil · ${label} · rod`, { w: "fill", gap: 8 }, [
        smallBtn(c, `Perfil · ${label} · salvar`, "Salvar", "primary"),
        smallBtn(c, `Perfil · ${label} · cancelar`, "Cancelar", "secondary"),
        T(`Perfil · ${label} · salvo`, "Nome salvo.", { width: "fill", textAlign: "right", fontSize: 12, color: c.muted }),
      ]),
    ]),
    col(`Perfil · ${label} · chave`, { w: "fill", gap: 14, pad: 20, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
      cardHeader(c, `Perfil · ${label} · chave · cab`, {
        d: KEY,
        tone: "neutral",
        title: "Chave pública do membro",
        description: "Identifica esta instância para o time. Só leitura: troque em Time › Gerar nova chave.",
        chars: 76,
      }),
      col(`Perfil · ${label} · chave · bloco`, { w: "fill", gap: 6 }, [
        T(`Perfil · ${label} · chave · rot`, "CHAVE (IROH)", { fontSize: 12, fontWeight: 700, letterSpacing: 0.4, color: c.muted }),
        row(`Perfil · ${label} · chave · box`, { w: "fill", h: 38, gap: 8, pad: [0, 12, 0, 14], radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
          T(`Perfil · ${label} · chave · val`, "4D07 · 2D38 · DF9B · 5168", { width: "fill", fontSize: 12, fontFamily: "JetBrains Mono", color: c.ink }),
          row(`Perfil · ${label} · copy`, { gap: 4 }, [
            icon(`Perfil · ${label} · copy · ic`, COPY, c.link, 13),
            T(`Perfil · ${label} · copy · t`, "Copiar", { fontSize: 12, fontWeight: 600, color: c.link }),
          ]),
        ]),
      ]),
    ]),
  ]);
}

// ── 2. CONFIGURAÇÕES › SEGURANÇA ─────────────────────────────────────────────
function securityView(c, label) {
  return shell(c, `Segurança · ${label}`, 740, [
    col(`Seg · ${label} · topo`, { w: "fill", gap: 4 }, [
      T(`Seg · ${label} · h1`, "Segurança", { fontSize: 22, fontWeight: 800, color: c.ink }),
      T(`Seg · ${label} · intro`, "Senha, códigos de recuperação e sessões abertas. Trocar a senha encerra as outras sessões.", { width: "fill", fontSize: 13, color: c.muted }),
    ]),
    col(`Seg · ${label} · crypto`, { w: "fill", gap: 10, pad: 18, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
      cardHeader(c, `Seg · ${label} · crypto · cab`, {
        d: SHIELD,
        tone: "ok",
        title: "Criptografia em repouso",
        description: "O banco e a pasta do time ficam cifrados em disco e abrem com a sua senha ou um código.",
        aside: pill(c, `Seg · ${label} · crypto · tag`, "Cifrado", "ok"),
        chars: 78,
      }),
    ]),
    row(`Seg · ${label} · grid`, { w: "fill", gap: 14, align: "start" }, [
      col(`Seg · ${label} · senha`, { w: "fill", gap: 12, pad: 18, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
        cardHeader(c, `Seg · ${label} · senha · cab`, { d: KEY, tone: "neutral", title: "Senha" }),
        secretInput(c, `Seg · ${label} · atual`, "Senha atual"),
        secretInput(c, `Seg · ${label} · nova`, "Senha nova", "0 caracteres. Use 12 ou mais."),
        secretInput(c, `Seg · ${label} · rep`, "Repita a senha nova"),
        hr(c, `Seg · ${label} · senha · hr`),
        row(`Seg · ${label} · senha · rod`, { w: "fill" }, [
          smallBtn(c, `Seg · ${label} · senha · btn`, "Trocar a senha", "primary"),
        ]),
      ]),
      col(`Seg · ${label} · col2`, { w: "fill", gap: 14 }, [
        col(`Seg · ${label} · codigos`, { w: "fill", gap: 12, pad: 18, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
          cardHeader(c, `Seg · ${label} · cod · cab`, {
            d: TICKET,
            tone: "neutral",
            title: "Códigos de recuperação",
            description: "Cada código abre o Paprika uma vez se você esquecer a senha. Gerar novos invalida os antigos.",
            aside: pill(c, `Seg · ${label} · cod · tag`, "Restam 5 de 6", "warn"),
            chars: 40,
          }),
          hr(c, `Seg · ${label} · cod · hr`),
          row(`Seg · ${label} · cod · rod`, { w: "fill" }, [
            smallBtn(c, `Seg · ${label} · cod · btn`, "Gerar novos códigos", "secondary"),
          ]),
        ]),
        col(`Seg · ${label} · 2fa`, { w: "fill", gap: 12, pad: 18, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
          cardHeader(c, `Seg · ${label} · 2fa · cab`, {
            d: PHONE,
            tone: "ok",
            title: "Verificação em duas etapas",
            description: "Ligada. Um código de recuperação ainda destrava sem o celular.",
            aside: pill(c, `Seg · ${label} · 2fa · tag`, "Ligada", "ok"),
            chars: 40,
          }),
          secretInput(c, `Seg · ${label} · 2fa · inp`, "Senha atual, para desligar"),
          hr(c, `Seg · ${label} · 2fa · hr`),
          row(`Seg · ${label} · 2fa · rod`, { w: "fill" }, [
            smallBtn(c, `Seg · ${label} · 2fa · btn`, "Desligar", "danger"),
          ]),
        ]),
      ]),
    ]),
    col(`Seg · ${label} · sessoes`, { w: "fill", gap: 12, pad: 18, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
      cardHeader(c, `Seg · ${label} · sess · cab`, { d: MONITOR, tone: "neutral", title: "Sessões abertas" }),
      col(`Seg · ${label} · sess · lista`, { w: "fill", radius: 10, fill: c.bg, stroke: { color: c.line, width: 1 }, clip: true }, [
        row(`Seg · ${label} · sess · r1`, { w: "fill", gap: 10, pad: [10, 14, 10, 14] }, [
          col(`Seg · ${label} · sess · r1 · t`, { w: "fill", gap: 2 }, [
            T(`Seg · ${label} · sess · r1 · dev`, "Chrome · Linux", { fontSize: 13, fontWeight: 600, color: c.ink }),
            T(`Seg · ${label} · sess · r1 · meta`, "172.23.0.1 · agora", { fontSize: 12, color: c.muted }),
          ]),
          pill(c, `Seg · ${label} · sess · vc`, "você", "ok"),
        ]),
      ]),
      hr(c, `Seg · ${label} · sess · hr`),
      row(`Seg · ${label} · sess · rod`, { w: "fill", gap: 8 }, [
        smallBtn(c, `Seg · ${label} · sess · out`, "Encerrar as outras", "off"),
        smallBtn(c, `Seg · ${label} · sess · travar`, "Travar agora", "danger"),
        T(`Seg · ${label} · sess · vazio`, "Nenhuma outra sessão aberta.", { width: "fill", textAlign: "right", fontSize: 12, color: c.muted }),
      ]),
    ]),
  ]);
}

// ── 3. VISÃO GERAL › ARQUIVADOS ──────────────────────────────────────────────
function archivedView(c, label) {
  const miniCard = (name, title, meta, tagLabel) =>
    col(name, { w: "fill", radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 }, clip: true }, [
      {
        type: "frame",
        name: `${name} · thumb`,
        width: "fill",
        height: 84,
        fill: c.surface,
        layout: { mode: "row", gap: 0, padding: 0, align: "center", justify: "center", wrap: false },
        children: [T(`${name} · init`, title[0], { fontSize: 22, fontWeight: 800, color: c.muted })],
      },
      col(`${name} · corpo`, { w: "fill", gap: 4, pad: 12 }, [
        row(`${name} · l1`, { w: "fill", gap: 6 }, [
          T(`${name} · t`, title, { width: "fill", fontSize: 13, fontWeight: 700, color: c.ink }),
          pill(c, `${name} · tag`, tagLabel, "off"),
        ]),
        T(`${name} · m`, meta, { width: "fill", fontSize: 12, color: c.muted }),
      ]),
    ]);

  return col(`Arquivados · ${label}`, { gap: 18 }, [
    shell(c, `Arquivados · ${label} · vazio`, 700, [
      row(`Arq · ${label} · v · cab`, { w: "fill", gap: 12 }, [
        iconBadge(c, `Arq · ${label} · v · ic`, ARCHIVE, "neutral"),
        T(`Arq · ${label} · v · h1`, "Arquivados", { fontSize: 22, fontWeight: 800, color: c.ink }),
      ]),
      col(`Arq · ${label} · vazio · card`, { w: "fill", gap: 8, pad: [32, 24, 32, 24], radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 }, align: "center" }, [
        iconBadge(c, `Arq · ${label} · vazio · ic`, ARCHIVE, "neutral"),
        T(`Arq · ${label} · vazio · t`, "Nenhum workspace arquivado.", { fontSize: 14, fontWeight: 600, color: c.ink }),
        T(`Arq · ${label} · vazio · dica`, "Workspaces e bibliotecas arquivados aparecem aqui para restaurar ou excluir depois.", { fontSize: 12, color: c.muted }),
      ]),
    ]),
    shell(c, `Arquivados · ${label} · cheio`, 700, [
      row(`Arq · ${label} · c · cab`, { w: "fill", gap: 12, align: "start" }, [
        iconBadge(c, `Arq · ${label} · c · ic`, ARCHIVE, "neutral"),
        col(`Arq · ${label} · c · tx`, { w: "fill", gap: 4 }, [
          T(`Arq · ${label} · c · h1`, "Arquivados", { fontSize: 22, fontWeight: 800, color: c.ink }),
          T(`Arq · ${label} · c · lead`, "2 workspaces arquivados. 1 biblioteca arquivada.", { fontSize: 13, color: c.muted }),
        ]),
      ]),
      col(`Arq · ${label} · sec1`, { w: "fill", gap: 8 }, [
        T(`Arq · ${label} · sec1 · rot`, "WORKSPACES", { fontSize: 12, fontWeight: 700, letterSpacing: 0.4, color: c.muted }),
        row(`Arq · ${label} · sec1 · grid`, { w: "fill", gap: 14 }, [
          miniCard(`Arq · ${label} · w1`, "Marca antiga", "412 nós · há 40 dias", "arquivado"),
          miniCard(`Arq · ${label} · w2`, "Landing 2025", "98 nós · há 3 meses", "arquivado"),
        ]),
      ]),
      col(`Arq · ${label} · sec2`, { w: "fill", gap: 8 }, [
        T(`Arq · ${label} · sec2 · rot`, "BIBLIOTECAS", { fontSize: 12, fontWeight: 700, letterSpacing: 0.4, color: c.muted }),
        row(`Arq · ${label} · sec2 · grid`, { w: "fill", gap: 14 }, [
          miniCard(`Arq · ${label} · l1`, "Ícones v1", "34 componentes · v2", "arquivada"),
          { type: "frame", name: `Arq · ${label} · sp`, width: "fill", height: 1, fill: "rgba(0,0,0,0)" },
        ]),
      ]),
    ]),
  ]);
}

// ── 4. COMUNIDADE › EXPLORAR ─────────────────────────────────────────────────
function exploreView(c, label) {
  const header = (name) =>
    row(name, { w: "fill", gap: 14, align: "start" }, [
      row(`${name} · esq`, { w: "fill", gap: 12, align: "start" }, [
        iconBadge(c, `${name} · ic`, GLOBE, "ok"),
        col(`${name} · tx`, { w: "fill", gap: 4 }, [
          row(`${name} · l1`, { gap: 10 }, [
            T(`${name} · h1`, "Explorar", { fontSize: 22, fontWeight: 800, color: c.ink }),
            pill(c, `${name} · st`, "Ligado", "ok"),
          ]),
          wrapped(`${name} · lead`, "Bibliotecas anunciadas por outras pessoas. Nada aqui foi revisado pelo Paprika: confira a licença e o publicador antes de instalar.", { fontSize: 13, color: c.muted, chars: 76 }),
        ]),
      ]),
      smallBtn(c, `${name} · off`, "Desligar", "danger"),
    ]);

  const statusCard = (name, text, live) =>
    row(name, { w: "fill", gap: 10, pad: [12, 16, 12, 16], radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
      { type: "ellipse", name: `${name} · dot`, width: 8, height: 8, fill: live ? c.okInk : c.muted },
      T(`${name} · tx`, text, { width: "fill", fontSize: 13, fontWeight: 500, color: c.ink }),
    ]);

  const galleryCard = (name, title, pub, meta, tagName, installed) =>
    col(name, { w: "fill", gap: 10, pad: 14, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
      row(`${name} · topo`, { w: "fill", gap: 10 }, [
        iconBadge(c, `${name} · ic`, LIB, installed ? "ok" : "select"),
        col(`${name} · id`, { w: "fill", gap: 2 }, [
          T(`${name} · t`, title, { width: "fill", fontSize: 14, fontWeight: 700, color: c.ink }),
          T(`${name} · p`, pub, { width: "fill", fontSize: 12, color: c.muted }),
        ]),
      ]),
      T(`${name} · meta`, meta, { width: "fill", fontSize: 12, color: c.muted }),
      hr(c, `${name} · hr`),
      row(`${name} · tags`, { w: "fill", gap: 6 }, [
        pill(c, `${name} · tg1`, tagName, "neutral"),
        pill(c, `${name} · tg2`, installed ? "Instalada" : "De fora", installed ? "ok" : "select"),
      ]),
    ]);

  return col(`Explorar · ${label}`, { gap: 18 }, [
    shell(c, `Explorar · ${label} · vazio`, 740, [
      header(`Exp · ${label} · v · cab`),
      statusCard(`Exp · ${label} · v · st`, "0 pares", true),
      tabs(c, `Exp · ${label} · v · abas`, ["Galeria", "Suas bibliotecas (1)"], 0),
      col(`Exp · ${label} · v · busca`, { w: "fill", gap: 10, pad: 14, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
        row(`Exp · ${label} · v · inp`, { w: "fill", h: 36, gap: 8, pad: [0, 12, 0, 12], radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
          icon(`Exp · ${label} · v · lupa`, SEARCH, c.muted, 14),
          T(`Exp · ${label} · v · ph`, "Nome, descrição ou tag", { width: "fill", fontSize: 13, color: c.muted }),
        ]),
      ]),
      col(`Exp · ${label} · v · empty`, { w: "fill", gap: 8, pad: [26, 20, 26, 20], radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 }, align: "center" }, [
        iconBadge(c, `Exp · ${label} · v · eic`, GLOBE, "neutral"),
        T(`Exp · ${label} · v · etx`, "Nada ouvido ainda. As entradas chegam enquanto o Paprika roda, pelos pares do tópico.", { fontSize: 13, color: c.muted }),
      ]),
    ]),
    shell(c, `Explorar · ${label} · cheio`, 740, [
      statusCard(`Exp · ${label} · c · st`, "14 pares", true),
      col(`Exp · ${label} · c · busca`, { w: "fill", gap: 10, pad: 14, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
        row(`Exp · ${label} · c · inp`, { w: "fill", h: 36, gap: 8, pad: [0, 12, 0, 12], radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
          icon(`Exp · ${label} · c · lupa`, SEARCH, c.muted, 14),
          T(`Exp · ${label} · c · ph`, "Nome, descrição ou tag", { width: "fill", fontSize: 13, color: c.muted }),
        ]),
        hr(c, `Exp · ${label} · c · hr`),
        row(`Exp · ${label} · c · tags`, { w: "fill", gap: 6 }, [
          pill(c, `Exp · ${label} · t0`, "Todas", "select"),
          pill(c, `Exp · ${label} · t1`, "icones", "neutral"),
          pill(c, `Exp · ${label} · t2`, "marca", "neutral"),
          pill(c, `Exp · ${label} · t3`, "mapas", "neutral"),
        ]),
      ]),
      row(`Exp · ${label} · c · grid`, { w: "fill", gap: 14, align: "start" }, [
        galleryCard(`Exp · ${label} · g1`, "Ícones Lúcidos", "chave P1/A", "312 componentes · MIT", "icones", false),
        galleryCard(`Exp · ${label} · g2`, "Traço Fino", "chave P2/B", "148 componentes · CC-BY-4.0", "marca", true),
      ]),
      col(`Exp · ${label} · c · suas`, { w: "fill", radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 }, clip: true }, [
        row(`Exp · ${label} · s1`, { w: "fill", gap: 12, pad: [12, 16, 12, 16] }, [
          iconBadge(c, `Exp · ${label} · s1 · ic`, LIB, "ok"),
          col(`Exp · ${label} · s1 · tx`, { w: "fill", gap: 3 }, [
            row(`Exp · ${label} · s1 · l1`, { gap: 6 }, [
              T(`Exp · ${label} · s1 · t`, "Marca Paprika", { fontSize: 13, fontWeight: 700, color: c.ink }),
              pill(c, `Exp · ${label} · s1 · v`, "v3", "neutral"),
              pill(c, `Exp · ${label} · s1 · st`, "Anunciada", "ok"),
            ]),
            T(`Exp · ${label} · s1 · m`, "ui, marca · CC-BY-4.0 · último anúncio 08/12", { width: "fill", fontSize: 12, color: c.muted }),
          ]),
          smallBtn(c, `Exp · ${label} · s1 · btn`, "Retirar", "danger"),
        ]),
        hr(c, `Exp · ${label} · s · hr`),
        row(`Exp · ${label} · s2`, { w: "fill", gap: 12, pad: [12, 16, 12, 16] }, [
          iconBadge(c, `Exp · ${label} · s2 · ic`, LIB, "neutral"),
          col(`Exp · ${label} · s2 · tx`, { w: "fill", gap: 3 }, [
            row(`Exp · ${label} · s2 · l1`, { gap: 6 }, [
              T(`Exp · ${label} · s2 · t`, "Ícones Paprika", { fontSize: 13, fontWeight: 700, color: c.ink }),
              pill(c, `Exp · ${label} · s2 · v`, "v1", "neutral"),
            ]),
            T(`Exp · ${label} · s2 · m`, "Só neste Paprika", { width: "fill", fontSize: 12, color: c.muted }),
          ]),
          smallBtn(c, `Exp · ${label} · s2 · btn`, "Anunciar…", "primary"),
        ]),
      ]),
    ]),
  ]);
}

const boards = [
  {
    key: "perfil",
    label: "1 · Configurações › Perfil",
    tree: boardWrap(
      "1 · Configurações › Perfil (escuro e claro)",
      "Emblemas nos cards, avatar alinhado ao campo Nome, ações ancoradas num rodapé com hairline e bloco monospace mais limpo.",
      [profileView(THEMES.dark, "escuro"), profileView(THEMES.light, "claro")],
    ),
  },
  {
    key: "seguranca",
    label: "2 · Configurações › Segurança",
    tree: boardWrap(
      "2 · Configurações › Segurança (escuro e claro)",
      "Emblemas semânticos em todos os cards, tag de códigos no aside, botões compactos em rodapés com hairline e lista de sessões em container inset.",
      [securityView(THEMES.dark, "escuro"), securityView(THEMES.light, "claro")],
    ),
  },
  {
    key: "arquivados",
    label: "3 · Visão geral › Arquivados",
    tree: boardWrap(
      "3 · Visão geral › Arquivados (escuro e claro)",
      "Cabeçalho com emblema Archive sem 'Novo workspace' deslocado, estado vazio tracejado com orientação e seções claras quando preenchido.",
      [archivedView(THEMES.dark, "escuro"), archivedView(THEMES.light, "claro")],
    ),
  },
  {
    key: "explorar",
    label: "4 · Comunidade › Explorar",
    tree: boardWrap(
      "4 · Comunidade › Explorar (escuro e claro)",
      "Alinhado a Federações (F2P): emblema Globe, Desligar destrutivo no topo, card de status (0 pares), busca+tags em card único, vazio tracejado e cards de galeria limpos.",
      [exploreView(THEMES.dark, "escuro"), exploreView(THEMES.light, "claro")],
    ),
  },
];

const { pageId, roots } = await redrawBoardPage(call, "Hierarquia visual · 4 telas", boards);
console.log(textOf(await call("lint_design", { rootIds: roots.map((r) => r.id), issues: false })));
if (args.png === "sim") await saveBoardShots(call, "visual-hierarchy-4screens", roots, (r) => `${r.key}.png`);
console.log(JSON.stringify({ pageId, roots }));
await close();
