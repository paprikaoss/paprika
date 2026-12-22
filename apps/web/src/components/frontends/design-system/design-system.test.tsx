import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import "@/i18n";
import { DesignSystemPage, type DesignSystemPageProps, type DsSection } from "./index";

const local: DsSection = {
  key: "local",
  tokenGroups: [
    { title: "brand", kind: "color", tokens: [{ name: "accent", value: "#c43d27", modes: ["#ff7a5c"] }] },
    { title: "space", kind: "scale", tokens: [{ name: "space.4", value: "4", length: 4 }, { name: "space.8", value: "8", length: 8 }] },
  ],
  componentGroups: [{ title: "Buttons", components: [{ id: "btn", name: "Primary button", size: "120 × 40", props: ["size: sm | md"], slots: [] }] }],
  rules: [
    { id: "r1", text: "Colors come from tokens.", check: { kind: "token-only", props: ["fill"] }, editable: true },
    { id: "r2", text: "Short sentences.", editable: true },
  ],
};
const inherited: DsSection = { key: "lib@3", library: { id: "lib", name: "Brand", version: 3 }, tokenGroups: [], componentGroups: [], rules: [{ id: "x1", text: "One primary per view.", editable: false }] };

function setup(props: Partial<DesignSystemPageProps> = {}) {
  const handlers = { onSaveRule: vi.fn(async () => {}), onDeleteRule: vi.fn(async () => {}), onOpenComponent: vi.fn(), onOpenLibrary: vi.fn() };
  render(
    <DesignSystemPage
      sections={[inherited, local]}
      modes={["dark"]}
      counts={{ tokens: 3, components: 1, rules: 3, localRules: 2 }}
      ruleOptions={{ collections: ["space"], fontTokens: [], tokens: ["accent", "space.4", "space.8"], components: [{ id: "btn", name: "Primary button" }] }}
      newRuleId="r3"
      lintCounts={{ r1: 2 }}
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

describe("DesignSystemPage", () => {
  it("shows the inherited part read only, apart from the local one, with the library and its counts", async () => {
    const h = setup();
    const lib = screen.getByTestId("ds-inherited-lib");
    expect(within(lib).getByText("One primary per view.")).toBeTruthy();
    expect(within(lib).queryByRole("button", { name: /Edit rule/ })).toBeNull();
    expect(within(lib).getByText("Brand v3")).toBeTruthy();
    await userEvent.click(within(lib).getByRole("button", { name: "Open in library" }));
    expect(h.onOpenLibrary).toHaveBeenCalledWith("lib");
    const mine = screen.getByTestId("ds-local");
    expect(within(mine).getByRole("button", { name: "Edit rule r1" })).toBeTruthy();
    expect(within(mine).getByText("checked by the lint · token-only")).toBeTruthy();
    expect(within(mine).getByText("2 findings")).toBeTruthy();
    expect(within(mine).getByText("guidance only")).toBeTruthy();
    expect(screen.getByText("3 tokens · 1 components · 3 rules (2 local)")).toBeTruthy();
  });

  it("draws swatches per mode, the scale and the components, and opens a component on the canvas", async () => {
    const h = setup();
    const row = document.querySelector('[data-token="accent"]') as HTMLElement;
    expect(within(row).getByLabelText("#c43d27")).toBeTruthy();
    expect(within(row).getByLabelText("#ff7a5c")).toBeTruthy();
    expect(document.querySelector('[data-token="space.8"]')).toBeTruthy();
    const card = document.querySelector('[data-component="btn"]') as HTMLElement;
    expect(within(card).getByText("size: sm | md")).toBeTruthy();
    await userEvent.click(within(card).getByRole("button", { name: "Open on the canvas" }));
    expect(h.onOpenComponent).toHaveBeenCalledWith("btn");
  });

  it("edits a rule in place and saves it as one rule with its check", async () => {
    const h = setup();
    await userEvent.click(screen.getByRole("button", { name: "Edit rule r2" }));
    const editor = screen.getByTestId("ds-rule-editor");
    const text = within(editor).getByRole("textbox", { name: "Text" });
    await userEvent.clear(text);
    await userEvent.type(text, "Spacing follows the scale.");
    await userEvent.click(within(editor).getByRole("radio", { name: /scale · a value/ }));
    await userEvent.click(within(editor).getByRole("button", { name: "Save rule" }));
    expect(h.onSaveRule).toHaveBeenCalledWith({ id: "r2", text: "Spacing follows the scale.", check: { kind: "scale", props: ["gap", "padding"], collection: "space" } }, "r2");
    expect(screen.queryByTestId("ds-rule-editor")).toBeNull();
  });

  it("a new rule needs a text, takes the new id, and Escape cancels", async () => {
    const h = setup();
    await userEvent.click(screen.getByRole("button", { name: "New rule" }));
    const editor = screen.getByTestId("ds-rule-editor");
    await userEvent.click(within(editor).getByRole("button", { name: "Save rule" }));
    expect(within(editor).getByText("Write the rule's text.")).toBeTruthy();
    expect(h.onSaveRule).not.toHaveBeenCalled();
    await userEvent.type(within(editor).getByRole("textbox", { name: "Text" }), "Frases curtas.");
    await userEvent.click(within(editor).getByRole("button", { name: "Save rule" }));
    expect(h.onSaveRule).toHaveBeenCalledWith({ id: "r3", text: "Frases curtas." }, null);
    await userEvent.click(screen.getByRole("button", { name: "New rule" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByTestId("ds-rule-editor")).toBeNull();
  });

  it("keeps the editor open with the error when saving fails, and deletes a rule", async () => {
    const h = setup({ onSaveRule: vi.fn(async () => Promise.reject(new Error("refused"))) });
    await userEvent.click(screen.getByRole("button", { name: "Edit rule r1" }));
    await userEvent.click(within(screen.getByTestId("ds-rule-editor")).getByRole("button", { name: "Save rule" }));
    expect(await screen.findByText("refused")).toBeTruthy();
    expect(screen.getByTestId("ds-rule-editor")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete rule r2" }));
    expect(h.onDeleteRule).toHaveBeenCalledWith("r2");
  });

  it("read only hides editing", () => {
    setup({ readOnly: true });
    expect(screen.queryByRole("button", { name: /Edit rule/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "New rule" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add font" })).toBeNull();
  });

  it("renders fonts, adds a font from My library or Web font, and deletes a local font", async () => {
    const onAddFont = vi.fn(async () => {});
    const onDeleteFont = vi.fn(async () => {});
    const onLoadUserFontAsset = vi.fn(async () => ({
      key: "roboto-regular",
      asset: { family: "Roboto", weight: 400, italic: false, format: "ttf" as const, src: "data:font/ttf;base64,AAAA" },
      warnings: [],
    }));
    const localWithFont: DsSection = {
      ...local,
      fonts: [{ id: "display", family: "Newsreader", role: "Display", token: "font-display", provider: "google", embedded: false, editable: true }],
    };
    const inheritedWithFont: DsSection = {
      ...inherited,
      fonts: [{ id: "lib-body", family: "Brand Sans", role: "Body", provider: "workspace", embedded: true, editable: false }],
    };

    setup({
      sections: [inheritedWithFont, localWithFont],
      counts: { tokens: 3, components: 1, rules: 3, localRules: 2, fonts: 2 },
      userFonts: [{ id: "uf1", family: "Roboto", weight: 400, italic: false, format: "ttf", fileName: "Roboto-Regular.ttf", bytes: 12000 }],
      onAddFont,
      onDeleteFont,
      onLoadUserFontAsset,
    });

    expect(screen.getByText(/2 fonts/)).toBeTruthy();
    const lib = screen.getByTestId("ds-inherited-lib");
    expect(within(lib).getByText("Brand Sans")).toBeTruthy();
    expect(within(lib).queryByRole("button", { name: /Remove font/ })).toBeNull();

    const mine = screen.getByTestId("ds-local");
    expect(within(mine).getByText("Newsreader")).toBeTruthy();
    await userEvent.click(within(mine).getByRole("button", { name: "Remove font Newsreader" }));
    expect(onDeleteFont).toHaveBeenCalledWith("display");

    await userEvent.click(within(mine).getByRole("button", { name: "Add font" }));
    const dialog = screen.getByTestId("ds-font-dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Display" }));
    await userEvent.click(screen.getByRole("button", { name: "Add to design system" }));
    expect(onLoadUserFontAsset).toHaveBeenCalledWith("uf1");
    expect(onAddFont).toHaveBeenCalledWith({
      family: "Roboto",
      role: "Display",
      provider: "workspace",
      createToken: true,
      asset: {
        key: "roboto-regular",
        asset: { family: "Roboto", weight: 400, italic: false, format: "ttf", src: "data:font/ttf;base64,AAAA" },
      },
    });
  });

  it("scales component preview iframes to fit the preview box with their natural dimensions", () => {
    const withPreviews: DsSection = {
      ...local,
      componentGroups: [
        {
          title: "Inputs",
          components: [
            { id: "inp", name: "Text Input", props: ["label: text"], slots: [], preview: { html: "<!doctype html><html><body>ok</body></html>", width: 320, height: 84 } },
            { id: "sm", name: "Tag", props: [], slots: [], preview: { html: "<!doctype html><html><body>tag</body></html>", width: 72, height: 24 } },
          ],
        },
      ],
    };
    setup({ sections: [withPreviews] });
    const inpFrame = screen.getByTitle("Preview of Text Input") as HTMLIFrameElement;
    expect(inpFrame.style.width).toBe("320px");
    expect(inpFrame.style.height).toBe("84px");
    expect(inpFrame.style.transform).toBe(`scale(${184 / 320})`);
    expect(inpFrame.getAttribute("loading")).toBeNull();
    const smFrame = screen.getByTitle("Preview of Tag") as HTMLIFrameElement;
    expect(smFrame.style.width).toBe("72px");
    expect(smFrame.style.height).toBe("24px");
    expect(smFrame.style.transform).toBe("scale(1)");
    expect(smFrame.getAttribute("loading")).toBeNull();
  });

  it("renders long semantic rule ids in a dedicated header row above the rule text without fixed narrow clipping", () => {
    const longId = "suflex-institutional-surface";
    const ruleText = "Institutional surfaces use brand-900 with inverse ink and amber accent.";
    setup({
      sections: [
        {
          key: "local",
          tokenGroups: [],
          componentGroups: [],
          rules: [{ id: longId, text: ruleText, editable: true }],
        },
      ],
      counts: { tokens: 0, components: 0, rules: 1, localRules: 1 },
    });
    const row = document.querySelector(`[data-rule="${longId}"]`) as HTMLElement;
    expect(row).toBeTruthy();
    const idEl = within(row).getByText(longId);
    const textEl = within(row).getByText(ruleText);
    expect(idEl.className).not.toContain("w-8");
    expect(idEl.className).toContain("break-all");
    expect(idEl.parentElement).not.toBe(textEl.parentElement);
    expect(within(row).getByRole("button", { name: `Edit rule ${longId}` })).toBeTruthy();
  });

  it("renders the full EmptyState with illustration when the design system has no tokens, components, rules or fonts", () => {
    setup({
      sections: [{ key: "local", tokenGroups: [], componentGroups: [], rules: [], fonts: [] }],
      counts: { tokens: 0, components: 0, rules: 0, localRules: 0, fonts: 0 },
    });
    const empty = screen.getByRole("status");
    expect(empty).toHaveAttribute("data-empty-state", "");
    expect(empty.className).toContain("w-full");
    expect(empty.querySelector("svg[data-kind=first-use]")).toBeTruthy();
  });

  it("copies tokens to clipboard and imports tokens from another workspace or pasted JSON", async () => {
    const user = userEvent.setup();
    const onCopyTokens = vi.fn(() => true);
    const onLoadWorkspaceTokens = vi.fn(async () => ({
      paprikaTokens: 1 as const,
      tokens: { accent: "#e23b2e", "space.md": 16, "space.lg": "calc($space.md * 2)" },
      modes: { dark: { accent: "#ff6b57" } },
      tokenMeta: { accent: { type: "color" as const, collection: "brand" } },
    }));
    const onImportTokens = vi.fn(async () => ({ copied: 2, skipped: 1 }));

    setup({
      existingTokenNames: ["accent"],
      otherWorkspaces: [{ id: "ws_kit", name: "Design Kit" }],
      onCopyTokens,
      onLoadWorkspaceTokens,
      onImportTokens,
    });

    await user.click(screen.getByRole("button", { name: "Copy tokens" }));
    expect(onCopyTokens).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Copied!" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Import tokens…" }));
    expect(await screen.findByText(/2 new · 1 skipped · 1 mode/)).toBeInTheDocument();
    expect(onLoadWorkspaceTokens).toHaveBeenCalledWith("ws_kit");

    // Enabling overwrite switches preview from 2 to 3 tokens.
    await user.click(screen.getByRole("checkbox", { name: /Overwrite existing tokens \(1 conflict\)/ }));
    await user.click(screen.getByRole("button", { name: "Import 3 tokens" }));
    expect(onImportTokens).toHaveBeenCalledWith(
      expect.objectContaining({ paprikaTokens: 1, tokens: expect.objectContaining({ "space.lg": "calc($space.md * 2)" }) }),
      true,
    );
  });
});
