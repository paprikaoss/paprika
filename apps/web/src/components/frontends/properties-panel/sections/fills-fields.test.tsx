import { applyOps, createDocument, type Document, type Op, type PaintLayer } from "@paprika/core";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PropertiesPanel } from "../index";

function makeDoc(extraOps: Op[] = []): Document {
  const base = createDocument("Blend", "doc1");
  return applyOps(base, [
    { op: "create", node: { type: "page", id: "p1", name: "Page 1" } },
    {
      op: "create",
      parentId: "p1",
      node: { type: "rect", id: "r1", name: "Card", x: 10, y: 10, width: 200, height: 120, fill: "rgb(20, 24, 38)" },
    },
    ...extraOps,
  ]).doc;
}

function renderPanel(doc: Document, id = "r1") {
  const onApply = vi.fn();
  const node = doc.nodes[id] ?? null;
  render(<PropertiesPanel doc={doc} node={node} selected={[id]} onApply={onApply} onSelect={vi.fn()} />);
  return { onApply };
}

describe("Blend mode and multiple fills in PropertiesPanel", () => {
  it("changes node blend mode and clears it back to normal", async () => {
    const user = userEvent.setup();
    const doc = makeDoc();
    const { onApply } = renderPanel(doc);

    await user.click(screen.getByRole("combobox", { name: "Blend mode" }));
    await user.click(await screen.findByRole("option", { name: "Multiply" }));

    expect(onApply).toHaveBeenCalledWith(
      [{ op: "update", id: "r1", props: { blendMode: "multiply" } }],
      "blend mode",
    );

    const blended = applyOps(doc, [{ op: "update", id: "r1", props: { blendMode: "multiply" } }]).doc;
    onApply.mockClear();
    const { unmount } = render(
      <PropertiesPanel doc={blended} node={blended.nodes.r1 ?? null} selected={["r1"]} onApply={onApply} onSelect={vi.fn()} />,
    );
    const combos = screen.getAllByRole("combobox", { name: "Blend mode" });
    await user.click(combos[combos.length - 1]!);
    await user.click(await screen.findByRole("option", { name: "Normal" }));

    expect(onApply).toHaveBeenCalledWith(
      [{ op: "update", id: "r1", props: { blendMode: null } }],
      "blend mode",
    );
    unmount();
  });

  it("upgrades a single-fill node into a fills stack on Add fill", async () => {
    const user = userEvent.setup();
    const doc = makeDoc();
    const { onApply } = renderPanel(doc);

    await user.click(screen.getByRole("button", { name: "Add fill" }));

    expect(onApply).toHaveBeenCalledTimes(1);
    const [ops, label] = onApply.mock.calls[0]!;
    expect(label).toBe("fill");
    expect(ops).toHaveLength(1);
    expect(ops[0].op).toBe("update");
    expect(ops[0].props.fill).toBeNull();
    expect(ops[0].props.gradient).toBeNull();
    expect(ops[0].props.fills).toHaveLength(2);
    expect(ops[0].props.fills[0]).toMatchObject({ kind: "solid", color: "rgb(20, 24, 38)" });
  });

  it("renders fills top-to-bottom and supports reorder, visibility toggle, blend mode, and removal", async () => {
    const user = userEvent.setup();
    const fills: PaintLayer[] = [
      { kind: "solid", color: "rgb(20, 24, 38)", opacity: 1, blendMode: "normal", visible: true },
      { kind: "solid", color: "rgb(232, 85, 61)", opacity: 0.6, blendMode: "screen", visible: true },
    ];
    const doc = makeDoc([{ op: "update", id: "r1", props: { fill: null, fills } }]);
    const { onApply } = renderPanel(doc);

    const stack = screen.getByTestId("fills-stack");
    const groups = within(stack).getAllByRole("group");
    expect(groups).toHaveLength(2);
    // Topmost layer (Fill 2) is shown first.
    expect(groups[0]).toHaveAccessibleName("Fill 2");
    expect(groups[1]).toHaveAccessibleName("Fill 1");

    // Reorder: move Fill 2 down -> swaps the two layers.
    await user.click(screen.getByRole("button", { name: "Move fill 2 down" }));
    expect(onApply).toHaveBeenLastCalledWith(
      [{ op: "update", id: "r1", props: { fills: [fills[1], fills[0]], fill: null, gradient: null } }],
      "fill",
    );

    // Toggle visibility on Fill 2.
    await user.click(screen.getByRole("button", { name: "Hide fill 2" }));
    expect(onApply).toHaveBeenLastCalledWith(
      [{ op: "update", id: "r1", props: { fills: [fills[0], { ...fills[1], visible: false }], fill: null, gradient: null } }],
      "fill",
    );

    // Change blend mode on Fill 2.
    await user.click(screen.getByRole("combobox", { name: "Fill 2 blend mode" }));
    await user.click(await screen.findByRole("option", { name: "Overlay" }));
    expect(onApply).toHaveBeenLastCalledWith(
      [{ op: "update", id: "r1", props: { fills: [fills[0], { ...fills[1], blendMode: "overlay" }], fill: null, gradient: null } }],
      "fill",
    );

    // Remove Fill 2 -> simplifies back to single plain solid fill.
    await user.click(screen.getByRole("button", { name: "Remove fill 2" }));
    expect(onApply).toHaveBeenLastCalledWith(
      [{ op: "update", id: "r1", props: { fills: null, fill: "rgb(20, 24, 38)", gradient: null } }],
      "fill",
    );
  });

  it("supports adding and editing image and procedural noise fill layers (PAP-A-103)", async () => {
    const user = userEvent.setup();
    const doc = makeDoc();
    const { onApply, unmount } = (() => {
      const fn = vi.fn();
      const view = render(<PropertiesPanel doc={doc} node={doc.nodes.r1 ?? null} selected={["r1"]} onApply={fn} onSelect={vi.fn()} />);
      return { onApply: fn, unmount: view.unmount };
    })();

    await user.click(screen.getByRole("button", { name: "Add noise" }));
    expect(onApply).toHaveBeenCalledTimes(1);
    const [noiseOps] = onApply.mock.calls[0]!;
    expect(noiseOps[0].props.fills).toHaveLength(2);
    expect(noiseOps[0].props.fills[1]).toMatchObject({ kind: "noise", amount: 0.25, scale: 1, monochrome: true, blendMode: "overlay" });
    unmount();

    // Render with both an image tile layer and a noise layer and edit controls.
    const matFills: PaintLayer[] = [
      { kind: "image", src: "https://example.com/tex.png", fit: "tile", tileSize: 48, opacity: 1, blendMode: "normal", visible: true },
      { kind: "noise", amount: 0.3, scale: 1, monochrome: true, seed: 2, opacity: 1, blendMode: "overlay", visible: true },
    ];
    const matDoc = makeDoc([{ op: "update", id: "r1", props: { fill: null, fills: matFills } }]);
    const { onApply: onMat } = renderPanel(matDoc);

    // Toggle noise monochrome switch off.
    await user.click(screen.getByRole("switch", { name: "Monochrome" }));
    expect(onMat).toHaveBeenLastCalledWith(
      [{ op: "update", id: "r1", props: { fills: [matFills[0], { ...matFills[1], monochrome: false }], fill: null, gradient: null } }],
      "fill",
    );

    // Change image fit from tile to contain.
    await user.click(screen.getByRole("combobox", { name: "Image fit" }));
    await user.click(await screen.findByRole("option", { name: "Contain" }));
    expect(onMat).toHaveBeenLastCalledWith(
      [{ op: "update", id: "r1", props: { fills: [{ ...matFills[0], fit: "contain" }, matFills[1]], fill: null, gradient: null } }],
      "fill",
    );
  });

  it("supports adding and switching procedural shader fills (mesh, halftone, warp) and surface filters (texture, glass, distortion)", async () => {
    const user = userEvent.setup();
    const doc = makeDoc();
    const onApply = vi.fn();
    const first = render(<PropertiesPanel doc={doc} node={doc.nodes.r1 ?? null} selected={["r1"]} onApply={onApply} onSelect={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Shader" }));
    expect(onApply).toHaveBeenCalledTimes(1);
    const [shaderOps] = onApply.mock.calls[0]!;
    expect(shaderOps[0].props.fills).toHaveLength(2);
    expect(shaderOps[0].props.fills[1]).toMatchObject({ kind: "mesh", smoothness: 2 });
    first.unmount();

    const shaderDoc = makeDoc([
      {
        op: "update",
        id: "r1",
        props: {
          fill: null,
          fills: [
            { kind: "mesh", points: [{ x: 0.1, y: 0.2, color: "rgb(200, 64, 31)" }, { x: 0.9, y: 0.8, color: "rgb(31, 163, 181)" }], smoothness: 2, opacity: 1, blendMode: "normal", visible: true },
          ],
          filter: { glass: 0.5 },
        },
      },
    ]);
    const onShader = vi.fn();
    const second = render(<PropertiesPanel doc={shaderDoc} node={shaderDoc.nodes.r1 ?? null} selected={["r1"]} onApply={onShader} onSelect={vi.fn()} />);

    await user.click(screen.getByRole("combobox", { name: "Fill type" }));
    await user.click(await screen.findByRole("option", { name: "Halftone" }));
    expect(onShader).toHaveBeenLastCalledWith(
      [
        {
          op: "update",
          id: "r1",
          props: {
            fills: [expect.objectContaining({ kind: "halftone", shape: "dot", size: 12 })],
            fill: null,
            gradient: null,
          },
        },
      ],
      "fill",
    );

    await user.click(screen.getByRole("combobox", { name: "Fill type" }));
    await user.click(await screen.findByRole("option", { name: "Warp shader" }));
    expect(onShader).toHaveBeenLastCalledWith(
      [
        {
          op: "update",
          id: "r1",
          props: {
            fills: [expect.objectContaining({ kind: "warp", style: "fluid" })],
            fill: null,
            gradient: null,
          },
        },
      ],
      "fill",
    );

    // Open Effects section and verify Texture/Glass/Distortion fields commit cleanly.
    const effectsBtn = screen.getByRole("button", { name: /Effects/i });
    if (effectsBtn.getAttribute("aria-expanded") === "false") await user.click(effectsBtn);
    const texInput = screen.getByRole("textbox", { name: "Filter: Texture" });
    await user.clear(texInput);
    await user.type(texInput, "0.4{Enter}");
    expect(onShader).toHaveBeenLastCalledWith(
      [{ op: "update", id: "r1", props: { filter: { glass: 0.5, texture: 0.4 } } }],
      "effects",
    );
    second.unmount();
  });
});
