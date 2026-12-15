import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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

  it("uploads a custom SVG bezel, calibrates inset, and commits set_assets + update atomically (PAP-A-223)", async () => {
    const user = userEvent.setup();
    const { onApply } = setup(buildDocument());

    // Clicking Custom when workspace has no saved bezels opens the calibrator dialog
    await user.click(screen.getByRole("radio", { name: "Custom" }));
    const dialog = await screen.findByRole("dialog", { name: "Custom device bezel" });
    expect(dialog).toBeInTheDocument();

    // Rejects unsupported file type cleanly
    const fileInput = document.querySelector("[data-custom-bezel-file-input]") as HTMLInputElement;
    const badFile = new File(["hello"], "notes.txt", { type: "text/plain" });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    expect(document.querySelector("[data-custom-bezel-error]")).not.toBeNull();

    // Upload valid SVG bezel
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="none" stroke="black"/></svg>';
    const svgFile = new File([svg], "Totem PDV.svg", { type: "image/svg+xml" });
    fireEvent.change(fileInput, { target: { files: [svgFile] } });

    await waitFor(() => {
      expect((document.querySelector("[data-custom-bezel-name]") as HTMLInputElement).value).toBe("bezel_totem_pdv");
    });

    // Calibrate top inset
    const topInput = document.querySelector('[data-custom-bezel-inset="top"]') as HTMLInputElement;
    fireEvent.change(topInput, { target: { value: "36" } });
    expect(document.querySelector("[data-custom-bezel-preview-inset]")?.textContent).toContain("36·16·24·16");

    // Apply emits set_assets + update in one undo step
    await user.click(document.querySelector("[data-custom-bezel-apply]")!);
    expect(onApply).toHaveBeenCalledTimes(1);
    const ops = onApply.mock.calls[0]![0] as Op[];
    expect(ops).toHaveLength(2);
    expect(ops[0]).toMatchObject({ op: "set_assets" });
    expect(Object.keys((ops[0] as Extract<Op, { op: "set_assets" }>).assets)).toEqual(["bezel_totem_pdv"]);
    expect(ops[1]).toEqual({
      op: "update",
      id: "f1",
      props: {
        deviceFrame: {
          kind: "custom",
          assetId: "$bezel_totem_pdv",
          inset: { top: 36, right: 16, bottom: 24, left: 16 },
        },
      },
    });
  });

  it("reuses a saved workspace custom bezel and edits inset inline from the inspector (PAP-A-223)", async () => {
    const user = userEvent.setup();
    const doc = applyOps(buildDocument(), [
      {
        op: "set_assets",
        assets: {
          bezel_kiosk: "data:image/svg+xml;base64,PHN2Zy8+",
        },
      },
    ]).doc;
    const { onApply, rerender } = setup(doc);

    // Clicking Custom immediately binds the saved workspace bezel
    await user.click(screen.getByRole("radio", { name: "Custom" }));
    expect(onApply).toHaveBeenLastCalledWith(
      [
        {
          op: "update",
          id: "f1",
          props: {
            deviceFrame: {
              kind: "custom",
              assetId: "$bezel_kiosk",
              inset: { top: 24, right: 16, bottom: 24, left: 16 },
            },
          },
        },
      ],
      "device frame",
    );

    const updated = applyOps(doc, onApply.mock.calls[0]![0] as Op[]).doc;
    rerender(<PropertiesPanel doc={updated} node={updated.nodes.f1 ?? null} selected={["f1"]} onApply={onApply} onSelect={vi.fn()} onError={vi.fn()} />);

    const topField = document.querySelector('[data-device-custom-inset="top"]') as HTMLInputElement;
    fireEvent.change(topField, { target: { value: "42" } });
    expect(onApply).toHaveBeenLastCalledWith(
      [
        {
          op: "update",
          id: "f1",
          props: {
            deviceFrame: {
              kind: "custom",
              assetId: "$bezel_kiosk",
              inset: { top: 42, right: 16, bottom: 24, left: 16 },
            },
          },
        },
      ],
      "device frame",
    );
  });
});
