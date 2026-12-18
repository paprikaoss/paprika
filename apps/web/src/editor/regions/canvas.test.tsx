import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { stubLayout } from "@/test/canvas-fixtures";
import { renderEditorRig, serveDocument } from "@/test/live-harness";

let restoreLayout: () => void;
beforeAll(() => {
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => null });
  Object.defineProperty(document, "elementsFromPoint", { configurable: true, value: () => [] });
});
beforeEach(() => {
  restoreLayout = stubLayout();
});
afterEach(() => {
  restoreLayout();
  vi.useRealTimers();
});

describe("the pin tool on the canvas of the editor", () => {
  it("the form for a pin dragged over an area has the focus when the pointer is released, before the next key can arrive: what is typed right after goes to it, not to the canvas shortcuts", async () => {
    const view = await renderEditorRig({ nodes: 30 });
    serveDocument(view.rig, view.doc);
    await screen.findByRole("banner");
    await screen.findByRole("tree", { name: "Layer tree" });
    fireEvent.keyDown(document.body, { key: "i" });
    const viewport = await screen.findByTestId("viewport");
    expect(viewport.dataset.tool).toBe("pin");
    // The events of a real pointer arrive one task at a time, outside React's `act`: the update a release causes is not flushed for the test.
    const env = globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const before = env.IS_REACT_ACT_ENVIRONMENT;
    env.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      const fire = (target: EventTarget, type: string, x: number, y: number) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === "pointerup" ? 0 : 1, pointerId: 7, clientX: x, clientY: y }));
      fire(viewport, "pointerdown", 100, 100);
      fire(window, "pointermove", 140, 130);
      fire(window, "pointermove", 220, 200);
      fire(window, "pointerup", 220, 200);
      // Nothing was awaited: this is the instant the next key would be dispatched.
      const holder = document.activeElement;
      expect(holder?.tagName, "the field of the form must hold the focus when the next key arrives").toBe("TEXTAREA");
      expect(holder?.closest('[data-testid="new-pin-form"]')).not.toBeNull();
      // A letter that is a shortcut of the canvas (r: rectangle) goes into the field and changes no tool.
      const key = new KeyboardEvent("keydown", { key: "r", bubbles: true, cancelable: true });
      holder?.dispatchEvent(key);
      expect(viewport.dataset.tool).toBe("pin");
    } finally {
      env.IS_REACT_ACT_ENVIRONMENT = before;
      await act(async () => undefined);
    }
  });
});

describe("team member cursors on the canvas", () => {
  it("renders a remote member cursor, updates its name when the team status renames them, and hides it when they leave", async () => {
    const view = await renderEditorRig({ nodes: 4 });
    serveDocument(view.rig, view.doc);
    await screen.findByTestId("viewport");
    const pageId = view.doc.rootIds[0]!;

    await act(async () => {
      view.rig.push({
        type: "team",
        status: {
          id: "me",
          name: "Leo",
          team: { id: "t1", name: "Studio", member: true, members: [{ key: "me", name: "Leo", you: true }, { key: "peer-ana", name: "Ana", you: false }] },
          peers: [{ id: "peer-ana", name: "Ana", state: "direct" }],
          docs: [{ id: view.doc.id, envelopes: 1 }],
        },
      });
      view.rig.push({
        type: "cursor",
        peer: "peer-ana",
        name: "Ana",
        workspaceId: view.doc.id,
        pageId,
        x: 150,
        y: 260,
      });
    });

    const cursor = await screen.findByTestId("peer-cursor");
    expect(cursor.dataset.peer).toBe("peer-ana");
    expect(cursor).toHaveTextContent("Ana");
    expect(cursor.style.translate).toBe("150px 260px");

    await act(async () => {
      view.rig.push({
        type: "team",
        status: {
          id: "me",
          name: "Leo",
          team: { id: "t1", name: "Studio", member: true, members: [{ key: "me", name: "Leo", you: true }, { key: "peer-ana", name: "Ana Paula", you: false }] },
          peers: [{ id: "peer-ana", name: "Ana Paula", state: "direct" }],
          docs: [{ id: view.doc.id, envelopes: 1 }],
        },
      });
    });
    expect(screen.getByTestId("peer-cursor")).toHaveTextContent("Ana Paula");

    await act(async () => {
      view.rig.push({ type: "cursor", peer: "peer-ana", workspaceId: view.doc.id, left: true });
    });
    expect(screen.queryByTestId("peer-cursor")).toBeNull();
  });

  it("sends pointer world coordinates over ws in a shared workspace and sends left on pointer leave", async () => {
    const view = await renderEditorRig({ nodes: 4 });
    serveDocument(view.rig, view.doc);
    const viewport = await screen.findByTestId("viewport");
    const pageId = view.doc.rootIds[0]!;

    // Unshared workspace sends no cursor messages.
    fireEvent.pointerMove(viewport, { clientX: 80, clientY: 90, buttons: 0 });
    expect(view.rig.sockets.last.sentOf("cursor")).toHaveLength(0);

    await act(async () => {
      view.rig.push({
        type: "team",
        status: {
          id: "me",
          name: "Leo",
          team: { id: "t1", name: "Studio", member: true, members: [{ key: "me", name: "Leo", you: true }] },
          peers: [],
          docs: [{ id: view.doc.id, envelopes: 1 }],
        },
      });
    });

    fireEvent.pointerMove(viewport, { clientX: 120, clientY: 160, buttons: 0 });
    await vi.waitFor(() => {
      expect(view.rig.sockets.last.sentOf("cursor").length).toBeGreaterThanOrEqual(1);
    });
    const sent = view.rig.sockets.last.sentOf("cursor");
    expect(sent.at(-1)).toMatchObject({ type: "cursor", workspaceId: view.doc.id, pageId });
    expect(typeof sent.at(-1)?.x).toBe("number");
    expect(typeof sent.at(-1)?.y).toBe("number");

    fireEvent.pointerLeave(viewport);
    const afterLeave = view.rig.sockets.last.sentOf("cursor");
    expect(afterLeave.at(-1)).toEqual({ type: "cursor", workspaceId: view.doc.id, left: true });
  });
});
