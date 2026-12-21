import { describe, expect, it, vi } from "vitest";
import {
  createNativeGpuRenderer,
  encodeFontPacket,
  encodeImagePacket,
  encodeRenderViewPacket,
  encodeScenePacket,
  type DesktopGpuInfo,
  type DesktopGpuTransport,
  type NativeGpuStats,
} from "./native-gpu";

const readyInfo: DesktopGpuInfo = {
  enabled: true,
  supported: true,
  adapterName: "NVIDIA GeForce RTX 5090",
  backend: "Vulkan",
  deviceType: "DiscreteGpu",
  driver: "NVIDIA",
  reason: "",
};

function makeFake2dCanvas(width = 4, height = 2) {
  const putImageData = vi.fn();
  const canvas = {
    width,
    height,
    getContext: vi.fn((kind: string) => {
      if (kind === "2d") return { putImageData };
      return null;
    }),
  } as unknown as HTMLCanvasElement & { __paprikaNativeGpuStats?: NativeGpuStats };
  return { canvas, putImageData };
}

function makeFakeWebGl2Canvas(width = 4, height = 2) {
  const texImage2D = vi.fn();
  const texSubImage2D = vi.fn();
  const drawArrays = vi.fn();
  const deleteTexture = vi.fn();
  const deleteProgram = vi.fn();
  const gl = {
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    COMPILE_STATUS: 3,
    LINK_STATUS: 4,
    TEXTURE_2D: 5,
    TEXTURE_MIN_FILTER: 6,
    TEXTURE_MAG_FILTER: 7,
    TEXTURE_WRAP_S: 8,
    TEXTURE_WRAP_T: 9,
    NEAREST: 10,
    CLAMP_TO_EDGE: 11,
    UNPACK_ALIGNMENT: 12,
    BLEND: 13,
    DEPTH_TEST: 14,
    SCISSOR_TEST: 15,
    RGBA8: 16,
    RGBA: 17,
    UNSIGNED_BYTE: 18,
    TRIANGLES: 19,
    createShader: vi.fn(() => ({})),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => true),
    deleteShader: vi.fn(),
    createProgram: vi.fn(() => ({})),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    deleteProgram,
    createTexture: vi.fn(() => ({})),
    bindTexture: vi.fn(),
    texParameteri: vi.fn(),
    pixelStorei: vi.fn(),
    useProgram: vi.fn(),
    getUniformLocation: vi.fn(() => ({})),
    uniform1i: vi.fn(),
    disable: vi.fn(),
    isContextLost: vi.fn(() => false),
    viewport: vi.fn(),
    texImage2D,
    texSubImage2D,
    drawArrays,
    deleteTexture,
  };
  const canvas = {
    width,
    height,
    style: { left: "", top: "", right: "", bottom: "", width: "", height: "" },
    getContext: vi.fn((kind: string) => (kind === "webgl2" ? gl : null)),
  } as unknown as HTMLCanvasElement & { __paprikaNativeGpuStats?: NativeGpuStats };
  return { canvas, gl, texImage2D, texSubImage2D, drawArrays, deleteTexture, deleteProgram };
}

