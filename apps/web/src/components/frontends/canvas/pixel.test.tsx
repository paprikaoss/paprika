import {
  applyOps,
  createDocument,
  encodeCel,
  type Document,
  type Op,
} from "@paprika/core";
import { act, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubLayout, testDefaults } from "@/test/canvas-fixtures";
import { Canvas, createCanvasFeed, type CanvasPixelEdit, type CanvasProps } from "./index";

const cel = (x: number, y: number, w: number, h: number, px: number[]) => ({
  x,
  y,
  w,
  h,
  data: encodeCel(Uint8Array.from(px), 1),
});

function spriteDoc(): Document {
  const ops: Op[] = [
    { op: "add_page", id: "page", name: "Page" } as unknown as Op,
    {
      op: "create",
      parentId: "page",
      node: {
        type: "sprite",
        id: "s",
        name: "Hero",
        x: 100,
        y: 50,
        width: 80,
        height: 40,
        gridWidth: 4,
        gridHeight: 2,
        palette: [
          { color: "#00000000" },
          { color: "#ff0000" },
          { color: "#0000ff" },
        ],
        frames: [{ duration: 100 }, { duration: 100 }],
      },
    } as unknown as Op,
    {
      op: "create",
      parentId: "s",
      node: {
        type: "sprite_layer",
        id: "l0",
        name: "base",
        cels: { "0": cel(0, 0, 2, 1, [1, 2]), "1": { link: 0 } },
      },
    } as unknown as Op,
    {
      op: "create",
      parentId: "s",
      node: { type: "sprite_layer", id: "l1", name: "Outline", locked: true },
    } as unknown as Op,
  ];
  return applyOps(createDocument("Sprites", "doc-s"), ops).doc;
}

const edit = (patch: Partial<CanvasPixelEdit> = {}): CanvasPixelEdit => ({
  spriteId: "s",
  layerId: "l0",
  frame: 0,
  tool: "pencil",
  primary: 1,
  secondary: 0,
  brush: 1,
  grid: true,
  onion: false,
  ...patch,
});

let restore: () => void;
beforeEach(() => {
  restore = stubLayout();
  vi.useFakeTimers({
    toFake: [
      "setTimeout",
      "clearTimeout",
      "requestAnimationFrame",
      "cancelAnimationFrame",
    ],
  });
});
afterEach(() => {
  restore();
  vi.useRealTimers();
});

function mount(
  pixel: CanvasPixelEdit | null = edit(),
  extra: Pick<CanvasProps, "onPixelLocked" | "onPixelLinked"> = {},
) {
  const feed = createCanvasFeed({
    doc: spriteDoc(),
    pageId: "page",
    tool: "select",
    selection: ["s"],
    pixel,
  });
  const onApply = vi.fn<(ops: Op[], label: string) => Promise<boolean>>(
    async () => true,
  );
  const onError = vi.fn();
  const onPixelSample = vi.fn();
  const onEditSprite = vi.fn();
  const view = render(
    <Canvas
      feed={feed}
      onSelect={vi.fn()}
      onApply={onApply}
      onError={onError}
      onPixelSample={onPixelSample}
      onEditSprite={onEditSprite}
      defaults={testDefaults}
      {...extra}
    />,
  );
  act(() => void vi.advanceTimersByTime(40));
  const scoped = within(view.container);
  const world = scoped.getByTestId("canvas-world");
  const m =
    /translate\(([-\d.e]+)px(?:,\s*([-\d.e]+)px)?\)\s*scale\(([-\d.e]+)\)/.exec(
      world.style.transform,
    ) ?? [];
  const cam = {
    x: Number(m[1] ?? 0),
    y: Number(m[2] ?? 0),
    zoom: Number(m[3] ?? 1),
  };
  const cell = (x: number, y: number) => ({
    clientX: cam.x + (100 + x * 20 + 10) * cam.zoom,
    clientY: cam.y + (50 + y * 20 + 10) * cam.zoom,
  });
  const sprite = world.querySelector<HTMLElement>('[data-paprika-id="s"]')!;
  return {
    ...view,
    feed,
    onApply,
    onError,
    onPixelSample,
    onEditSprite,
    cell,
    sprite,
  };
}

let pointer = 0;
function stroke(
  target: Element,
  points: { clientX: number; clientY: number }[],
  init: PointerEventInit = {},
) {
  pointer += 1;
  const id = pointer;
  fireEvent.pointerDown(target, {
    button: 0,
    pointerId: id,
    ...points[0],
    ...init,
  });
  for (const p of points.slice(1))
    fireEvent.pointerMove(window, { pointerId: id, ...p, ...init });
  fireEvent.pointerUp(window, {
    pointerId: id,
    ...points[points.length - 1],
    ...init,
  });
}

const sent = (m: ReturnType<typeof mount>) =>
  m.onApply.mock.calls.map(([ops, label]) => ({ ops, label }));

