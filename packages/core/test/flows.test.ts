import { describe, expect, it } from "vitest";
import {
  applyOps,
  applyPresentInteraction,
  applyPresentVariantOverrides,
  collectPageFlowLinks,
  collectPageFlowStarts,
  createDocument,
  createPresentState,
  hasPageFlows,
  resolvePresentStartFrame,
  type Interaction,
} from "../src/index.js";

function buildFlowDoc() {
  const base = createDocument("Flow Demo", "doc1");
  return applyOps(base, [
    { op: "create", node: { type: "page", id: "p1", name: "App" } },
    {
      op: "create",
      parentId: "p1",
      node: {
        type: "frame",
        id: "screen1",
        name: "Onboarding",
        x: 0,
        y: 0,
        width: 390,
        height: 844,
        flowStart: { name: "Main Flow" },
      },
    },
    {
      op: "create",
      parentId: "screen1",
      node: {
        type: "rect",
        id: "cta",
        name: "Start Button",
        x: 24,
        y: 740,
        width: 342,
        height: 48,
        interactions: [
          {
            id: "go-home",
            trigger: "click",
            action: "navigate",
            targetId: "screen2",
            transition: { kind: "slide-left", durationMs: 220 },
          },
        ],
      },
    },
    {
      op: "create",
      parentId: "p1",
      node: {
        type: "frame",
        id: "screen2",
        name: "Home",
        x: 480,
        y: 0,
        width: 390,
        height: 844,
        interactions: [{ id: "esc-back", trigger: "key", key: "Escape", action: "back" }],
      },
    },
    {
      op: "create",
      parentId: "screen2",
      node: {
        type: "rect",
        id: "open-modal-btn",
        name: "Confirm",
        x: 24,
        y: 720,
        width: 342,
        height: 48,
        interactions: [
          {
            id: "show-modal",
            trigger: "click",
            action: "open-overlay",
            targetId: "modal",
            overlayPosition: "center",
            closeOnOutsideClick: true,
          },
        ],
      },
    },
    {
      op: "create",
      parentId: "screen2",
      node: {
        type: "text",
        id: "footer-anchor",
        name: "Footer",
        x: 24,
        y: 780,
        text: "Terms",
      },
    },
    {
      op: "create",
      parentId: "p1",
      node: {
        type: "frame",
        id: "modal",
        name: "Confirm Modal",
        x: 960,
        y: 200,
        width: 320,
        height: 220,
      },
    },
    {
      op: "create",
      parentId: "modal",
      node: {
        type: "rect",
        id: "close-btn",
        name: "Close",
        x: 16,
        y: 160,
        width: 120,
        height: 40,
        interactions: [{ id: "dismiss", trigger: "click", action: "close-overlay" }],
      },
    },
  ]).doc;
}

describe("interactive flows and Present state machine (PAP-A-221)", () => {
  it("collects flow starts, flow links, and resolves starting frame cleanly", () => {
    const doc = buildFlowDoc();
    expect(hasPageFlows(doc, "p1")).toBe(true);
    expect(collectPageFlowStarts(doc, "p1")).toEqual([{ frameId: "screen1", name: "Main Flow" }]);
    const links = collectPageFlowLinks(doc, "p1");
    expect(links.map((l) => `${l.sourceId}->${l.targetId}`)).toEqual(["cta->screen2", "open-modal-btn->modal"]);
    expect(resolvePresentStartFrame(doc, "p1")).toBe("screen1");
  });

  it("executes navigate, open-overlay, close-overlay, back, scroll-to, and ephemeral swap-variant", () => {
    const doc = buildFlowDoc();
    let state = createPresentState("screen1");

    // Navigate screen1 -> screen2
    const goHome = (doc.nodes.cta as { interactions?: Interaction[] }).interactions![0]!;
    state = applyPresentInteraction(doc, state, goHome, "cta");
    expect(state.activeFrameId).toBe("screen2");
    expect(state.history).toEqual(["screen1"]);
    expect(state.lastTransition).toEqual({ kind: "slide-left", durationMs: 220 });

    // Open overlay modal
    const showModal = (doc.nodes["open-modal-btn"] as { interactions?: Interaction[] }).interactions![0]!;
    state = applyPresentInteraction(doc, state, showModal, "open-modal-btn");
    expect(state.overlays).toEqual([{ frameId: "modal", position: "center", closeOnOutsideClick: true }]);

    // Back closes top overlay first
    const backInt: Interaction = { id: "b1", trigger: "key", key: "Escape", action: "back" };
    state = applyPresentInteraction(doc, state, backInt, "screen2");
    expect(state.overlays).toEqual([]);
    expect(state.activeFrameId).toBe("screen2");

    // Scroll to footer-anchor
    const scrollInt: Interaction = { id: "sc1", trigger: "click", action: "scroll-to", targetId: "footer-anchor" };
    state = applyPresentInteraction(doc, state, scrollInt, "screen2");
    expect(state.scrollTargetId).toBe("footer-anchor");
    expect(state.scrollNonce).toBe(1);

    // Back pops history back to screen1
    state = applyPresentInteraction(doc, state, backInt, "screen2");
    expect(state.activeFrameId).toBe("screen1");
    expect(state.history).toEqual([]);
  });

  it("applies swap-variant ephemerally on an instance copy without mutating the source document", () => {
    const doc = applyOps(createDocument("Variants", "doc2"), [
      { op: "create", node: { type: "page", id: "p1", name: "P1" } },
      {
        op: "create",
        parentId: "p1",
        node: {
          type: "frame",
          id: "comp",
          name: "Toggle",
          width: 80,
          height: 40,
          component: true,
          componentProps: [{ name: "state", type: "variant", default: "off", options: ["off", "on"] }],
        },
      },
      {
        op: "create",
        parentId: "comp",
        node: { type: "text", id: "lbl-off", text: "OFF", bind: { variant: { state: "off" } } },
      },
      {
        op: "create",
        parentId: "comp",
        node: { type: "text", id: "lbl-on", text: "ON", bind: { variant: { state: "on" } } },
      },
      { op: "create", parentId: "p1", node: { type: "frame", id: "scr", width: 300, height: 200 } },
      { op: "create", parentId: "scr", node: { type: "frame", id: "inst", instanceOf: "comp", propValues: { state: "off" } } },
    ]).doc;

    let state = createPresentState("scr");
    state = applyPresentInteraction(
      doc,
      state,
      { id: "v1", trigger: "click", action: "swap-variant", targetId: "inst", variantProps: { state: "on" } },
      "inst",
    );
    expect(state.variantOverrides).toEqual({ inst: { state: "on" } });

    const previewDoc = applyPresentVariantOverrides(doc, state.variantOverrides);
    expect((previewDoc.nodes.inst as { propValues?: Record<string, unknown> }).propValues?.state).toBe("on");
    // Original document untouched!
    expect((doc.nodes.inst as { propValues?: Record<string, unknown> }).propValues?.state).toBe("off");
  });

  it("rejects invalid interaction triggers/actions", () => {
    const base = createDocument("Bad", "doc3");
    expect(() =>
      applyOps(base, [
        {
          op: "create",
          node: {
            type: "frame",
            id: "f1",
            interactions: [{ id: "bad", trigger: "shake" as never, action: "navigate" }],
          },
        },
      ]),
    ).toThrow();
  });
});
