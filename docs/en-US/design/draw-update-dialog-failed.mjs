#!/usr/bin/env node
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T } from "./board-mcp.mjs";
import { note, THEMES } from "./board-kit.mjs";

const args = boardArgs("draw-update-dialog-failed.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard("update-dialog-failed", args.url, args.workspace);

const CLOSE_X = "M6 6l12 12 M18 6L6 18";
const SHIELD_CHECK = "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z M9 12l2 2 4-4";
const ALERT_TRIANGLE = "M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z M12 9v4 M12 17h.01";
const EXT_LINK = "M15 3h6v6 M10 14 21 3 M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6";

const palette = (c) => {
  const isDark = c.suffix === "escuro";
  return {
    ...c,
    action: isDark ? "#CC3A27" : "#C4321F",
    onAction: "#FFFFFF",
    greenBg: isDark ? "#243B3D" : "#E2EFE6",
    greenBorder: isDark ? "#3FA75B" : "#2A7E43",
    greenText: isDark ? "#45B663" : "#287840",
    redBg: isDark ? "#482B36" : "#FCE7E6",
    redBorder: isDark ? "#EF5743" : "#D62B1E",
    redText: isDark ? "#F27766" : "#CD291D",
    codeBg: isDark ? "#141827" : "#FBF4E6",
    selectLink: isDark ? "#4CC7D8" : "#177A87",
  };
};

const icon = (name, d, color, size = 14, width = 1.9) => ({
  type: "path",
  name,
  width: size,
  height: size,
  viewBox: [0, 0, 24, 24],
  d,
  stroke: { color, width },
  strokeCap: "round",
  strokeJoin: "round",
});

const spreadRow = (name, o, children) => ({
  type: "frame",
  name,
  width: o.w ?? "fill",
  height: o.h ?? "hug",
  ...(o.fill !== undefined ? { fill: o.fill } : {}),
  ...(o.stroke !== undefined ? { stroke: o.stroke } : {}),
  ...(o.radius !== undefined ? { radius: o.radius } : {}),
  layout: { mode: "row", gap: o.gap ?? 8, padding: o.pad ?? 0, align: o.align ?? "center", justify: "between", wrap: false },
  children,
});

const button = (p, name, label, variant = "secondary", trailingIcon = null) => {
  const isPrimary = variant === "primary";
  const isGhost = variant === "ghost";
  return row(
    name,
    {
      h: 36,
      pad: isGhost ? [0, 8] : [0, 14],
      gap: 6,
      radius: 8,
      fill: isPrimary ? p.action : isGhost ? undefined : p.surface,
      stroke: isPrimary || isGhost ? undefined : { color: p.line, width: 1 },
      align: "center",
    },
    [
      T(`${name} · texto`, label, {
        fontSize: 13,
        fontWeight: isPrimary ? 600 : 500,
        color: isPrimary ? p.onAction : isGhost ? p.muted : p.ink,
        lineHeight: 1.2,
      }),
      ...(trailingIcon ? [trailingIcon] : []),
    ],
  );
};

const modalShell = (p, { name, label, statusBlock, primaryLabel, primaryIcon = false }) =>
  col(`${name} · container`, { w: 528, gap: 10 }, [
    T(`${name} · rótulo`, label, { fontSize: 12, fontWeight: 600, color: p.muted, lineHeight: 1.3 }),
    col(
      name,
      {
        w: 528,
        pad: 24,
        gap: 16,
        radius: 14,
        fill: p.panel,
        stroke: { color: p.line, width: 1 },
      },
      [
        spreadRow(`${name} · cabeçalho`, { align: "start", gap: 12 }, [
          col(`${name} · títulos`, { w: "fill", gap: 6 }, [
            T(`${name} · título`, "Paprika 1.6.0 está disponível", { fontSize: 17, fontWeight: 700, color: p.ink, lineHeight: 1.3 }),
            T(`${name} · subtítulo`, "Instalado: 1.5.1 · Canal Estável · manifesto assinado", { fontSize: 13, color: p.muted, lineHeight: 1.4 }),
          ]),
          row(`${name} · fechar`, { w: 28, h: 28, radius: 6, pad: 6, align: "center" }, [icon("x", CLOSE_X, p.muted, 15, 2)]),
        ]),
        row(`${name} · selo`, { h: 24, pad: [0, 10], radius: 999, fill: p.greenBg, align: "center" }, [
          T("selo", "Assinado", { fontSize: 12, fontWeight: 600, color: p.greenText, lineHeight: 1.2 }),
        ]),
        row(
          `${name} · confiança`,
          {
            w: "fill",
            pad: [12, 14],
            gap: 10,
            radius: 8,
            fill: p.greenBg,
            stroke: { color: p.greenBorder, width: 1 },
            align: "start",
          },
          [
            icon("escudo", SHIELD_CHECK, p.greenText, 16, 1.9),
        T(
          "confiança · texto",
          "Pacote verificado pela chave pública do atualizador. Se a nova versão falhar ao abrir, o Paprika restaura a 1.5.1 automaticamente.",
          { fontSize: 13, fontWeight: 600, color: p.greenText, lineHeight: 1.45, width: 424 },
        ),
          ],
        ),
        statusBlock,
        spreadRow(`${name} · links`, { align: "center", gap: 12 }, [
          row("notas", { gap: 5, align: "center" }, [
            T("notas · texto", "O que mudou na 1.6.0 (GitHub)", { fontSize: 13, fontWeight: 600, color: p.selectLink, lineHeight: 1.3 }),
            icon("ext", EXT_LINK, p.selectLink, 13, 2),
          ]),
          T("manual", "Baixar manualmente no GitHub Releases", { fontSize: 12, color: p.muted, lineHeight: 1.3 }),
        ]),
        spreadRow(`${name} · rodapé`, { align: "center", gap: 8 }, [
          button(p, "pular", "Pular esta versão", "ghost"),
          row("ações primárias", { gap: 8, align: "center" }, [
            button(p, "depois", "Depois", "secondary"),
            button(
              p,
              "primária",
              primaryLabel,
              "primary",
              primaryIcon ? icon("ext-btn", EXT_LINK, p.onAction, 14, 2) : null,
            ),
          ]),
        ]),
      ],
    ),
  ]);

const failedBlock = (p) =>
  col(
    "estado · erro",
    {
      w: "fill",
      pad: 12,
      gap: 8,
      radius: 8,
      fill: p.redBg,
      stroke: { color: p.redBorder, width: 1 },
    },
    [
      row("erro · título", { w: "fill", gap: 8, align: "start" }, [
        icon("alerta", ALERT_TRIANGLE, p.redText, 16, 2),
        col("erro · texto", { w: "fill", gap: 4 }, [
          T("erro · headline", "Não foi possível preparar o backup pré-atualização", {
            fontSize: 13,
            fontWeight: 700,
            color: p.redText,
            lineHeight: 1.35,
            width: "fill",
          }),
          T(
            "erro · descrição",
            "A atualização não foi iniciada e seus dados continuam intactos. Tente novamente ou baixe manualmente no GitHub Releases.",
            { fontSize: 12, color: p.ink, lineHeight: 1.45, width: 424 },
          ),
        ]),
      ]),
      col("erro · detalhe técnico", { w: "fill", pad: [8, 10], radius: 6, fill: p.codeBg, stroke: { color: p.line, width: 1 } }, [
        T("erro · mensagem", "creating pre-update backup: sqlite3: unable to open database file", {
          fontSize: 12,
          fontFamily: "JetBrains Mono",
          color: p.redText,
          lineHeight: 1.45,
          width: 432,
        }),
      ]),
    ],
  );

const readyBlock = (p) =>
  col("estado · pronto", { w: "fill", pad: 12, gap: 8, radius: 8, fill: p.surface, stroke: { color: p.line, width: 1 } }, [
    spreadRow("progresso · cabeçalho", { align: "center" }, [
      T("progresso · texto", "Pronto para reiniciar e aplicar 1.6.0.", { fontSize: 12, fontWeight: 600, color: p.ink, lineHeight: 1.3 }),
      T("progresso · pct", "100%", { fontSize: 12, fontFamily: "JetBrains Mono", color: p.muted, lineHeight: 1.3 }),
    ]),
    { type: "rect", name: "progresso · barra", width: "fill", height: 8, radius: 999, fill: p.select },
    T("progresso · dica", "Backup versionado (1.5.1 → 1.6.0) criado antes da troca e listado em Configurações › Backups.", {
      fontSize: 12,
      color: p.muted,
      lineHeight: 1.45,
      width: 454,
    }),
  ]);

const board = (c) => {
  const p = palette(c);
  return col(
    `Atualização desktop · ${p.suffix}`,
    {
      w: 1164,
      pad: 36,
      gap: 24,
      radius: 16,
      fill: p.bg,
      stroke: { color: p.line, width: 1 },
    },
    [
      col("cabeçalho", { w: "fill", gap: 6 }, [
        T("título", `Modal de atualização desktop · ${p.suffix}`, { fontSize: 22, fontWeight: 700, color: p.ink, lineHeight: 1.25 }),
        T(
          "resumo",
          "Corrige quebra do rodapé (w-132 + flex-wrap + Pular em ghost à esquerda), remove outline laranja do WebKitGTK e impede falso 100% quando o backup falha.",
          { fontSize: 13, color: p.muted, lineHeight: 1.45, width: "fill" },
        ),
      ]),
      row("comparação", { w: "fill", gap: 24, align: "start" }, [
        modalShell(p, {
          name: "modal · falha",
          label: "1. Falha no backup (não exibe 100% nem troca o CTA para download)",
          statusBlock: failedBlock(p),
          primaryLabel: "Tentar novamente",
          primaryIcon: false,
        }),
        modalShell(p, {
          name: "modal · pronto",
          label: "2. Backup concluído (100% · os 3 botões cabem numa linha sem corte)",
          statusBlock: readyBlock(p),
          primaryLabel: "Abrir página de download",
          primaryIcon: true,
        }),
      ]),
      col("notas · lista", { w: "fill", gap: 4 }, [
        note(p, "n1", "1. Bug de estado: prepare.run() devolve boolean; só marca backupReady = true quando retornar true."),
        note(p, "n2", "2. Erro estruturado: NoticeCard danger substitui a barra de progresso quando há erro, com detalhe técnico quebrável e CTA 'Tentar novamente'."),
        note(p, "n3", "3. Rodapé resiliente: Dialog ganha flex-wrap globalmente; modal desktop sobe para 528 px com 'Pular esta versão' (ghost, me-auto) + 'Depois' + CTA."),
        note(p, "n4", "4. Focus outline: dialogSurfaceClasses recebe outline-none para eliminar a borda laranja do WebKitGTK ao abrir."),
      ]),
    ],
  );
};

const { roots } = await redrawBoardPage(call, "Atualização desktop · erro e rodapé", [
  { tree: board(THEMES.dark), label: "board update dialog dark", suffix: "escuro" },
  { tree: board(THEMES.light), label: "board update dialog light", suffix: "claro" },
]);

const lint = await call("lint_design", { rootIds: roots.map((r) => r.id) });
console.log("lint_design:", JSON.stringify(lint.structuredContent?.summary ?? lint.structuredContent));
if (lint.structuredContent?.summary?.errors) {
  console.log(JSON.stringify(lint.structuredContent?.issues, null, 2));
}

if (args.png) {
  await saveBoardShots(call, "update-dialog-failed", roots, (r) => `update-dialog-failed-${r.suffix}.png`);
}

await close();
