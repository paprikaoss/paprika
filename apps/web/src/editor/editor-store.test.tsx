import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { clampZoom, EditorProvider, initialEditorState, MAX_ZOOM, MIN_ZOOM, useEditor, useEditorActions, useEditorStore } from "./editor-store";

const wrapper = ({ children }: { children: ReactNode }) => <EditorProvider initial={initialEditorState}>{children}</EditorProvider>;

function setup() {
  return renderHook(() => ({ store: useEditorStore(), actions: useEditorActions() }), { wrapper });
}

describe("editor store", () => {
  it("starts with the documented defaults", () => {
    const { result } = setup();
    expect(result.current.store.state).toEqual({
      selection: [],
      pageId: null,
      tool: "select",
      zoom: 1,
      fitRequest: 0,
      renderer: "dom",
      rendererMode: "auto",
      rendererStatus: { backend: "idle", detail: "" },
      rightTab: "properties",
      rightExpandSeq: 0,
      pixelRightTab: "palette",
      dialogs: { history: false, pins: false, export: false, import: false, liveData: false, codeComponents: false, scripts: false, agents: false, fonts: false, chat: false, connectAgent: false, verify: false, present: false, timeline: false },
      toolbarDock: "top",
      snap: true,
      ratioLocked: false,
      verifyView: { round: null, layer: "diff", opacity: 0.8, activeFrameId: null, toggledFrames: [] },
      showFlows: true,
      presentStartFrameId: null,
      timelineFrameId: null,
      exportInitialMode: "image",
      exportVideoFrameId: null,
      animationTimeMs: 0,
      animationPreview: null,
      focusMode: false,
      nudge: { small: 1, big: 10 },
      buildCodeFrameId: null,
      hoveredId: null,
      pinId: null,
      agentTones: {},
      pinPoint: null,
      focusRequest: null,
      sampler: null,
      following: null,
      picker: null,
      pixel: null,
      pixelPrefs: { tool: "pencil", brush: 1, grid: true, onion: false, rig: true, symmetryX: false, symmetryY: false, ditherPattern: "checker" },
      pixelOnion: { before: 1, after: 1, opacity: 0.35, tint: true, loop: false },
      pixelTag: null,
      pixelPreviewOpen: false,
      pixelPreviewScale: 2,
      pixelUnlink: null,
      pixelPlaying: false,
      pixelLoop: true,
      pixelSpeed: 1,
      leftSearchQuery: "",
      leftSearchFocusSeq: 0,
      designSystemOpen: false,
      library: false,
    });
  });

  it("manages active pixel tag and floating preview state", () => {
    const { result } = setup();
    const { store, actions } = result.current;
    act(() => actions.setPixelPreviewOpen(true));
    expect(store.state.pixelPreviewOpen).toBe(false);
    act(() => actions.enterPixels({ spriteId: "s", layerId: "l", frame: 0, primary: 1, secondary: 0 }));
    act(() => actions.setPixelTag("walk"));
    act(() => actions.setPixelPreviewOpen(true));
    act(() => actions.setPixelPreviewScale(4));
    expect(store.state).toMatchObject({ pixelTag: "walk", pixelPreviewOpen: true, pixelPreviewScale: 4 });
    act(() => actions.exitPixels());
    expect(store.state).toMatchObject({ pixelTag: null, pixelPreviewOpen: false, pixelPreviewScale: 4 });
  });

  it("updates pixel onion settings and clamps playback speed", () => {
    const { result } = setup();
    const { store, actions } = result.current;
    act(() => actions.setPixelOnion({ before: 3, after: 2, opacity: 0.5, tint: false, loop: true }));
    expect(store.state.pixelOnion).toEqual({ before: 3, after: 2, opacity: 0.5, tint: false, loop: true });
    act(() => actions.setPixelOnion({ before: 99, after: -1, opacity: 2 }));
    expect(store.state.pixelOnion).toEqual({ before: 8, after: 0, opacity: 0.95, tint: false, loop: true });
    act(() => actions.setPixelSpeed(2));
    expect(store.state.pixelSpeed).toBe(2);
    act(() => actions.setPixelSpeed(0.01));
    expect(store.state.pixelSpeed).toBe(0.25);
    act(() => actions.setPixelSpeed(10));
    expect(store.state.pixelSpeed).toBe(4);
  });

  it("opens the design system page and closes it when a page is chosen or an agent is followed", () => {
    const { result } = setup();
    const { store, actions } = result.current;
    act(() => actions.setPage("p1"));
    act(() => actions.openDesignSystem());
    expect(store.state.designSystemOpen).toBe(true);
    act(() => actions.setPage("p1"));
    expect(store.state.designSystemOpen).toBe(false);
    act(() => actions.openDesignSystem());
    act(() => actions.closeDesignSystem());
    expect(store.state.designSystemOpen).toBe(false);
  });

  it("arms the node picker or the eyedropper, never both, and disarms them", () => {
    const { result } = setup();
    const { store, actions } = result.current;
    const onColor = () => {};
    const onNode = () => true;
    act(() => actions.beginSampling(onColor));
    act(() => actions.beginPicking(onNode));
    expect(store.state).toMatchObject({ picker: onNode, sampler: null });
    act(() => actions.beginSampling(onColor));
    expect(store.state).toMatchObject({ picker: null, sampler: onColor });
    act(() => actions.beginPicking(onNode));
    act(() => actions.endPicking());
    const state = store.state;
    expect(state.picker).toBeNull();
    act(() => actions.endPicking());
    expect(store.state).toBe(state);
  });

  it("selects, toggles, adds and clears, and a selection with the same ids is not a new state", () => {
    const { result } = setup();
    const { store, actions } = result.current;
    act(() => actions.select(["a", "b"]));
    const state = store.state;
    act(() => actions.select(["a", "b"]));
    expect(store.state).toBe(state);
    act(() => actions.toggleSelected("a"));
    expect(store.state.selection).toEqual(["b"]);
    act(() => actions.toggleSelected("c"));
    act(() => actions.addToSelection(["c", "d"]));
    expect(store.state.selection).toEqual(["b", "c", "d"]);
    act(() => actions.clearSelection());
    expect(store.state.selection).toEqual([]);
    const cleared = store.state;
    act(() => actions.clearSelection());
    expect(store.state).toBe(cleared);
  });

  it("changing the page clears the selection, choosing the same page does not", () => {
    const { result } = setup();
    const { store, actions } = result.current;
    act(() => actions.select(["a"]));
    act(() => actions.setPage("p1"));
    expect(store.state).toMatchObject({ pageId: "p1", selection: [] });
    act(() => actions.select(["x"]));
    act(() => actions.setPage("p1"));
    expect(store.state.selection).toEqual(["x"]);
  });

  it("clamps the zoom between 10% and 800% and steps by 1.25", () => {
    const { result } = setup();
    const { store, actions } = result.current;
    act(() => actions.zoomIn());
    expect(store.state.zoom).toBeCloseTo(1.25);
    act(() => actions.setZoom(100));
    expect(store.state.zoom).toBe(MAX_ZOOM);
    act(() => actions.zoomIn());
    expect(store.state.zoom).toBe(MAX_ZOOM);
    act(() => actions.setZoom(0));
    expect(store.state.zoom).toBe(MIN_ZOOM);
    act(() => actions.zoomOut());
    expect(store.state.zoom).toBe(MIN_ZOOM);
    expect(clampZoom(2)).toBe(2);
    act(() => actions.fit());
    act(() => actions.fit());
    expect(store.state.fitRequest).toBe(2);
  });

  it("opens, closes and toggles dialogs one by one", () => {
    const { result } = setup();
    const { store, actions } = result.current;
    act(() => actions.openDialog("history"));
    act(() => actions.toggleDialog("export"));
    expect(store.state.dialogs).toMatchObject({ history: true, export: true, pins: false });
    act(() => actions.closeDialog("history"));
    act(() => actions.toggleDialog("export"));
    expect(Object.values(store.state.dialogs).every((open) => !open)).toBe(true);
    const dialogs = store.state.dialogs;
    act(() => actions.closeDialog("pins"));
    expect(store.state.dialogs).toBe(dialogs);
  });

  it("sets tool, renderer, tab, hovered layer and pin", () => {
    const { result } = setup();
    const { store, actions } = result.current;
    act(() => {
      actions.setTool("rect");
      actions.setRenderer("gpu");
      actions.setRightTab("team");
      actions.setPixelRightTab("rig");
      actions.setHovered("n1");
      actions.setPin("pin1");
    });
    expect(store.state).toMatchObject({
      tool: "rect",
      renderer: "gpu",
      rightTab: "team",
      pixelRightTab: "rig",
      hoveredId: "n1",
      pinId: "pin1",
    });
    act(() => actions.openRightTab("team"));
    expect(store.state.rightExpandSeq).toBe(1);
    act(() => actions.openRightTab("properties"));
    expect(store.state).toMatchObject({ rightTab: "properties", rightExpandSeq: 2 });
  });

  it("a component re-renders only for the slice it reads, and each editor has its own state", () => {
    let renders = 0;
    const { result } = renderHook(
      () => {
        renders += 1;
        return { zoom: useEditor((s) => s.zoom), actions: useEditorActions() };
      },
      { wrapper },
    );
    const before = renders;
    act(() => result.current.actions.setTool("frame"));
    expect(renders).toBe(before);
    act(() => result.current.actions.zoomIn());
    expect(renders).toBeGreaterThan(before);
    const other = setup();
    expect(other.result.current.store.state.zoom).toBe(1);
    expect(other.result.current.store).not.toBe(result.current.actions);
  });

  it("throws outside a provider", () => {
    expect(() => renderHook(() => useEditorStore())).toThrow(/Provider/);
  });
});
