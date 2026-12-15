import { applyOps, createDocument, type Document } from "@paprika/core";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import "@/i18n";
import { PropertiesPanel } from "../index";

function buildDoc(frameExtra: Record<string, unknown> = {}): Document {
  return applyOps(createDocument("Flows", "doc1"), [
    { op: "create", node: { type: "page", id: "p1", name: "App" } },
    {
      op: "create",
      parentId: "p1",
      node: {
        type: "frame",
        id: "f1",
        name: "Screen 1",
        x: 0,
        y: 0,
        width: 390,
        height: 844,
        ...frameExtra,
      } as never,
    },
    {
      op: "create",
      parentId: "p1",
      node: { type: "frame", id: "f2", name: "Screen 2", x: 460, y: 0, width: 390, height: 844 },
    },
  ]).doc;
}

describe("InteractionsSection (PAP-A-221)", () => {
  it("toggles flow start and adds/removes interactions cleanly", async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    const doc = buildDoc();
    const { rerender } = render(
      <PropertiesPanel doc={doc} node={doc.nodes.f1 ?? null} selected={["f1"]} onApply={onApply} onSelect={vi.fn()} onError={vi.fn()} />,
    );

    // Open the collapsed Interactions section
    await user.click(screen.getByRole("button", { name: "Interactions" }));

    // Toggle Flow starting screen on
    await user.click(screen.getByRole("switch", { name: "Flow starting screen" }));
    expect(onApply).toHaveBeenLastCalledWith(
      [{ op: "update", id: "f1", props: { flowStart: { name: "Screen 1" } } }],
      "flow start",
    );

    // Add default interaction (auto-targets Screen 2)
    await user.click(screen.getByRole("button", { name: "Add interaction" }));
    expect(onApply).toHaveBeenLastCalledWith(
      [
        {
          op: "update",
          id: "f1",
          props: {
            interactions: [
              { id: "int_1", trigger: "click", action: "navigate", targetId: "f2", transition: { kind: "instant" } },
            ],
          },
        },
      ],
      "interactions",
    );

    // Rerender with existing interaction and remove it
    const withInt = buildDoc({
      interactions: [{ id: "int_1", trigger: "click", action: "navigate", targetId: "f2" }],
    });
    rerender(
      <PropertiesPanel doc={withInt} node={withInt.nodes.f1 ?? null} selected={["f1"]} onApply={onApply} onSelect={vi.fn()} onError={vi.fn()} />,
    );
    await user.click(screen.getByRole("button", { name: "Remove interaction" }));
    expect(onApply).toHaveBeenLastCalledWith(
      [{ op: "update", id: "f1", props: { interactions: null } }],
      "interactions",
    );
  });
});
