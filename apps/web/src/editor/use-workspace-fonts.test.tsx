import { waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderRegions, serve } from "@/test/collab-harness";
import { makeDocument } from "@/test/live-harness";
import { WorkspaceFonts } from "./use-workspace-fonts";

const styleTag = () => document.head.querySelector("style[data-paprika-workspace-fonts]");

describe("WorkspaceFonts", () => {
  it("injects @font-face rules for doc.fonts, tracks WS deltas, and cleans up on removal and unmount", async () => {
    const view = await renderRegions({ regions: [["fonts", <WorkspaceFonts key="f" />]] });
    const doc = makeDocument(10, { id: "doc-fonts" });
    serve(view.rig, doc);
    await waitFor(() => expect(view.rig.client.store.state.doc?.id).toBe("doc-fonts"));
    expect(styleTag()).toBeNull();

    view.rig.deliver({
      type: "delta",
      id: "doc-fonts",
      version: 2,
      base: 1,
      actor: "agent:test",
      label: "import font",
      kind: "op",
      canUndo: true,
      canRedo: false,
      fonts: {
        set: {
          "acme-400": {
            family: "Acme Display",
            weight: 400,
            italic: false,
            format: "ttf",
            src: "data:font/ttf;base64,AAEAAA==",
          },
        },
      },
    });
    await waitFor(() => expect(styleTag()?.textContent).toContain('font-family:"Acme Display"'));
    expect(styleTag()?.textContent).toContain('format("truetype")');

    view.rig.deliver({
      type: "delta",
      id: "doc-fonts",
      version: 3,
      base: 2,
      actor: "agent:test",
      label: "remove font",
      kind: "op",
      canUndo: true,
      canRedo: false,
      fonts: { del: ["acme-400"] },
    });
    await waitFor(() => expect(styleTag()).toBeNull());

    // Re-add and verify unmount removes the style element.
    view.rig.deliver({
      type: "delta",
      id: "doc-fonts",
      version: 4,
      base: 3,
      actor: "agent:test",
      label: "re-add font",
      kind: "op",
      canUndo: true,
      canRedo: false,
      fonts: {
        set: {
          "acme-700": {
            family: "Acme Display",
            weight: 700,
            italic: true,
            format: "woff2",
            src: "data:font/woff2;base64,d09GMg==",
          },
        },
      },
    });
    await waitFor(() => expect(styleTag()?.textContent).toContain('format("woff2")'));

    view.unmount();
    expect(styleTag()).toBeNull();
  });
});
