import { applyOps, createDocument, type Document, type Op } from "@paprika/core";
import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubLayout, testDefaults } from "@/test/canvas-fixtures";
import { Canvas, createCanvasFeed } from "./index";

let restore: () => void;
beforeEach(() => {
  restore = stubLayout();
});
afterEach(() => {
  restore();
});

function buildDoc(frameProps: Record<string, unknown>, assets?: Record<string, string>): Document {
  const ops: Op[] = [
    { op: "create", node: { type: "page", id: "page", name: "Screens" } },
    {
      op: "create",
      parentId: "page",
      node: {
        type: "frame",
        id: "screen",
        name: "Screen 1",
        x: 100,
        y: 100,
        width: 390,
        height: 844,
        fill: "#ffffff",
        ...frameProps,
      } as never,
    },
  ];
  const doc = applyOps(createDocument("Devices", "doc1"), ops).doc;
  return assets ? { ...doc, assets } : doc;
}

function mountCanvas(doc: Document) {
  const feed = createCanvasFeed({ doc, pageId: "page" });
  return render(<Canvas feed={feed} defaults={testDefaults} onSelect={vi.fn()} onHover={vi.fn()} onZoomChange={vi.fn()} />);
}

describe("DeviceFramesOverlay (PAP-A-107)", () => {
  it("renders nothing when no frame has deviceFrame", () => {
    const view = mountCanvas(buildDoc({}));
    expect(view.container.querySelector("[data-device-frame]")).toBeNull();
  });

  it("renders an original Paprika phone bezel with notch and safe-area guides", () => {
    const view = mountCanvas(buildDoc({ deviceFrame: { kind: "ios-phone", safeArea: true } }));
    const overlay = view.container.querySelector<HTMLElement>('[data-device-frame="screen"]');
    expect(overlay).not.toBeNull();
    expect(overlay?.getAttribute("data-device-kind")).toBe("ios-phone");
    expect(overlay?.querySelector('[data-device-notch="pill"]')).not.toBeNull();
    expect(overlay?.querySelector("[data-device-safe-area]")).not.toBeNull();
  });

  it("renders notebook deck and desktop stand variants", () => {
    const notebookView = mountCanvas(buildDoc({ width: 1280, height: 800, deviceFrame: { kind: "notebook" } }));
    expect(notebookView.container.querySelector('[data-device-stand="notebook"]')).not.toBeNull();
    notebookView.unmount();

    const desktopView = mountCanvas(buildDoc({ width: 1440, height: 900, deviceFrame: { kind: "desktop-mac" } }));
    expect(desktopView.container.querySelector('[data-device-stand="desktop"]')).not.toBeNull();
  });

  it("resolves custom user bezel assets from doc.assets and falls back cleanly when missing", () => {
    const dataUri = "data:image/svg+xml;base64,PHN2Zy8+";
    const withAsset = mountCanvas(
      buildDoc(
        {
          deviceFrame: {
            kind: "custom",
            assetId: "$my-bezel",
            inset: { top: 24, right: 16, bottom: 24, left: 16 },
          },
        },
        { "my-bezel": dataUri },
      ),
    );
    const img = withAsset.container.querySelector<SVGImageElement>('[data-device-custom-asset="$my-bezel"]');
    expect(img).not.toBeNull();
    expect(img?.getAttribute("href")).toBe(dataUri);
    withAsset.unmount();

    const withoutAsset = mountCanvas(
      buildDoc({
        deviceFrame: {
          kind: "custom",
          assetId: "$missing-bezel",
          inset: { top: 18, right: 18, bottom: 18, left: 18 },
        },
      }),
    );
    expect(withoutAsset.container.querySelector("[data-device-custom-placeholder]")).not.toBeNull();
  });
});
