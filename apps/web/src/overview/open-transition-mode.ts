/**
 * How the overview → canvas passage is animated.
 * - `view`: View Transitions (the card becomes the canvas, the canvas grows out of the card).
 * - `simple`: no View Transitions; the brand pattern (plain CSS opacity) covers a slow load, then the route opens.
 * Picks `view` with hardware graphics and `simple` without them (software GL, no WebGL, or the desktop shell flagging
 * software rendering on Linux): WebKitGTK under software rendering crashes taking View Transition snapshots.
 */
export type OpenTransitionMode = "view" | "simple";

export function resolveOpenTransitionMode(hardwareGraphics: boolean, desktopSoftwareRendering = false): OpenTransitionMode {
  if (desktopSoftwareRendering) return "simple";
  return hardwareGraphics ? "view" : "simple";
}

type GraphicsProbe = {
  gpu: boolean;
  webgl: () => WebGLRenderingContext | null;
};

function browserProbe(): GraphicsProbe {
  const gpu = typeof navigator !== "undefined" && Boolean((navigator as { gpu?: unknown }).gpu);
  return {
    gpu,
    webgl: () => {
      if (typeof document === "undefined") return null;
      try {
        return document.createElement("canvas").getContext("webgl", { failIfMajorPerformanceCaveat: true });
      } catch {
        return null;
      }
    },
  };
}

const softwareRenderer = /llvmpipe|softpipe|lavapipe|swiftshader|software|basic render/i;

function rendererName(gl: WebGLRenderingContext): string {
  const debug = gl.getExtension("WEBGL_debug_renderer_info");
  const name: unknown = gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  return typeof name === "string" ? name : "";
}

/**
 * WebGPU, or a WebGL context that is neither flagged as a major performance caveat nor drawn by a known software
 * rasterizer (WebKitGTK hands out WebGL on llvmpipe without the caveat).
 */
export function hasHardwareGraphics(probe: GraphicsProbe = browserProbe()): boolean {
  if (probe.gpu) return true;
  const gl = probe.webgl();
  if (!gl) return false;
  const software = softwareRenderer.test(rendererName(gl));
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return !software;
}

type DesktopChromeGlobal = {
  __PAPRIKA_DESKTOP_CHROME__?: { softwareRendering?: boolean };
};

export function readOpenTransitionMode(probe: GraphicsProbe = browserProbe()): OpenTransitionMode {
  const desktopSoftware = Boolean((globalThis as DesktopChromeGlobal).__PAPRIKA_DESKTOP_CHROME__?.softwareRendering);
  return resolveOpenTransitionMode(!desktopSoftware && hasHardwareGraphics(probe), desktopSoftware);
}
