import { applyOps, createDocument, type ShapeNode } from "@paprika/core";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { initialPropertiesPanelState, PropertiesPanelRegion } from "../store";
import { ShapeSection } from "./shape-section";

function makeShape(extra: Record<string, unknown> = {}): ShapeNode {
  const doc = applyOps(createDocument("Test", "t"), [
    { op: "create", node: { type: "shape", id: "s1", shape: "rect", text: "Box", ...extra } },
  ]).doc;
  const node = doc.nodes.s1;
  if (!node || node.type !== "shape") throw new Error("expected shape");
  return node;
}

describe("ShapeSection hand-drawn controls", () => {
  it("hides roughness when handDrawn is off and emits handDrawn: true when enabled", () => {
    const set = vi.fn();
    render(
      <PropertiesPanelRegion.Provider initial={() => ({ ...initialPropertiesPanelState(), open: { shape: true } })}>
        <ShapeSection node={makeShape()} set={set} />
      </PropertiesPanelRegion.Provider>,
    );
    expect(screen.queryByLabelText("Roughness")).toBeNull();
    fireEvent.click(screen.getByRole("combobox", { name: "Hand-drawn" }));
    fireEvent.click(screen.getByRole("option", { name: "yes" }));
    expect(set).toHaveBeenCalledWith({ handDrawn: true }, "toggle hand-drawn style");
  });

  it("shows roughness when handDrawn is active and commits numeric updates", () => {
    const set = vi.fn();
    render(
      <PropertiesPanelRegion.Provider initial={() => ({ ...initialPropertiesPanelState(), open: { shape: true } })}>
        <ShapeSection node={makeShape({ handDrawn: true, roughness: 1.2 })} set={set} />
      </PropertiesPanelRegion.Provider>,
    );
    const input = screen.getByLabelText("Roughness") as HTMLInputElement;
    expect(input.value).toBe("1.2");
    fireEvent.change(input, { target: { value: "1.8" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(set).toHaveBeenCalledWith({ roughness: 1.8 }, "toggle hand-drawn style");
  });
});
