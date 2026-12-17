import { describe, expect, it } from "vitest";
import { applyOps, createDocument, describeDesignSystem } from "../src/index.js";

describe("designSystem.fonts", () => {
  it("stores, updates, undoes, and clears design system fonts via set_design_system", () => {
    const doc = createDocument("DS Fonts");
    const fontSrc = "data:font/ttf;base64,AAAA";
    const step1 = applyOps(doc, [
      {
        op: "set_fonts",
        fonts: {
          roboto: { family: "Roboto", weight: 400, italic: false, format: "ttf", src: fontSrc },
        },
      },
      {
        op: "set_tokens",
        tokens: { "font-display": "Roboto" },
        type: "fontFamily",
        collection: "typography",
      },
      {
        op: "set_design_system",
        designSystem: {
          fonts: [
            {
              id: "display",
              family: "Roboto",
              role: "Display",
              token: "font-display",
              fontKeys: ["roboto"],
              provider: "workspace",
            },
            {
              id: "body",
              family: "Inter",
              role: "Body",
              provider: "google",
            },
          ],
        },
      },
    ]);

    expect(step1.doc.designSystem?.fonts).toHaveLength(2);

    const view = describeDesignSystem(step1.doc);
    expect(view.fonts).toEqual([
      {
        id: "display",
        family: "Roboto",
        role: "Display",
        token: "font-display",
        fontKeys: ["roboto"],
        provider: "workspace",
        embedded: true,
        source: "local",
      },
      {
        id: "body",
        family: "Inter",
        role: "Body",
        provider: "google",
        embedded: false,
        source: "local",
      },
    ]);
    expect(view.warnings).toEqual([]);

    // Clearing designSystem removes it completely and undo restores it.
    const cleared = applyOps(step1.doc, [{ op: "set_design_system", designSystem: {} }]);
    expect(cleared.doc.designSystem).toBeUndefined();

    const undone = applyOps(cleared.doc, cleared.inverse);
    expect(undone.doc.designSystem?.fonts).toHaveLength(2);
  });

  it("merges inherited library fonts and warns on missing token or fontKey", () => {
    const doc = createDocument("Consumer");
    const step = applyOps(doc, [
      {
        op: "set_design_system",
        designSystem: {
          fonts: [{ id: "local", family: "JetBrains Mono", token: "missing-tok", fontKeys: ["missing-key"] }],
        },
      },
    ]);

    const view = describeDesignSystem(step.doc, [
      {
        libraryId: "brand-lib",
        version: 2,
        designSystem: {
          fonts: [{ id: "brand", family: "Newsreader", role: "Display", provider: "google" }],
        },
      },
    ]);

    expect(view.fonts).toEqual([
      {
        id: "brand",
        family: "Newsreader",
        role: "Display",
        provider: "google",
        embedded: false,
        source: { libraryId: "brand-lib", version: 2 },
      },
      {
        id: "local",
        family: "JetBrains Mono",
        token: "missing-tok",
        fontKeys: ["missing-key"],
        embedded: false,
        source: "local",
      },
    ]);
    expect(view.warnings).toContain('font "local": token "missing-tok" does not exist');
    expect(view.warnings).toContain('font "local": font asset "missing-key" does not exist');
  });

  it("rejects duplicate font ids", () => {
    const doc = createDocument("Dupes");
    expect(() =>
      applyOps(doc, [
        {
          op: "set_design_system",
          designSystem: {
            fonts: [
              { id: "f1", family: "Inter" },
              { id: "f1", family: "Roboto" },
            ],
          },
        },
      ]),
    ).toThrow(/font ids must be unique/);
  });
});
