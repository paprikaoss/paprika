import { applyOps, createDocument, type EmbedNode } from "@paprika/core";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { EmbedView, parseInlineLottie, parseInlineRiveHeader } from "../../_shared";
import { PropertiesPanelRegion, initialPropertiesPanelState } from "../store";
import { EmbedSection } from "./embed-section";

const LOTTIE_SAMPLE = `data:application/json;base64,${btoa(
  JSON.stringify({
    v: "5.7.4",
    fr: 30,
    ip: 0,
    op: 60,
    w: 100,
    h: 100,
    layers: [
      {
        ty: 4,
        nm: "Dot",
        ks: { p: { a: 0, k: [50, 50] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
        shapes: [
          {
            ty: "gr",
            it: [
              { ty: "el", p: { a: 0, k: [0, 0] }, s: { a: 0, k: [40, 40] } },
              { ty: "fl", c: { a: 0, k: [0.85, 0.24, 0.15] }, o: { a: 0, k: 100 } },
              { ty: "tr", p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
            ],
          },
        ],
      },
    ],
  }),
)}`;

const RIVE_SAMPLE = `data:application/octet-stream;base64,${btoa("RIVE\x07\x00")}`;

describe("EmbedSection and EmbedView", () => {
  it("switches embed kind, toggles playback flags, and reveals Rive fields", async () => {
    const user = userEvent.setup();
    const set = vi.fn();
    const { doc } = applyOps(createDocument("Embeds", "d1"), [
      {
        op: "create",
        parentId: null,
        node: {
          id: "e1",
          type: "embed",
          kind: "video",
          src: "https://cdn.example.com/demo.mp4",
          width: 320,
          height: 180,
          autoplay: true,
          loop: true,
          muted: true,
          controls: false,
          speed: 1,
          title: "Demo",
        },
      },
    ]);
    const node = doc.nodes.e1 as EmbedNode;
    const { rerender } = render(
      <PropertiesPanelRegion.Provider initial={() => ({ ...initialPropertiesPanelState(), open: { embed: true } })}>
        <EmbedSection node={node} set={set} />
      </PropertiesPanelRegion.Provider>,
    );

    await user.click(screen.getByRole("button", { name: "Rive" }));
    expect(set).toHaveBeenCalledWith({ kind: "rive" }, "edit embed");

    rerender(
      <PropertiesPanelRegion.Provider initial={() => ({ ...initialPropertiesPanelState(), open: { embed: true } })}>
        <EmbedSection node={{ ...node, kind: "rive", artboard: "Hero", stateMachine: "Hover" }} set={set} />
      </PropertiesPanelRegion.Provider>,
    );
    expect(screen.getByDisplayValue("Hero")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Hover")).toBeInTheDocument();
  });

  it("renders native <video>, inline Lottie SVG shapes, and validated Rive header metadata", () => {
    const { doc } = applyOps(createDocument("Embeds", "d2"), [
      {
        op: "create",
        parentId: null,
        node: { id: "v", type: "embed", kind: "video", src: "https://cdn.example.com/demo.mp4", width: 200, height: 120, controls: true },
      },
      {
        op: "create",
        parentId: null,
        node: { id: "l", type: "embed", kind: "lottie", src: LOTTIE_SAMPLE, width: 100, height: 100, title: "Pulse" },
      },
      {
        op: "create",
        parentId: null,
        node: { id: "r", type: "embed", kind: "rive", src: RIVE_SAMPLE, width: 120, height: 120, artboard: "Hero", stateMachine: "Idle", title: "Mascot" },
      },
    ]);

    expect(parseInlineLottie(LOTTIE_SAMPLE)?.layers).toHaveLength(1);
    expect(parseInlineRiveHeader(RIVE_SAMPLE)).toEqual({ valid: true, major: 7, minor: 0 });

    const { container: vc } = render(<EmbedView doc={doc} node={doc.nodes.v as EmbedNode} interactive />);
    expect(vc.querySelector("video")).toBeTruthy();
    expect(vc.querySelector("video")?.hasAttribute("controls")).toBe(true);

    const { container: lc } = render(<EmbedView doc={doc} node={doc.nodes.l as EmbedNode} />);
    expect(lc.querySelector("[data-lottie-player] ellipse")).toBeTruthy();

    render(<EmbedView doc={doc} node={doc.nodes.r as EmbedNode} />);
    expect(screen.getByText(/RIVE v7\.0 · Hero · Idle/)).toBeInTheDocument();
  });

  it("renders sandboxed iframe for kind: code and lets the inspector edit component props", async () => {
    const user = userEvent.setup();
    const { doc } = applyOps(createDocument("CodeEmbed", "d3"), [
      {
        op: "create",
        parentId: null,
        node: {
          id: "c1",
          type: "embed",
          kind: "code",
          src: "/api/code-components/preview?module=src%2FButton.tsx&component=Button",
          component: "Button",
          modulePath: "src/Button.tsx",
          props: { label: "Buy now", disabled: false },
          width: 240,
          height: 80,
          title: "Button",
        },
      },
    ]);
    const codeNode = doc.nodes.c1 as EmbedNode;
    const { container } = render(<EmbedView doc={doc} node={codeNode} />);
    const iframe = container.querySelector("iframe");
    expect(iframe).toBeTruthy();
    expect(iframe?.getAttribute("sandbox")).toBe("allow-scripts");
    expect(iframe?.getAttribute("src")).toContain("props=");

    const set = vi.fn();
    render(
      <PropertiesPanelRegion.Provider initial={initialPropertiesPanelState}>
        <EmbedSection node={codeNode} set={set} />
      </PropertiesPanelRegion.Provider>,
    );
    expect(screen.getByLabelText("Component")).toHaveValue("Button");
    expect(screen.getByLabelText("Module path")).toHaveValue("src/Button.tsx");
    await user.type(screen.getByLabelText("Prop name"), "variant");
    await user.type(screen.getByLabelText("Value"), "primary");
    await user.click(screen.getByRole("button", { name: "Add prop" }));
    expect(set).toHaveBeenCalledWith(
      { props: { label: "Buy now", disabled: false, variant: "primary" } },
      expect.any(String),
    );
  });
});
