import { describe, expect, it } from "vitest";
import {
  applyOps,
  createDocument,
  exportAngular,
  exportCssModules,
  exportFontPlan,
  exportReact,
  exportSvelte,
  exportTailwind,
  renderHTML,
  renderTailwindHTML,
  type FontAsset,
} from "../src/index.js";

const WORKSPACE_FONT: FontAsset = {
  family: "Acme Brand",
  weight: 400,
  italic: false,
  format: "woff2",
  src: "data:font/woff2;base64,d09GMg==",
  fileName: "AcmeBrand-Regular.woff2",
};

const UNUSED_FONT: FontAsset = {
  family: "Unused Display",
  weight: 700,
  italic: false,
  format: "ttf",
  src: "data:font/ttf;base64,AAEAAA==",
  fileName: "Unused.ttf",
};

function fontDoc() {
  return applyOps(createDocument("Fonts Export", "fdoc"), [
    { op: "set_fonts", fonts: { "acme-400": WORKSPACE_FONT, "unused-700": UNUSED_FONT } },
    {
      op: "create",
      parentId: null,
      node: {
        id: "card",
        type: "frame",
        name: "Hero Card",
        x: 0,
        y: 0,
        width: 360,
        height: 180,
        fill: "#ffffff",
        children: [
          {
            id: "t-ws",
            type: "text",
            name: "Headline",
            text: "Acme Brand",
            fontFamily: "Acme Brand, sans-serif",
            fontSize: 28,
            fontWeight: 400,
            color: "#111111",
            x: 16,
            y: 16,
            width: 320,
            height: 36,
          },
          {
            id: "t-google",
            type: "text",
            name: "Sub",
            text: "Hello italic bold",
            fontFamily: "Plus Jakarta Sans, sans-serif",
            fontSize: 16,
            fontWeight: 400,
            runs: [{ start: 6, end: 12, italic: true, fontWeight: 700 }],
            color: "#333333",
            x: 16,
            y: 64,
            width: 320,
            height: 24,
          },
          {
            id: "t-sys",
            type: "text",
            name: "System",
            text: "System fallback only",
            fontFamily: "Georgia, serif",
            fontSize: 14,
            color: "#555555",
            x: 16,
            y: 100,
            width: 320,
            height: 20,
          },
          {
            id: "t-hidden",
            type: "text",
            name: "Hidden",
            text: "Hidden font",
            fontFamily: "Playfair Display",
            visible: false,
            fontSize: 14,
            color: "#555555",
            x: 16,
            y: 130,
            width: 320,
            height: 20,
          },
        ],
      },
    },
  ]).doc;
}