describe("native GPU binary packet encoders", () => {
  it("encodes scene, image, font and renderView packets in little-endian layout matching Rust", () => {
    const data = new Float32Array([1.5, -2.25]);
    const images = new Uint32Array([7, 9]);
    const scenePkt = encodeScenePacket(data, "M0 0", "t", "g", images);
    const dv = new DataView(scenePkt.buffer);
    expect(dv.getUint32(0, true)).toBe(2);
    expect(dv.getFloat32(4, true)).toBeCloseTo(1.5);
    expect(dv.getFloat32(8, true)).toBeCloseTo(-2.25);
    expect(dv.getUint32(12, true)).toBe(4); // "M0 0"
    expect(dv.getUint32(scenePkt.byteLength - 12, true)).toBe(2);
    expect(dv.getUint32(scenePkt.byteLength - 8, true)).toBe(7);
    expect(dv.getUint32(scenePkt.byteLength - 4, true)).toBe(9);

    const imgPkt = encodeImagePacket(3, 2, 1, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
    const imgDv = new DataView(imgPkt.buffer);
    expect(imgDv.getUint32(0, true)).toBe(3);
    expect(imgDv.getUint32(4, true)).toBe(2);
    expect(imgDv.getUint32(8, true)).toBe(1);
    expect(imgPkt.byteLength).toBe(20);

    const fontPkt = encodeFontPacket(600, new Uint8Array([9, 8, 7]));
    expect(new DataView(fontPkt.buffer).getUint32(0, true)).toBe(600);
    expect(fontPkt.byteLength).toBe(7);

    const viewPkt = encodeRenderViewPacket(12.5, -4, 2, 320, 200, [0.1, 0.2, 0.3, 0.4]);
    expect(viewPkt.byteLength).toBe(48);
    const vdv = new DataView(viewPkt.buffer);
    expect(vdv.getFloat64(0, true)).toBe(12.5);
    expect(vdv.getFloat64(8, true)).toBe(-4);
    expect(vdv.getFloat64(16, true)).toBe(2);
    expect(vdv.getUint32(24, true)).toBe(320);
    expect(vdv.getUint32(28, true)).toBe(200);
    expect(vdv.getFloat32(44, true)).toBeCloseTo(0.4);
  });
});

describe("createNativeGpuRenderer", () => {
  it("prefers software 2D putImageData (willReadFrequently) even when WebGL2 is also available so WebKitGTK does not overlap-promote zoomed DOM glyphs", async () => {
    const putImageData = vi.fn();
    const { gl } = makeFakeWebGl2Canvas(2, 2);
    const canvas = {
      width: 2,
      height: 2,
      getContext: vi.fn((kind: string) => {
        if (kind === "2d") return { putImageData };
        if (kind === "webgl2") return gl;
        return null;
      }),
    } as unknown as HTMLCanvasElement & { __paprikaNativeGpuStats?: NativeGpuStats };
    const OrigImageData = globalThis.ImageData;
    globalThis.ImageData = class {
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(data: Uint8ClampedArray, w: number, h: number) {
        this.data = data;
        this.width = w;
        this.height = h;
      }
    } as unknown as typeof ImageData;
    try {
      const transport: DesktopGpuTransport = {
        info: vi.fn(async () => readyInfo),
        setScene: vi.fn(async () => true),
        renderView: vi.fn(async () => new Uint8Array(2 * 2 * 4).buffer),
        addImage: vi.fn(async () => {}),
        removeImage: vi.fn(async () => {}),
        addFont: vi.fn(async () => {}),
      };
      const r = await createNativeGpuRenderer(canvas, transport);
      expect(canvas.getContext).toHaveBeenCalledWith("2d", { willReadFrequently: true });
      expect(canvas.getContext).not.toHaveBeenCalledWith("webgl2", expect.anything());
      expect(r.adapterInfo).toContain("2d");
      expect(canvas.__paprikaNativeGpuStats?.blitter).toBe("2d");
      r.render(0, 0, 1);
      await r.finish();
      expect(putImageData).toHaveBeenCalledTimes(1);
      r.free();
    } finally {
      globalThis.ImageData = OrigImageData;
    }
  });

  it("falls back to WebGL2 texImage2D/texSubImage2D when 2D context is unavailable", async () => {
    const { canvas, texImage2D, texSubImage2D, drawArrays, deleteTexture, deleteProgram } = makeFakeWebGl2Canvas(4, 2);
    const order: string[] = [];
    const transport: DesktopGpuTransport = {
      info: vi.fn(async () => readyInfo),
      setScene: vi.fn(async () => {
        order.push("scene");
        return true;
      }),
      renderView: vi.fn(async () => {
        order.push("render");
        return new Uint8Array(4 * 2 * 4).buffer;
      }),
      addImage: vi.fn(async () => {
        order.push("image");
      }),
      removeImage: vi.fn(async () => {
        order.push("remove");
      }),
      addFont: vi.fn(async () => {
        order.push("font");
      }),
    };

    const r = await createNativeGpuRenderer(canvas, transport);
    expect(r.backend).toBe("native-gpu");
    expect(r.adapterInfo).toContain("NVIDIA GeForce RTX 5090");
    expect(r.adapterInfo).toContain("webgl2");

    r.addFont(400, new Uint8Array([1, 2, 3]));
    r.addImage(1, 1, 1, new Uint8Array([255, 0, 0, 255]));
    r.setScene(new Float32Array(0), "", "", "", new Uint32Array([1]));
    r.render(0, 0, 1);
    await r.finish();

    expect(order).toEqual(["font", "image", "scene", "render"]);
    expect(texImage2D).toHaveBeenCalledTimes(1);
    expect(texSubImage2D).toHaveBeenCalledTimes(0);
    expect(drawArrays).toHaveBeenCalledTimes(1);

    // Pan/zoom frame reuses cached scene (no extra setScene call) and uses texSubImage2D.
    r.render(10, 20, 1.5);
    await r.finish();
    expect(transport.setScene).toHaveBeenCalledTimes(1);
    expect(texImage2D).toHaveBeenCalledTimes(1);
    expect(texSubImage2D).toHaveBeenCalledTimes(1);
    expect(canvas.__paprikaNativeGpuStats?.frames).toBe(2);
    expect(canvas.__paprikaNativeGpuStats?.blitter).toBe("webgl2");

    r.free();
    expect(deleteTexture).toHaveBeenCalledTimes(1);
    expect(deleteProgram).toHaveBeenCalledTimes(1);
  });

  it("blits via 2D putImageData when only a 2D context is available", async () => {
    const { canvas, putImageData } = makeFake2dCanvas(2, 2);
    const OrigImageData = globalThis.ImageData;
    globalThis.ImageData = class {
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(data: Uint8ClampedArray, w: number, h: number) {
        this.data = data;
        this.width = w;
        this.height = h;
      }
    } as unknown as typeof ImageData;
    try {
      const transport: DesktopGpuTransport = {
        info: vi.fn(async () => readyInfo),
        setScene: vi.fn(async () => true),
        renderView: vi.fn(async () => new Uint8Array(2 * 2 * 4).buffer),
        addImage: vi.fn(async () => {}),
        removeImage: vi.fn(async () => {}),
        addFont: vi.fn(async () => {}),
      };
      const r = await createNativeGpuRenderer(canvas, transport);
      expect(r.adapterInfo).toContain("2d");
      r.render(0, 0, 1);
      await r.finish();
      expect(putImageData).toHaveBeenCalledTimes(1);
      r.free();
    } finally {
      globalThis.ImageData = OrigImageData;
    }
  });

  it("coalesces rapid pan/zoom frames and surfaces IPC errors via finish() and deviceError", async () => {
    const { canvas } = makeFakeWebGl2Canvas(2, 2);
    let resolveFirst!: (buf: ArrayBuffer) => void;
    let calls = 0;
    const transport: DesktopGpuTransport = {
      info: vi.fn(async () => readyInfo),
      setScene: vi.fn(async () => true),
      renderView: vi.fn(() => {
        calls += 1;
        if (calls === 1) {
          return new Promise<ArrayBuffer>((res) => {
            resolveFirst = res;
          });
        }
        return Promise.reject(new Error("Vulkan device lost"));
      }),
      addImage: vi.fn(async () => {}),
      removeImage: vi.fn(async () => {}),
      addFont: vi.fn(async () => {}),
    };

    const r = await createNativeGpuRenderer(canvas, transport);
    r.render(1, 0, 1);
    r.render(2, 0, 1);
    r.render(3, 0, 1); // overwrites (2, 0, 1) while (1, 0, 1) is in flight
    resolveFirst(new Uint8Array(2 * 2 * 4).buffer);
    await expect(r.finish()).rejects.toThrow("Vulkan device lost");
    expect(calls).toBe(2);
    expect(r.deviceError).toContain("Vulkan device lost");
    expect(() => r.render(4, 0, 1)).toThrow("Vulkan device lost");
    r.free();
  });

  it("rejects initialization cleanly when Vulkan adapter is unsupported", async () => {
    const { canvas } = makeFakeWebGl2Canvas(2, 2);
    const transport: DesktopGpuTransport = {
      info: vi.fn(async () => ({ ...readyInfo, supported: false, reason: "software Vulkan adapter (llvmpipe) rejected" })),
      setScene: vi.fn(async () => true),
      renderView: vi.fn(async () => new ArrayBuffer(0)),
      addImage: vi.fn(async () => {}),
      removeImage: vi.fn(async () => {}),
      addFont: vi.fn(async () => {}),
    };
    await expect(createNativeGpuRenderer(canvas, transport)).rejects.toThrow("llvmpipe");
  });

  it("defers canvas resize until each async frame blits and never drops in-flight frames during continuous panel resize", async () => {
    const { canvas, gl, drawArrays } = makeFakeWebGl2Canvas(4, 2);
    const pending: Array<{ width: number; height: number; resolve: (buf: ArrayBuffer) => void }> = [];
    const blits: Array<{ w: number; h: number; styleW: string; styleLeft: string }> = [];
    drawArrays.mockImplementation(() => {
      blits.push({ w: canvas.width, h: canvas.height, styleW: canvas.style.width, styleLeft: canvas.style.left });
    });

    const transport: DesktopGpuTransport = {
      info: vi.fn(async () => readyInfo),
      setScene: vi.fn(async () => true),
      renderView: vi.fn((pkt: Uint8Array) => {
        const dv = new DataView(pkt.buffer, pkt.byteOffset, pkt.byteLength);
        const w = dv.getUint32(24, true);
        const h = dv.getUint32(28, true);
        return new Promise<ArrayBuffer>((resolve) => {
          pending.push({ width: w, height: h, resolve });
        });
      }),
      addImage: vi.fn(async () => {}),
      removeImage: vi.fn(async () => {}),
      addFont: vi.fn(async () => {}),
    };

    const r = await createNativeGpuRenderer(canvas, transport);
    expect(canvas.getContext).toHaveBeenCalledWith("webgl2", expect.objectContaining({ preserveDrawingBuffer: true }));

    // Initial render at 4x2.
    expect(r.setTargetSize?.(4, 2, { left: 0, top: 0, width: 4, height: 2 })).toBe(true);
    r.render(0, 0, 1);
    expect(pending).toHaveLength(1);
    pending.shift()!.resolve(new Uint8Array(4 * 2 * 4).buffer);
    await r.finish();
    expect(blits).toEqual([{ w: 4, h: 2, styleW: "4px", styleLeft: "0px" }]);

    // Panel resize starts: target size changes to 6x2, then 8x2 while 6x2 is still in flight.
    expect(r.setTargetSize?.(6, 2, { left: -0.5, top: 0, width: 6, height: 2 })).toBe(true);
    // Canvas backing buffer and style must NOT be cleared/changed before the 6x2 frame arrives!
    expect(canvas.width).toBe(4);
    expect(canvas.style.width).toBe("4px");
    r.render(0, 0, 1);
    expect(pending).toHaveLength(1);
    expect(pending[0]!.width).toBe(6);

    // Another resize tick arrives before 6x2 finishes.
    expect(r.setTargetSize?.(8, 2, { left: -0.25, top: 0, width: 8, height: 2 })).toBe(true);
    expect(canvas.width).toBe(4);
    expect(canvas.style.width).toBe("4px");
    r.render(0, 0, 1);

    // 6x2 finishes: it must STILL blit atomically (no dropped frame / blank canvas during continuous drag).
    pending.shift()!.resolve(new Uint8Array(6 * 2 * 4).buffer);
    await Promise.resolve();
    await Promise.resolve();
    expect(blits).toEqual([
      { w: 4, h: 2, styleW: "4px", styleLeft: "0px" },
      { w: 6, h: 2, styleW: "6px", styleLeft: "-0.5px" },
    ]);
    expect(gl.viewport).toHaveBeenLastCalledWith(0, 0, 6, 2);

    // Follow-up 8x2 frame was immediately kicked off and blits cleanly when resolved.
    expect(pending).toHaveLength(1);
    expect(pending[0]!.width).toBe(8);
    pending.shift()!.resolve(new Uint8Array(8 * 2 * 4).buffer);
    await r.finish();
    expect(blits).toEqual([
      { w: 4, h: 2, styleW: "4px", styleLeft: "0px" },
      { w: 6, h: 2, styleW: "6px", styleLeft: "-0.5px" },
      { w: 8, h: 2, styleW: "8px", styleLeft: "-0.25px" },
    ]);
    expect(canvas.width).toBe(8);
    expect(canvas.style.width).toBe("8px");
    expect(canvas.style.left).toBe("-0.25px");
    r.free();
  });

  it("drains images queued while boot-time addFont IPC is in flight before uploading setScene", async () => {
    const { canvas } = makeFakeWebGl2Canvas(2, 2);
    const events: string[] = [];
    let resolveFont!: () => void;
    let sceneImagesOnServer: number[] = [];
    const uploadedImages = new Set<number>();

    const transport: DesktopGpuTransport = {
      info: vi.fn(async () => readyInfo),
      addFont: vi.fn(() => {
        events.push("font:start");
        return new Promise<void>((resolve) => {
          resolveFont = () => {
            events.push("font:done");
            resolve();
          };
        });
      }),
      addImage: vi.fn(async (pkt: Uint8Array) => {
        const id = new DataView(pkt.buffer, pkt.byteOffset, pkt.byteLength).getUint32(0, true);
        uploadedImages.add(id);
        events.push(`image:${id}`);
      }),
      removeImage: vi.fn(async () => {}),
      setScene: vi.fn(async (pkt: Uint8Array) => {
        const dv = new DataView(pkt.buffer, pkt.byteOffset, pkt.byteLength);
        let pos = 0;
        const dataLen = dv.getUint32(pos, true);
        pos += 4 + dataLen * 4;
        for (let i = 0; i < 3; i += 1) {
          const strLen = dv.getUint32(pos, true);
          pos += 4 + strLen;
        }
        const imgCount = dv.getUint32(pos, true);
        pos += 4;
        const ids: number[] = [];
        for (let i = 0; i < imgCount; i += 1) {
          ids.push(dv.getUint32(pos + i * 4, true));
        }
        sceneImagesOnServer = ids;
        const missing = ids.filter((id) => !uploadedImages.has(id));
        events.push(`scene:[${ids.join(",")}]${missing.length ? `:missing(${missing.join(",")})` : ""}`);
        return true;
      }),
      renderView: vi.fn(async () => {
        events.push("render");
        return new Uint8Array(2 * 2 * 4).buffer;
      }),
    };

    const r = await createNativeGpuRenderer(canvas, transport);
    // Boot queues font upload and kicks off the initial scene render (before images finish decoding).
    r.addFont(400, new Uint8Array([1, 2, 3]));
    r.setScene(new Float32Array(0), "", "", "", new Uint32Array(0));
    r.render(0, 0, 1);

    // While addFont is still awaiting Tauri IPC, decoded images arrive and refresh overwrites pendingScene.
    expect(events).toEqual(["font:start"]);
    r.addImage(1, 1, 1, new Uint8Array([255, 0, 0, 255]));
    r.addImage(2, 1, 1, new Uint8Array([0, 255, 0, 255]));
    r.setScene(new Float32Array(0), "", "", "", new Uint32Array([1, 2]));
    r.render(0, 0, 1);

    resolveFont();
    await r.finish();

    expect(sceneImagesOnServer).toEqual([1, 2]);
    expect(events).toEqual(["font:start", "font:done", "image:1", "image:2", "scene:[1,2]", "render"]);
    r.free();
  });

  it("flushes newly queued images and scene that arrive while setScene is in flight before renderView", async () => {
    const { canvas } = makeFakeWebGl2Canvas(2, 2);
    const events: string[] = [];
    let resolveFirstScene!: () => void;
    let sceneCalls = 0;

    const transport: DesktopGpuTransport = {
      info: vi.fn(async () => readyInfo),
      addFont: vi.fn(async () => {}),
      addImage: vi.fn(async (pkt: Uint8Array) => {
        const id = new DataView(pkt.buffer, pkt.byteOffset, pkt.byteLength).getUint32(0, true);
        events.push(`image:${id}`);
      }),
      removeImage: vi.fn(async () => {}),
      setScene: vi.fn(() => {
        sceneCalls += 1;
        const call = sceneCalls;
        events.push(`scene:${call}:start`);
        if (call === 1) {
          return new Promise<boolean>((resolve) => {
            resolveFirstScene = () => {
              events.push("scene:1:done");
              resolve(true);
            };
          });
        }
        events.push(`scene:${call}:done`);
        return Promise.resolve(true);
      }),
      renderView: vi.fn(async () => {
        events.push("render");
        return new Uint8Array(2 * 2 * 4).buffer;
      }),
    };

    const r = await createNativeGpuRenderer(canvas, transport);
    r.setScene(new Float32Array(0), "", "", "", new Uint32Array(0));
    r.render(0, 0, 1);
    expect(events).toEqual(["scene:1:start"]);

    // While scene 1 is awaiting IPC, an image finishes decoding and a newer scene replaces it.
    r.addImage(7, 1, 1, new Uint8Array([255, 255, 0, 255]));
    r.setScene(new Float32Array(0), "", "", "", new Uint32Array([7]));
    r.render(0, 0, 1);

    resolveFirstScene();
    await r.finish();

    expect(events).toEqual(["scene:1:start", "scene:1:done", "image:7", "scene:2:start", "scene:2:done", "render"]);
    r.free();
  });
});