describe("pixel edit mode", () => {
  it("shows the sprite's frame with a pixel grid over it", () => {
    const m = mount();
    const layer = m.getByTestId("pixel-edit");
    expect(layer.dataset.pixelEdit).toBe("s");
    expect(layer.querySelector("[data-pixel-grid]")).not.toBeNull();
    expect(layer.querySelector('[data-pixel-frame="0"]')).not.toBeNull();
    act(() => m.feed.update({ pixel: edit({ grid: false, frame: 1 }) }));
    expect(layer.querySelector("[data-pixel-grid]")).toBeNull();
    act(() => m.feed.update({ pixel: null }));
    expect(m.queryByTestId("pixel-edit")).toBeNull();
  });

  it("sends one paint op per stroke, along the whole path of the pointer", () => {
    const m = mount();
    stroke(m.sprite, [m.cell(0, 1), m.cell(3, 1)]);
    expect(sent(m)).toEqual([
      {
        label: "paint pixels",
        ops: [
          {
            op: "paint",
            id: "l0",
            frame: 0,
            runs: [{ x: 0, y: 1, values: [1, 1, 1, 1] }],
          },
        ],
      },
    ]);
  });

  it("paints the secondary colour with the right button and transparency with the eraser", () => {
    const m = mount();
    stroke(m.sprite, [m.cell(2, 0)], { button: 2 });
    act(() => m.feed.update({ pixel: edit({ tool: "eraser" }) }));
    stroke(m.sprite, [m.cell(0, 0), m.cell(1, 0)]);
    expect(sent(m).map((s) => [s.label, s.ops])).toEqual([
      [
        "paint pixels",
        [
          {
            op: "paint",
            id: "l0",
            frame: 0,
            runs: [{ x: 2, y: 0, values: [0] }],
          },
        ],
      ],
      [
        "erase pixels",
        [
          {
            op: "paint",
            id: "l0",
            frame: 0,
            runs: [{ x: 0, y: 0, values: [0, 0] }],
          },
        ],
      ],
    ]);
  });

  it("draws lines and rectangles from the press, and fills an area with the bucket", () => {
    const m = mount(edit({ tool: "line", primary: 2 }));
    stroke(m.sprite, [m.cell(0, 0), m.cell(1, 1), m.cell(3, 1)]);
    act(() => m.feed.update({ pixel: edit({ tool: "rect" }) }));
    stroke(m.sprite, [m.cell(0, 0), m.cell(2, 1)]);
    act(() => m.feed.update({ pixel: edit({ tool: "bucket", primary: 2 }) }));
    stroke(m.sprite, [m.cell(3, 1)]);
    const runs = sent(m).map((s) => [
      s.label,
      (s.ops[0] as unknown as { runs: unknown }).runs,
    ]);
    expect(runs).toEqual([
      [
        "draw pixel line",
        [
          { x: 0, y: 0, values: [2, 2] },
          { x: 2, y: 1, values: [2, 2] },
        ],
      ],
      [
        "draw pixel rectangle",
        [
          { x: 0, y: 0, values: [1, 1, 1] },
          { x: 0, y: 1, values: [1, 1, 1] },
        ],
      ],
      [
        "fill pixels",
        [
          { x: 2, y: 0, values: [2, 2] },
          { x: 0, y: 1, values: [2, 2, 2, 2] },
        ],
      ],
    ]);
  });

  it("reads a colour with the eyedropper, or the pencil with Alt, and sends nothing", () => {
    const m = mount(edit({ tool: "eyedropper" }));
    stroke(m.sprite, [m.cell(1, 0)]);
    act(() => m.feed.update({ pixel: edit() }));
    stroke(m.sprite, [m.cell(0, 0)], { altKey: true, button: 2 });
    expect(m.onPixelSample.mock.calls).toEqual([
      [2, false],
      [1, true],
    ]);
    expect(m.onApply).not.toHaveBeenCalled();
  });

  it("refuses a locked layer and a linked cel, and says why", () => {
    const m = mount(edit({ layerId: "l1" }));
    stroke(m.sprite, [m.cell(0, 0)]);
    act(() => m.feed.update({ pixel: edit({ frame: 1 }) }));
    stroke(m.sprite, [m.cell(0, 0)]);
    expect(m.onApply).not.toHaveBeenCalled();
    expect(m.onError.mock.calls.map(([text]) => text)).toEqual([
      "Outline is locked. Unlock the layer to paint on it.",
      "Frame 2 repeats frame 1. Painting on it would separate the cel. Paint frame 1 to change both.",
    ]);
  });

  it("hands a locked layer to the owner's warning and a linked cel to its confirmation", async () => {
    const onPixelLocked = vi.fn();
    let answer: (ok: boolean) => void = () => {};
    const onPixelLinked = vi.fn(
      () => new Promise<boolean>((resolve) => (answer = resolve)),
    );
    const m = mount(edit({ layerId: "l1" }), { onPixelLocked, onPixelLinked });
    stroke(m.sprite, [m.cell(0, 0)]);
    expect(onPixelLocked).toHaveBeenCalledWith("l1", "Outline");
    act(() => m.feed.update({ pixel: edit({ frame: 1, primary: 2 }) }));
    stroke(m.sprite, [m.cell(0, 0), m.cell(1, 0)]);
    expect(onPixelLinked).toHaveBeenCalledWith(1, 0);
    expect(m.onApply).not.toHaveBeenCalled();
    await act(async () => answer(false));
    expect(m.onApply).not.toHaveBeenCalled();
    stroke(m.sprite, [m.cell(0, 0), m.cell(1, 0)]);
    await act(async () => answer(true));
    expect(sent(m)).toEqual([
      {
        ops: [
          {
            op: "paint",
            id: "l0",
            frame: 1,
            runs: [{ x: 0, y: 0, values: [2] }],
            unlink: true,
          },
        ],
        label: "paint pixels",
      },
    ]);
    expect(m.onError).not.toHaveBeenCalled();
  });

  it("a double click on a sprite asks for the mode, and inside the mode does nothing else", () => {
    const m = mount(null);
    fireEvent.doubleClick(m.sprite);
    expect(m.onEditSprite).toHaveBeenCalledWith("s", null);
    act(() => m.feed.update({ pixel: edit() }));
    fireEvent.doubleClick(m.sprite);
    expect(m.onEditSprite).toHaveBeenCalledTimes(1);
  });

  it("renders onion canvas without current-frame pixels so erasing reveals transparency", () => {
    const orig = HTMLCanvasElement.prototype.getContext;
    const origImageData = globalThis.ImageData;
    class FakeImageData {
      constructor(
        public data: Uint8ClampedArray,
        public width: number,
        public height: number,
      ) {}
    }
    vi.stubGlobal("ImageData", FakeImageData);
    const drawn: { canvas: HTMLCanvasElement; data: Uint8ClampedArray }[] = [];
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
      return {
        clearRect: vi.fn(),
        putImageData: (img: ImageData) => {
          drawn.push({ canvas: this, data: new Uint8ClampedArray(img.data) });
        },
      } as unknown as CanvasRenderingContext2D;
    } as unknown as typeof HTMLCanvasElement.prototype.getContext;
    try {
      const m = mount(
        edit({
          frame: 0,
          onion: true,
          onionSettings: { before: 1, after: 0, opacity: 0.5, tint: true, loop: false },
        }),
      );
      const onionCanvas = m.container.querySelector("[data-pixel-onion]");
      const onionDraws = drawn.filter((d) => d.canvas === onionCanvas);
      expect(onionDraws.length).toBeGreaterThan(0);
      // Frame 0 has no previous frame (before=1, loop=false), so onion canvas must be completely transparent
      expect(onionDraws[onionDraws.length - 1]!.data.every((b) => b === 0)).toBe(true);
    } finally {
      HTMLCanvasElement.prototype.getContext = orig;
      vi.stubGlobal("ImageData", origImageData);
    }
  });

  it("requests a software 2d context (willReadFrequently) for sprite canvases so WebKitGTK does not overlap-promote the zoomed world", () => {
    const orig = HTMLCanvasElement.prototype.getContext;
    const calls: { canvas: HTMLCanvasElement; type: string; opts: unknown }[] = [];
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, opts?: unknown) {
      calls.push({ canvas: this, type, opts });
      return null;
    } as unknown as typeof HTMLCanvasElement.prototype.getContext;
    try {
      const m = mount(null);
      const spriteCanvas = m.container.querySelector("[data-sprite-canvas]");
      expect(spriteCanvas).not.toBeNull();
      const call = calls.find((c) => c.canvas === spriteCanvas);
      expect(call).toMatchObject({ type: "2d", opts: { willReadFrequently: true } });
    } finally {
      HTMLCanvasElement.prototype.getContext = orig;
    }
  });

  it("requests software 2d contexts (willReadFrequently) for pixel-edit main and onion canvases so WebKitGTK does not promote accelerated layers inside zoomed overlays", () => {
    const orig = HTMLCanvasElement.prototype.getContext;
    const calls: { canvas: HTMLCanvasElement; type: string; opts: unknown }[] = [];
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, opts?: unknown) {
      calls.push({ canvas: this, type, opts });
      return null;
    } as unknown as typeof HTMLCanvasElement.prototype.getContext;
    try {
      const m = mount(edit({ onion: true }));
      const mainCanvas = m.container.querySelector("[data-pixel-frame]");
      const onionCanvas = m.container.querySelector("[data-pixel-onion]");
      expect(mainCanvas).not.toBeNull();
      expect(onionCanvas).not.toBeNull();
      expect(calls.find((c) => c.canvas === mainCanvas)).toMatchObject({ type: "2d", opts: { willReadFrequently: true } });
      expect(calls.find((c) => c.canvas === onionCanvas)).toMatchObject({ type: "2d", opts: { willReadFrequently: true } });
    } finally {
      HTMLCanvasElement.prototype.getContext = orig;
    }
  });

  it("draws the pixel-edit frame border in counter-scaled screen pixels so WebKit does not drop it at high zoom", () => {
    const m = mount(edit());
    const border = m.container.querySelector<HTMLElement>("[data-pixel-border]");
    expect(border).not.toBeNull();
    expect(border!.style.boxShadow).toContain("1.5px");
    expect(border!.style.boxShadow).not.toContain("--view-zoom");
    expect(border!.style.transform).toContain("scale(calc(1 / var(--view-zoom, 1)))");
  });
});
