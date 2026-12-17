#!/usr/bin/env node
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T } from "./board-mcp.mjs";
import { note, THEMES } from "./board-kit.mjs";

const args = boardArgs("draw-segmented-control-padding.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard("segmented-control-padding", args.url, args.workspace);

const palette = (c) => {
  const isDark = c.suffix === "escuro";
  return {
    ...c,
    field: isDark ? "#686E84" : "#978A7B",
    action: isDark ? "#CC3A27" : "#C4321F",
    onAction: "#FFFFFF",
    greenBg: isDark ? "#243B3D" : "#E2EFE6",
    greenText: isDark ? "#45B663" : "#287840",
    redBg: isDark ? "#482B36" : "#FCE7E6",
    redText: isDark ? "#F27766" : "#CD291D",
  };
};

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

const segmentedBefore = (p, name) =>
  row(
    name,
    {
      h: 30,
      pad: 1,
      gap: 2,
      radius: 6,
      fill: p.bg,
      stroke: { color: p.field, width: 1 },
      align: "center",
    },
    [
      row(
        `${name} · ativo`,
        { h: 24, pad: [0, 12], radius: 4, fill: p.surface, stroke: { color: p.field, width: 1 }, align: "center" },
        [T("estavel", "Estável", { fontSize: 12, fontWeight: 600, color: p.ink, lineHeight: 1.2 })],
      ),
      row(`${name} · inativo`, { h: 24, pad: [0, 12], radius: 4, align: "center" }, [
        T("beta", "Beta", { fontSize: 12, fontWeight: 500, color: p.muted, lineHeight: 1.2 }),
      ]),
    ],
  );

const segmentedAfter = (p, name, { h = 32, pad = 3, radius = 8, itemH = 24, itemRadius = 4, items = ["Estável", "Beta"] } = {}) =>
  row(
    name,
    {
      h,
      pad,
      gap: 2,
      radius,
      fill: p.bg,
      stroke: { color: p.field, width: 1 },
      align: "center",
    },
    items.map((label, i) =>
      row(
        `${name} · ${label}`,
        {
          h: itemH,
          pad: [0, 12],
          radius: itemRadius,
          ...(i === 0 ? { fill: p.surface, stroke: { color: p.field, width: 1 } } : {}),
          align: "center",
        },
        [
          T(`${name} · ${label} · txt`, label, {
            fontSize: 12,
            fontWeight: i === 0 ? 600 : 500,
            color: i === 0 ? p.ink : p.muted,
            lineHeight: 1.2,
          }),
        ],
      ),
    ),
  );

const aboutPreview = (p, name, control) =>
  col(
    name,
    {
      w: 496,
      pad: 24,
      gap: 16,
      radius: 14,
      fill: p.panel,
      stroke: { color: p.line, width: 1 },
    },
    [
      T(`${name} · título`, "Sobre o Paprika", { fontSize: 17, fontWeight: 700, color: p.ink, lineHeight: 1.3 }),
      spreadRow(`${name} · topo`, { gap: 12 }, [
        T(`${name} · ver`, "Versão 1.6.0 · App Desktop", { fontSize: 14, fontWeight: 600, color: p.ink, lineHeight: 1.3 }),
        row(`${name} · badges`, { gap: 6 }, [
          row("render-ok", { h: 22, pad: [0, 9], radius: 999, fill: p.greenBg, align: "center" }, [
            T("r", "render ok", { fontSize: 12, fontWeight: 600, color: p.greenText, lineHeight: 1.2 }),
          ]),
          row("sync-ok", { h: 22, pad: [0, 9], radius: 999, fill: p.greenBg, align: "center" }, [
            T("s", "sync ok", { fontSize: 12, fontWeight: 600, color: p.greenText, lineHeight: 1.2 }),
          ]),
        ]),
      ]),
      { type: "rect", name: `${name} · div`, width: "fill", height: 1, fill: p.line },
      spreadRow(`${name} · canal`, { gap: 16, align: "center" }, [
        col(`${name} · canal · texto`, { w: 280, gap: 4 }, [
          T("c-t", "Canal de atualizações", { fontSize: 14, fontWeight: 600, color: p.ink, lineHeight: 1.3 }),
          T("c-d", "Estável para uso diário; Beta recebe prévias assinadas.", {
            fontSize: 12,
            color: p.muted,
            lineHeight: 1.45,
            width: 280,
          }),
        ]),
        control,
      ]),
    ],
  );

const board = (c) => {
  const p = palette(c);
  return col(
    `SegmentedControl · ${p.suffix}`,
    {
      w: 1096,
      pad: 36,
      gap: 24,
      radius: 16,
      fill: p.bg,
      stroke: { color: p.line, width: 1 },
    },
    [
      col("cabeçalho", { w: "fill", gap: 6 }, [
        T("título", `SegmentedControl · padding simétrico (${p.suffix})`, { fontSize: 22, fontWeight: 700, color: p.ink, lineHeight: 1.25 }),
        T(
          "resumo",
          "Corrige o componente base SegmentedControl: sai p-px + h-6 assimétrico (1 px nas laterais, 2 px no topo) e entra h-8 p-0.75 rounded-lg (3 px nos 4 lados, raio concêntrico de 4 px) + item h-full.",
          { fontSize: 13, color: p.muted, lineHeight: 1.45, width: 1020 },
        ),
      ]),
      row("comparação", { w: "fill", gap: 24, align: "start" }, [
        col("antes · bloco", { w: 496, gap: 10 }, [
          row("antes · tag", { gap: 8, align: "center" }, [
            row("pill-a", { h: 22, pad: [0, 9], radius: 999, fill: p.redBg, align: "center" }, [
              T("pa", "Antes", { fontSize: 12, fontWeight: 600, color: p.redText, lineHeight: 1.2 }),
            ]),
            T("antes · label", "h-7.5 p-px (1 px lateral vs 2 px vertical)", { fontSize: 12, fontWeight: 600, color: p.muted, lineHeight: 1.3 }),
          ]),
          aboutPreview(p, "sobre · antes", segmentedBefore(p, "seg-antes")),
        ]),
        col("depois · bloco", { w: 496, gap: 10 }, [
          row("depois · tag", { gap: 8, align: "center" }, [
            row("pill-d", { h: 22, pad: [0, 9], radius: 999, fill: p.greenBg, align: "center" }, [
              T("pd", "Depois", { fontSize: 12, fontWeight: 600, color: p.greenText, lineHeight: 1.2 }),
            ]),
            T("depois · label", "h-8 p-0.75 rounded-lg + item h-full (3 px simétricos)", { fontSize: 12, fontWeight: 600, color: p.muted, lineHeight: 1.3 }),
          ]),
          aboutPreview(p, "sobre · depois", segmentedAfter(p, "seg-depois")),
        ]),
      ]),
      row("variantes", { w: "fill", pad: 16, gap: 28, radius: 12, fill: p.panel, stroke: { color: p.line, width: 1 }, align: "center" }, [
        col("v-md", { gap: 6 }, [
          T("v-md-l", "size='md' · h-8 p-0.75 rounded-lg (3 px)", { fontSize: 12, fontWeight: 600, color: p.muted, lineHeight: 1.3 }),
          segmentedAfter(p, "var-md", { h: 32, pad: 3, radius: 8, itemH: 24, itemRadius: 4, items: ["Estável", "Beta"] }),
        ]),
        col("v-sm", { gap: 6 }, [
          T("v-sm-l", "size='sm' · h-7 p-0.5 rounded-md (2 px)", { fontSize: 12, fontWeight: 600, color: p.muted, lineHeight: 1.3 }),
          segmentedAfter(p, "var-sm", { h: 28, pad: 2, radius: 6, itemH: 22, itemRadius: 4, items: ["PNG", "SVG", "PDF"] }),
        ]),
      ]),
      col("notas · lista", { w: "fill", gap: 4 }, [
        note(p, "n1", "1. Matemática concêntrica: md tem rounded-lg (8 px) - 1 px borda - 3 px padding (p-0.75) = 4 px exatos (rounded-sm) no indicador ativo."),
        note(p, "n2", "2. SegmentedControlItem usa h-full em vez de h-6 fixo: preenche a caixa interna exata em md (24 px) e sm (22 px), corrigindo também o overflow de 2 px no ExportImage."),
        note(p, "n3", "3. Em AboutDialog, SegmentedControl recebe shrink-0 para nunca comprimir em larguras menores."),
      ]),
    ],
  );
};

const { roots } = await redrawBoardPage(call, "SegmentedControl · padding simétrico", [
  { tree: board(THEMES.dark), label: "board segmented dark", suffix: "escuro" },
  { tree: board(THEMES.light), label: "board segmented light", suffix: "claro" },
]);

const lint = await call("lint_design", { rootIds: roots.map((r) => r.id) });
console.log("lint_design:", JSON.stringify(lint.structuredContent?.counts));
if (lint.structuredContent?.groups?.some((g) => g.rule === "layout-overflow" || g.severity === "error")) {
  console.log(JSON.stringify(lint.structuredContent?.groups, null, 2));
}

if (args.png) {
  await saveBoardShots(call, "segmented-control-padding", roots, (r) => `segmented-control-padding-${r.suffix}.png`);
}

await close();
