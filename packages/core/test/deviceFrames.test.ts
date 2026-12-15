import { describe, expect, it } from "vitest";
import {
  applyOps,
  createDocument,
  DEVICE_PRESETS,
  getDevicePreset,
  matchDevicePreset,
  renderHTML,
  resolveDeviceBezel,
  type FrameNode,
  type Node,
} from "../src/index.js";

describe("deviceFrames (PAP-A-107)", () => {
  it("exposes all 8 built-in presets and matches portrait or landscape dimensions", () => {
    expect(DEVICE_PRESETS.map((p) => p.id)).toEqual([
      "ios-phone",
      "android-phone",
      "ios-tablet",
      "android-tablet",
      "notebook-13",
      "notebook-15",
      "desktop-mac",
      "desktop-pc",
    ]);
    expect(getDevicePreset("ios-phone")).toMatchObject({ width: 390, height: 844, bezel: "ios-phone" });
    expect(matchDevicePreset(390, 844)).toEqual({ preset: getDevicePreset("ios-phone"), landscape: false });
    expect(matchDevicePreset(844, 390)).toEqual({ preset: getDevicePreset("ios-phone"), landscape: true });
    expect(matchDevicePreset(500, 500)).toBeNull();
  });

  it("validates built-in and custom deviceFrame specs through applyOps and keeps code export free of bezel markup", () => {
    let doc = createDocument("dev-doc", "Device doc");
    doc = applyOps(doc, [
      { op: "create", parentId: null, node: { id: "p1", type: "page", name: "Page 1" } as Node },
      {
        op: "create",
        parentId: "p1",
        node: {
          id: "screen",
          type: "frame",
          name: "Mobile Screen",
          x: 0,
          y: 0,
          width: 390,
          height: 844,
          deviceFrame: { kind: "ios-phone", safeArea: true },
        } as Node,
      },
    ]).doc;

    const frame = doc.nodes.screen as FrameNode;
    expect(frame.deviceFrame).toEqual({ kind: "ios-phone", safeArea: true });

    // Decorative bezel layer is never emitted into code export.
    const html = renderHTML(doc, "screen");
    expect(html).not.toContain("deviceFrame");
    expect(html).not.toContain("ios-phone");

    // Supports the future custom bezel hook (assetId + inset) via applyOps.
    doc = applyOps(doc, [
      {
        op: "update",
        id: "screen",
        props: {
          deviceFrame: {
            kind: "custom",
            assetId: "$myBezel",
            inset: { top: 24, right: 16, bottom: 24, left: 16 },
          },
        },
      },
    ]).doc;

    const customFrame = doc.nodes.screen as FrameNode;
    expect(customFrame.deviceFrame).toEqual({
      kind: "custom",
      assetId: "$myBezel",
      inset: { top: 24, right: 16, bottom: 24, left: 16 },
    });

    const geom = resolveDeviceBezel(customFrame.deviceFrame!, (spec) => ({ assetSrc: `resolved:${spec.assetId}` }));
    expect(geom.kind).toBe("custom");
    expect(geom.inset).toEqual({ top: 24, right: 16, bottom: 24, left: 16 });
    expect(geom.customAssetSrc).toBe("resolved:$myBezel");

    // Clearing deviceFrame with null removes it cleanly.
    doc = applyOps(doc, [{ op: "update", id: "screen", props: { deviceFrame: null } }]).doc;
    expect((doc.nodes.screen as FrameNode).deviceFrame).toBeUndefined();
  });
});
