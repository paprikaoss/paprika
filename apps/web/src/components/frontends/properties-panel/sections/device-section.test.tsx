import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { applyOps, createDocument, type Document, type Op } from "@paprika/core";
import { describe, expect, it, vi } from "vitest";
import "@/i18n";
import { PropertiesPanel, type PropertiesPanelProps } from "../index";

function buildDocument(frame: Record<string, unknown> = {}): Document {
  const ops: Op[] = [
    { op: "create", node: { type: "page", id: "p1", name: "Screens" } },
    {
      op: "create",
      parentId: "p1",
      node: {
        type: "frame",
        id: "f1",
        name: "Onboarding",
        x: 0,
        y: 0,
        width: 390,
        height: 844,
        fill: "rgb(255, 255, 255)",
        ...frame,
      } as never,
    },
  ];
  return applyOps(createDocument("Studio", "doc1"), ops).doc;
}

function setup(doc: Document, rest: Partial<PropertiesPanelProps> = {}) {
  const handlers = { onApply: vi.fn(), onSelect: vi.fn(), onError: vi.fn() };
  const view = render(<PropertiesPanel doc={doc} node={doc.nodes.f1 ?? null} selected={["f1"]} {...handlers} {...rest} />);
  return { ...handlers, ...view };
}

describe("DeviceSection (PAP-A-107)", () => {
  it("recognizes matching preset dimensions and swaps portrait/landscape in one step", async () => {
    const user = userEvent.setup();
    const { onApply } = setup(buildDocument());

    const presetTrigger = screen.getByRole("combobox", { name: "Size preset" });
    expect(presetTrigger).toHaveTextContent("Phone (iOS) · 390×844");

    const swap = screen.getByRole("button", { name: "Swap width and height" });
    expect(swap).not.toHaveAttribute("aria-disabled");
    await user.click(swap);

    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledWith([{ op: "update", id: "f1", props: { width: 844, height: 390 } }], "swap orientation");
  });

  it("keeps swap orientation inert via aria-disabled on a square frame", async () => {
    const user = userEvent.setup();
    const { onApply } = setup(buildDocument({ width: 400, height: 400 }));
    const swap = screen.getByRole("button", { name: "Swap width and height" });
    expect(swap).toHaveAttribute("aria-disabled", "true");
    await user.click(swap);
    expect(onApply).not.toHaveBeenCalled();
  });

  it("switches bezel categories, toggles platform style, toggles safe area, and clears back to none", async () => {
    const user = userEvent.setup();
    const { onApply, rerender } = setup(buildDocument());

    // Activate Mobile bezel
    const mobile = screen.getByRole("radio", { name: "Mobile" });
    await user.click(mobile);
    expect(onApply).toHaveBeenLastCalledWith(
      [{ op: "update", id: "f1", props: { deviceFrame: { kind: "ios-phone" } } }],
      "device frame",
    );

    // Rerender with active ios-phone bezel
    const withPhone = buildDocument({ deviceFrame: { kind: "ios-phone" } });
    rerender(<PropertiesPanel doc={withPhone} node={withPhone.nodes.f1 ?? null} selected={["f1"]} onApply={onApply} onSelect={vi.fn()} onError={vi.fn()} />);

    // Switch platform iOS -> Android
    await user.click(screen.getByRole("radio", { name: "Android" }));
    expect(onApply).toHaveBeenLastCalledWith(
      [{ op: "update", id: "f1", props: { deviceFrame: { kind: "android-phone" } } }],
      "device frame",
    );

    // Toggle safe-area guides on
    const safeSwitch = screen.getByRole("switch", { name: "Safe-area guides" });
    await user.click(safeSwitch);
    expect(onApply).toHaveBeenLastCalledWith(
      [{ op: "update", id: "f1", props: { deviceFrame: { kind: "ios-phone", safeArea: true } } }],
      "device frame",
    );

    // Switch to Notebook
    await user.click(screen.getByRole("radio", { name: "Laptop" }));
    expect(onApply).toHaveBeenLastCalledWith(
      [{ op: "update", id: "f1", props: { deviceFrame: { kind: "notebook" } } }],
      "device frame",
    );

    // Clear bezel back to None
    await user.click(screen.getByRole("radio", { name: "None" }));
    expect(onApply).toHaveBeenLastCalledWith(
      [{ op: "update", id: "f1", props: { deviceFrame: null } }],
      "device frame",
    );
  });

  it("surfaces custom bezel hook status when kind is custom", () => {
    setup(
      buildDocument({
        deviceFrame: {
          kind: "custom",
          assetId: "$kiosk-shell",
          inset: { top: 20, right: 20, bottom: 20, left: 20 },
        },
      }),
    );
    expect(screen.getByText("Custom bezel active ($kiosk-shell).")).toBeInTheDocument();
  });
});