describe("code export fonts option (PAP-A-155)", () => {
  it("collects Google Fonts variants and used workspace fonts only, ignoring system/hidden/unused fonts", () => {
    const doc = fontDoc();
    const linkPlan = exportFontPlan(doc, { rootId: "card", fonts: "link" });
    expect(linkPlan.googleUrl).toBe("https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:ital,wght@0,400;1,700&display=swap");
    expect(linkPlan.googleUrl).not.toContain("Georgia");
    expect(linkPlan.googleUrl).not.toContain("Playfair");
    expect(linkPlan.workspaceCss).toContain('font-family:"Acme Brand"');
    expect(linkPlan.workspaceCss).toContain('url("./fonts/AcmeBrand-Regular.woff2") format("woff2")');
    expect(linkPlan.workspaceCss).not.toContain("Unused Display");
    expect(linkPlan.files).toEqual([
      {
        path: "fonts/AcmeBrand-Regular.woff2",
        fileName: "AcmeBrand-Regular.woff2",
        family: "Acme Brand",
        weight: 400,
        italic: false,
        format: "woff2",
        src: WORKSPACE_FONT.src,
      },
    ]);

    const embedPlan = exportFontPlan(doc, { rootId: "card", fonts: "embed" });
    expect(embedPlan.googleUrl).toBe(linkPlan.googleUrl);
    expect(embedPlan.workspaceCss).toContain(`url("${WORKSPACE_FONT.src}") format("woff2")`);
    expect(embedPlan.files).toEqual([]);

    const nonePlan = exportFontPlan(doc, { rootId: "card", fonts: "none" });
    expect(nonePlan).toEqual({ googleUrl: "", workspaceCss: "", css: "", headLinks: "", files: [] });
  });

  it("wires link, embed and none across HTML, Tailwind-HTML, React, Tailwind, CSS Modules, Angular and Svelte", () => {
    const doc = fontDoc();
    const googleUrl = "https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:ital,wght@0,400;1,700&display=swap";

    // HTML
    const htmlLink = renderHTML(doc, { rootId: "card", fonts: "link" }).html;
    expect(htmlLink).toContain(`<link rel="stylesheet" href="${googleUrl.replace(/&/g, "&amp;")}">`);
    expect(htmlLink).toContain('url("./fonts/AcmeBrand-Regular.woff2")');
    const htmlEmbed = renderHTML(doc, { rootId: "card", fonts: "embed" }).html;
    expect(htmlEmbed).toContain(`url("${WORKSPACE_FONT.src}")`);
    const htmlNone = renderHTML(doc, { rootId: "card", fonts: "none" }).html;
    expect(htmlNone).not.toContain("fonts.googleapis.com");
    expect(htmlNone).not.toContain("@font-face");

    // Tailwind HTML
    const twHtml = renderTailwindHTML(doc, { rootId: "card", fonts: "link" }).html;
    expect(twHtml).toContain(`<link rel="stylesheet" href="${googleUrl.replace(/&/g, "&amp;")}">`);
    expect(twHtml).toContain('url("./fonts/AcmeBrand-Regular.woff2")');
    expect(renderTailwindHTML(doc, { rootId: "card", fonts: "none" }).html).not.toContain("@font-face");

    // React & Tailwind TSX
    const reactLink = exportReact(doc, "card", { fonts: "link" });
    expect(reactLink).toContain("export const fontsCss =");
    expect(reactLink).toContain("fonts.googleapis.com");
    expect(reactLink).toContain("./fonts/AcmeBrand-Regular.woff2");
    expect(exportReact(doc, "card", { fonts: "none" })).not.toContain("fontsCss");

    const twLink = exportTailwind(doc, "card", { fonts: "embed" });
    expect(twLink).toContain("export const fontsCss =");
    expect(twLink).toContain("data:font/woff2;base64,d09GMg==");
    expect(exportTailwind(doc, "card", { fonts: "none" })).not.toContain("fontsCss");

    // CSS Modules
    const modLink = exportCssModules(doc, "card", { fonts: "link", cssVariables: true });
    expect(modLink.css.startsWith(`@import url("${googleUrl}");`)).toBe(true);
    expect(modLink.css).toContain('url("./fonts/AcmeBrand-Regular.woff2")');
    expect(modLink.fontFiles).toHaveLength(1);
    expect(exportCssModules(doc, "card", { fonts: "none" }).css).not.toContain("@font-face");

    // Angular
    const angLink = exportAngular(doc, "card", { fonts: "link" });
    expect(angLink.styles.startsWith(`@import url("${googleUrl}");`)).toBe(true);
    expect(angLink.styles).toContain('url("./fonts/AcmeBrand-Regular.woff2")');
    expect(angLink.fontFiles).toHaveLength(1);
    expect(exportAngular(doc, "card", { fonts: "embed" }).fontFiles).toBeUndefined();

    // Svelte
    const svLink = exportSvelte(doc, "card", { fonts: "link" });
    expect(svLink.source).toContain(`@import url("${googleUrl}");`);
    expect(svLink.source).toContain('url("./fonts/AcmeBrand-Regular.woff2")');
    expect(svLink.fontFiles).toHaveLength(1);
    expect(exportSvelte(doc, "card", { fonts: "none" }).source).not.toContain("@font-face");
  });
});
