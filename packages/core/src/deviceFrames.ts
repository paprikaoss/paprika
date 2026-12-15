import type { DeviceFrameInset, DeviceFrameKind, DeviceFrameSpec } from "./schema.js";

export type DeviceCategory = "mobile" | "tablet" | "notebook" | "desktop";

export type DevicePresetId =
  | "ios-phone"
  | "android-phone"
  | "ios-tablet"
  | "android-tablet"
  | "notebook-13"
  | "notebook-15"
  | "desktop-mac"
  | "desktop-pc";

export type DevicePreset = {
  readonly id: DevicePresetId;
  readonly category: DeviceCategory;
  readonly width: number;
  readonly height: number;
  /** Default matching bezel kind when pairing the preset with a device frame. */
  readonly bezel: Exclude<DeviceFrameKind, "custom">;
};

/** Built-in screen size presets shared by the editor inspector, canvas, and MCP `create_nodes` (PAP-A-107). */
export const DEVICE_PRESETS: readonly DevicePreset[] = [
  { id: "ios-phone", category: "mobile", width: 390, height: 844, bezel: "ios-phone" },
  { id: "android-phone", category: "mobile", width: 412, height: 915, bezel: "android-phone" },
  { id: "ios-tablet", category: "tablet", width: 820, height: 1180, bezel: "ios-tablet" },
  { id: "android-tablet", category: "tablet", width: 800, height: 1280, bezel: "android-tablet" },
  { id: "notebook-13", category: "notebook", width: 1280, height: 800, bezel: "notebook" },
  { id: "notebook-15", category: "notebook", width: 1440, height: 900, bezel: "notebook" },
  { id: "desktop-mac", category: "desktop", width: 1440, height: 900, bezel: "desktop-mac" },
  { id: "desktop-pc", category: "desktop", width: 1920, height: 1080, bezel: "desktop-pc" },
] as const;

const PRESET_BY_ID = new Map<string, DevicePreset>(DEVICE_PRESETS.map((p) => [p.id, p]));

export const DEVICE_PRESET_IDS: readonly DevicePresetId[] = DEVICE_PRESETS.map((p) => p.id);

export function getDevicePreset(id: string | undefined | null): DevicePreset | undefined {
  return id ? PRESET_BY_ID.get(id) : undefined;
}

/** Finds a built-in preset matching the given frame dimensions (in portrait or landscape). */
export function matchDevicePreset(width: number, height: number): { preset: DevicePreset; landscape: boolean } | null {
  for (const preset of DEVICE_PRESETS) {
    if (Math.round(width) === preset.width && Math.round(height) === preset.height) {
      return { preset, landscape: false };
    }
    if (preset.width !== preset.height && Math.round(width) === preset.height && Math.round(height) === preset.width) {
      return { preset, landscape: true };
    }
  }
  return null;
}

export type DeviceBezelNotch = "none" | "pill" | "hole" | "camera-dot";

export type DeviceBezelGeometry = {
  readonly kind: DeviceFrameKind;
  /** Outer bezel thickness around the frame viewport, in world px. */
  readonly inset: DeviceFrameInset;
  /** Outer corner radius of the bezel body. */
  readonly outerRadius: number;
  /** Inner screen viewport corner radius. */
  readonly screenRadius: number;
  /** Decorative top camera/notch indicator (original Paprika geometry). */
  readonly notch: DeviceBezelNotch;
  /** Safe-area guide heights in world px (top status bar / bottom home gesture). */
  readonly safeTop: number;
  readonly safeBottom: number;
  /** Optional bottom hardware base (notebook deck or desktop stand). */
  readonly stand: "none" | "notebook" | "desktop";
  /** Optional resolved custom bezel asset source (for future user-supplied bezels). */
  readonly customAssetSrc?: string;
};

const DEFAULT_CUSTOM_INSET: DeviceFrameInset = { top: 20, right: 20, bottom: 20, left: 20 };

/** Generic original Paprika bezel metrics per device kind (reused by canvas overlay and PAP-A-221 Present mode). */
export const DEVICE_BEZEL_SPECS: Readonly<Record<Exclude<DeviceFrameKind, "custom">, DeviceBezelGeometry>> = {
  "ios-phone": {
    kind: "ios-phone",
    inset: { top: 18, right: 16, bottom: 18, left: 16 },
    outerRadius: 52,
    screenRadius: 38,
    notch: "pill",
    safeTop: 54,
    safeBottom: 34,
    stand: "none",
  },
  "android-phone": {
    kind: "android-phone",
    inset: { top: 16, right: 14, bottom: 16, left: 14 },
    outerRadius: 42,
    screenRadius: 30,
    notch: "hole",
    safeTop: 40,
    safeBottom: 24,
    stand: "none",
  },
  "ios-tablet": {
    kind: "ios-tablet",
    inset: { top: 24, right: 24, bottom: 24, left: 24 },
    outerRadius: 38,
    screenRadius: 20,
    notch: "camera-dot",
    safeTop: 28,
    safeBottom: 22,
    stand: "none",
  },
  "android-tablet": {
    kind: "android-tablet",
    inset: { top: 22, right: 22, bottom: 22, left: 22 },
    outerRadius: 30,
    screenRadius: 16,
    notch: "camera-dot",
    safeTop: 24,
    safeBottom: 20,
    stand: "none",
  },
  notebook: {
    kind: "notebook",
    inset: { top: 28, right: 22, bottom: 24, left: 22 },
    outerRadius: 24,
    screenRadius: 8,
    notch: "camera-dot",
    safeTop: 28,
    safeBottom: 0,
    stand: "notebook",
  },
  "desktop-mac": {
    kind: "desktop-mac",
    inset: { top: 24, right: 24, bottom: 64, left: 24 },
    outerRadius: 24,
    screenRadius: 6,
    notch: "camera-dot",
    safeTop: 28,
    safeBottom: 0,
    stand: "desktop",
  },
  "desktop-pc": {
    kind: "desktop-pc",
    inset: { top: 18, right: 18, bottom: 32, left: 18 },
    outerRadius: 14,
    screenRadius: 4,
    notch: "none",
    safeTop: 0,
    safeBottom: 40,
    stand: "desktop",
  },
};

/** Optional hook for resolving user-supplied custom bezel assets (future custom bezel upload/library integration). */
export type CustomBezelResolver = (spec: DeviceFrameSpec) => { assetSrc?: string; inset?: DeviceFrameInset; outerRadius?: number; screenRadius?: number } | null;

/** Resolves a frame's `deviceFrame` spec into renderable geometry, supporting built-in and future custom bezels. */
export function resolveDeviceBezel(spec: DeviceFrameSpec, customResolver?: CustomBezelResolver): DeviceBezelGeometry {
  if (spec.kind === "custom") {
    const resolved = customResolver?.(spec);
    const inset = spec.inset ?? resolved?.inset ?? DEFAULT_CUSTOM_INSET;
    return {
      kind: "custom",
      inset,
      outerRadius: resolved?.outerRadius ?? 24,
      screenRadius: resolved?.screenRadius ?? 8,
      notch: "none",
      safeTop: 0,
      safeBottom: 0,
      stand: "none",
      customAssetSrc: resolved?.assetSrc,
    };
  }
  const base = DEVICE_BEZEL_SPECS[spec.kind];
  if (!spec.inset) return base;
  return { ...base, inset: spec.inset };
}
