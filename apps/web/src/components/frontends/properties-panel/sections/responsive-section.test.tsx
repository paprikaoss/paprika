import { applyOps, createDocument, type FrameNode } from "@paprika/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PropertiesPanelRegion, initialPropertiesPanelState } from "../store";
import { ResponsiveSection } from "./responsive-section";

afterEach(cleanup);

describe("ResponsiveSection", () => {
  it("adds a breakpoint rule using a document breakpoint token, previews width, and removes it", () => {
    const doc = applyOps(createDocument("Resp", "d"), [
      { op: "set_tokens", type: "breakpoint", tokens: { "bp.sm": 640 } },
      {
        op: "create",
        node: {
          type: "frame",
          id: "f1",
          width: 480,
          height: 300,
          layout: { mode: "row", gap: 16, padding: 16, align: "center", justify: "start" },
          responsive: [{ name: "mobile", maxWidth: "$bp.sm", layout: { mode: "column", gap: 12, padding: 12, align: "stretch", justify: "start" } }],
        },
      },
    ]).doc;
    const node = doc.nodes.f1 as FrameNode;
    const set = vi.fn();

    render(
      <PropertiesPanelRegion.Provider initial={() => ({ ...initialPropertiesPanelState(), open: { responsive: true } })}>
        <ResponsiveSection doc={doc} node={node} set={set} />
      </PropertiesPanelRegion.Provider>,
    );

    // Active rule is marked active because 480 <= 640
    expect(screen.getByTestId("responsive-rule-0")).toHaveAttribute("data-active", "true");

    // Preview button resizes frame to 640px
    fireEvent.click(screen.getByTestId("responsive-preview-0"));
    expect(set).toHaveBeenCalledWith({ width: 640 }, expect.any(String));

    // Add a second breakpoint rule
    fireEvent.click(screen.getByTestId("responsive-add-rule"));
    const addCall = set.mock.calls.at(-1)?.[0] as { responsive?: unknown[] };
    expect(addCall.responsive).toHaveLength(2);

    // Remove the existing rule
    fireEvent.click(screen.getByTestId("responsive-remove-0"));
    expect(set).toHaveBeenLastCalledWith({ responsive: null }, expect.any(String));
  });
});
