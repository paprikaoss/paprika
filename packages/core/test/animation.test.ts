import { describe, expect, it } from "vitest";
import {
  applyOps,
  captureNodeKeyframe,
  computeSmartAnimatePairs,
  createDocument,
  easingCssTiming,
  evaluateEasing,
  frameAnimationDocAt,
  normalizeAnimationTime,
  planFrameAnimationVideo,
  removeTrackKeyframe,
  sampleFrameAnimation,
  upsertTrackKeyframe,
  type FrameAnimation,
} from "../src/index.js";

describe("animation engine (PAP-A-222)", () => {
  it("evaluates all easing curves monotonically at boundaries and produces valid CSS timing strings", () => {
    for (const easing of ["linear", "ease-out", "ease-in", "ease-in-out", "spring"] as const) {
      expect(evaluateEasing(easing, -0.5)).toBe(0);
      expect(evaluateEasing(easing, 0)).toBe(0);
      expect(evaluateEasing(easing, 1)).toBe(1);
      expect(evaluateEasing(easing, 1.5)).toBe(1);
      expect(easingCssTiming(easing).length).toBeGreaterThan(0);
    }
    expect(evaluateEasing("linear", 0.5)).toBeCloseTo(0.5, 5);
    expect(evaluateEasing("ease-out", 0.5)).toBeGreaterThan(0.5);
    expect(evaluateEasing("ease-in", 0.5)).toBeLessThan(0.5);
    expect(evaluateEasing("ease-in-out", 0.5)).toBeCloseTo(0.5, 5);
    expect(evaluateEasing("spring", 0.5)).toBeGreaterThan(0.9);
  });

  it("validates FrameAnimation and FlowTransition smart-animate + easing through applyOps", () => {
    const doc = createDocument("Animations", "anim-doc");
    const { doc: next } = applyOps(doc, [
      {
        op: "create",
        parentId: null,
        node: {
          id: "screen-a",
          type: "frame",
          name: "Screen A",
          x: 0,
          y: 0,
          width: 390,
          height: 844,
          animation: {
            durationMs: 1000,
            loop: true,
            tracks: [
              {
                id: "trk_1",
                nodeId: "hero-card",
                keyframes: [
                  { atMs: 0, y: 120, opacity: 0, scale: 0.92, easing: "ease-out" },
                  { atMs: 500, y: 40, opacity: 1, scale: 1, easing: "spring" },
                  { atMs: 1000, y: 40, opacity: 1, scale: 1, easing: "linear" },
                ],
              },
            ],
          },
          interactions: [
            {
              id: "go-b",
              trigger: "click",
              action: "navigate",
              targetId: "screen-b",
              transition: { kind: "smart-animate", durationMs: 360, easing: "spring" },
            },
          ],
        },
      },
      {
        op: "create",
        parentId: "screen-a",
        node: { id: "hero-card", type: "rect", name: "Hero Card", x: 24, y: 40, width: 342, height: 180, opacity: 1 },
      },
      {
        op: "create",
        parentId: null,
        node: { id: "screen-b", type: "frame", name: "Screen B", x: 480, y: 0, width: 390, height: 844 },
      },
      {
        op: "create",
        parentId: "screen-b",
        node: { id: "hero-card-b", type: "rect", name: "Hero Card", x: 16, y: 120, width: 358, height: 240, rotation: 4, opacity: 0.85 },
      },
    ]);

    const s0 = sampleFrameAnimation(next, "screen-a", 0);
    expect(s0["hero-card"]).toEqual({ y: 120, opacity: 0, scale: 0.92 });

    const sMid = sampleFrameAnimation(next, "screen-a", 250);
    expect(sMid["hero-card"]!.opacity).toBeGreaterThan(0.5);
    expect(sMid["hero-card"]!.y).toBeLessThan(80);
    expect(sMid["hero-card"]!.scale).toBeGreaterThan(0.95);

    const sEnd = sampleFrameAnimation(next, "screen-a", 500);
    expect(sEnd["hero-card"]).toEqual({ y: 40, opacity: 1, scale: 1 });

    // Loop wraps time beyond durationMs
    expect(normalizeAnimationTime({ durationMs: 1000, loop: true, tracks: [] }, 1250)).toBe(250);
    expect(normalizeAnimationTime({ durationMs: 1000, loop: false, tracks: [] }, 1250)).toBe(1000);

    // Smart animate pairs matching layer names across screens
    const pairs = computeSmartAnimatePairs(next, "screen-a", "screen-b");
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({
      name: "Hero Card",
      fromId: "hero-card",
      toId: "hero-card-b",
      dx: 8,
      dy: -80,
      dRotation: -4,
      fromOpacity: 1,
      toOpacity: 0.85,
    });

    // Video frame planning and pure document materialization at t=0
    const planLoop = planFrameAnimationVideo(next.nodes["screen-a"]!.type === "frame" ? next.nodes["screen-a"]!.animation! : { durationMs: 1000, loop: true, tracks: [] }, 10);
    expect(planLoop.frameCount).toBe(10);
    expect(planLoop.exceedsCap).toBe(false);
    expect(planLoop.timestampsMs[0]).toBe(0);
    expect(planLoop.timestampsMs[9]).toBe(900);

    const planOnce = planFrameAnimationVideo({ durationMs: 1000, loop: false, tracks: [] }, 10);
    expect(planOnce.timestampsMs[0]).toBe(0);
    expect(planOnce.timestampsMs[9]).toBe(1000);

    const docAt0 = frameAnimationDocAt(next, "screen-a", 0);
    const card0 = docAt0.nodes["hero-card"]!;
    expect(card0.type).toBe("rect");
    if (card0.type === "rect") {
      expect(card0.opacity).toBe(0);
      expect(card0.width).toBeCloseTo(342 * 0.92, 4);
      expect(card0.height).toBeCloseTo(180 * 0.92, 4);
      expect(card0.y).toBeCloseTo(120 + (180 - 180 * 0.92) / 2, 4);
    }
    // Original doc must remain untouched
    expect(next.nodes["hero-card"]!.opacity).toBe(1);
  });

  it("captures, upserts, and removes track keyframes cleanly", () => {
    const { doc } = applyOps(createDocument("Capture", "cap-doc"), [
      { op: "create", parentId: null, node: { id: "f1", type: "frame", name: "F1", width: 320, height: 480 } },
      { op: "create", parentId: "f1", node: { id: "box", type: "rect", name: "Box", x: 12, y: 24, width: 100, height: 50, rotation: 15, opacity: 0.8 } },
    ]);

    const kf0 = captureNodeKeyframe(doc, "box", 0, "ease-out");
    expect(kf0).toEqual({ atMs: 0, x: 12, y: 24, width: 100, height: 50, rotation: 15, opacity: 0.8, scale: 1, easing: "ease-out" });

    let anim: FrameAnimation = { durationMs: 800, loop: false, tracks: [] };
    anim = upsertTrackKeyframe(anim, "box", kf0!);
    expect(anim.tracks).toHaveLength(1);
    expect(anim.tracks[0]!.keyframes).toHaveLength(1);

    anim = upsertTrackKeyframe(anim, "box", { atMs: 1200, x: 80, opacity: 1, easing: "spring" });
    expect(anim.durationMs).toBe(1200);
    expect(anim.tracks[0]!.keyframes.map((k) => k.atMs)).toEqual([0, 1200]);

    anim = removeTrackKeyframe(anim, anim.tracks[0]!.id, 0);
    expect(anim.tracks[0]!.keyframes.map((k) => k.atMs)).toEqual([1200]);

    anim = removeTrackKeyframe(anim, anim.tracks[0]!.id, 1200);
    expect(anim.tracks).toHaveLength(0);
  });

  it("rejects out-of-range durationMs and invalid easing", () => {
    const doc = createDocument("Bad", "bad-anim");
    expect(() =>
      applyOps(doc, [
        {
          op: "create",
          parentId: null,
          node: { id: "f1", type: "frame", animation: { durationMs: 10, tracks: [] } },
        },
      ]),
    ).toThrow();
    expect(() =>
      applyOps(doc, [
        {
          op: "create",
          parentId: null,
          node: {
            id: "f2",
            type: "frame",
            interactions: [{ id: "i1", trigger: "click", action: "navigate", targetId: "f2", transition: { kind: "smart-animate", easing: "bounce" as never } }],
          },
        },
      ]),
    ).toThrow();
  });
});
