import type { BlendMode, SpriteSliceKind } from "@paprika/core";

export type PixelSwatch = {
  index: number | null;
  color: string | null;
  name?: string;
  value?: string;
};

export type PixelDitherPattern = "checker" | "bayer2" | "bayer4";

export type PixelTokenRamp = {
  prefix: string;
  count: number;
  colors: readonly string[];
};

export type PixelBarProps = {
  name: string;
  width: number;
  height: number;
  mode: "indexed" | "rgba";
  colors: number;
  brush: number;
  grid: boolean;
  onion: boolean;
  rig?: boolean;
  symmetryX?: boolean;
  symmetryY?: boolean;
  showDitherPattern?: boolean;
  ditherPattern?: PixelDitherPattern;
  hasSelection?: boolean;
  onBrushChange: (brush: number) => void;
  onGridChange: (on: boolean) => void;
  onOnionChange: (on: boolean) => void;
  onRigChange?: (on: boolean) => void;
  onSymmetryXChange?: (on: boolean) => void;
  onSymmetryYChange?: (on: boolean) => void;
  onDitherPatternChange?: (pattern: PixelDitherPattern) => void;
  onTransformShift?: (dx: number, dy: number, wrap: boolean) => void;
  onTransformOutline?: (connectivity: 4 | 8, inside: boolean) => void;
  onTransformRecolor?: () => void;
  onClearSelection?: () => void;
  onDone: () => void;
  className?: string;
};

export type PixelPaletteProps = {
  swatches: readonly PixelSwatch[];
  primary: number | null;
  secondary: number | null;
  tokenRamps?: readonly PixelTokenRamp[];
  onPrimaryChange: (index: number | null) => void;
  onSecondaryChange: (index: number | null) => void;
  onSwap: () => void;
  onColorCommit?: (index: number, color: string) => void;
  onAdd?: () => void;
  onApplyTokenRamp?: (prefix: string, replace: boolean) => void;
};

export type PixelCel = "cel" | "link" | null;

export type PixelTimelineGroup = {
  id: string;
  name: string;
  parentId: string | null;
  visible: boolean;
  collapsed?: boolean;
};

export type PixelTimelineLayer = {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  blendMode?: BlendMode;
  groupId?: string | null;
  isTilemap?: boolean;
  cels: readonly PixelCel[];
  links: readonly (number | null)[];
};

export type PixelSliceItem = {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  kind: SpriteSliceKind;
  pivot?: { x: number; y: number };
};

export type PixelTilesetSummary = {
  id: string;
  name: string;
  tileWidth: number;
  tileHeight: number;
  tileCount: number;
};

export type PixelMetaProps = {
  gridWidth: number;
  gridHeight: number;
  layerName: string;
  isTilemapLayer: boolean;
  slices: readonly PixelSliceItem[];
  tilesets: readonly PixelTilesetSummary[];
  onAddSlice: (kind: SpriteSliceKind) => void;
  onUpdateSlice: (id: string, patch: Partial<Omit<PixelSliceItem, "id">>) => void;
  onDeleteSlice: (id: string) => void;
  onExtractTileset: (tileWidth: number, tileHeight: number) => void;
};

export type PixelTimelineTag = {
  name: string;
  from: number;
  to: number;
  direction: "forward" | "reverse" | "pingpong" | "pingpong_reverse";
  repeat?: number;
};

export const PIXEL_TAG_DIRECTIONS = [
  "forward",
  "reverse",
  "pingpong",
  "pingpong_reverse",
] as const;

export const PIXEL_PREVIEW_SCALES = [1, 2, 4] as const;
export type PixelPreviewScale = (typeof PIXEL_PREVIEW_SCALES)[number];

export type PixelOnionOptions = {
  before: number;
  after: number;
  opacity: number;
  tint: boolean;
  loop: boolean;
};

export const PIXEL_PLAYBACK_SPEEDS = [0.25, 0.5, 1, 2] as const;

export type PixelTimelineProps = {
  /** `false` when the one-key shortcuts are off: the frame buttons no longer announce `,` and `.`. */
  frameShortcuts?: boolean;
  layers: readonly PixelTimelineLayer[];
  durations: readonly number[];
  tags: readonly PixelTimelineTag[];
  posedFrames?: readonly boolean[];
  frame: number;
  layerId: string;
  playing: boolean;
  loop: boolean;
  onion: boolean;
  onionSettings?: PixelOnionOptions;
  speed?: number;
  activeTag?: string | null;
  previewOpen?: boolean;
  onSelect: (layerId: string, frame: number) => void;
  onFrameChange: (frame: number) => void;
  onPlayingChange: (playing: boolean) => void;
  onLoopChange: (loop: boolean) => void;
  onOnionChange: (onion: boolean) => void;
  onOnionSettingsChange?: (patch: Partial<PixelOnionOptions>) => void;
  onSpeedChange?: (speed: number) => void;
  onActiveTagChange?: (tag: string | null) => void;
  onTagsChange?: (tags: readonly PixelTimelineTag[]) => void;
  onPreviewOpenChange?: (open: boolean) => void;
  onAddFrame?: () => void;
  onDuplicateFrame?: () => void;
  onDeleteFrame?: () => void;
  onDurationCommit: (frame: number, duration: number) => void;
  onVisibleChange: (layerId: string, visible: boolean) => void;
  onLockedChange: (layerId: string, locked: boolean) => void;
  onBlendModeChange?: (layerId: string, blendMode: BlendMode) => void;
  groups?: readonly PixelTimelineGroup[];
  onAddGroup?: () => void;
  onGroupVisibleChange?: (groupId: string, visible: boolean) => void;
  onLayerGroupChange?: (layerId: string, groupId: string | null) => void;
  className?: string;
};

export type PixelRigBone = {
  id: string;
  name: string;
  parentId: string | null;
  depth: number;
  x: number;
  y: number;
  rotation: number;
  length: number;
  boundCount: number;
  poseDx: number;
  poseDy: number;
  poseRotation: number;
  hasPose: boolean;
  parentChoices: readonly { id: string; name: string }[];
};

export type PixelRigLayer = {
  id: string;
  name: string;
  boneId: string | null;
};

export type PixelRigBonePatch = {
  name?: string;
  parentId?: string | null;
  x?: number;
  y?: number;
  rotation?: number;
  length?: number;
};

export type PixelRigPosePatch = {
  dx?: number;
  dy?: number;
  rotation?: number;
};

export type PixelRigProps = {
  bones: readonly PixelRigBone[];
  layers: readonly PixelRigLayer[];
  selectedBoneId: string | null;
  frame: number;
  hasFramePose: boolean;
  canAddBone: boolean;
  onSelectBone: (boneId: string | null) => void;
  onAddBone: (parentId: string | null) => void;
  onDeleteBone: (boneId: string) => void;
  onUpdateBone: (boneId: string, patch: PixelRigBonePatch) => void;
  onPoseBone: (boneId: string, patch: PixelRigPosePatch | null) => void;
  onResetFramePose: () => void;
  onBindLayer: (layerId: string, boneId: string | null) => void;
  onBakeFrame: () => void;
  onBakeAll: () => void;
};

export const PIXEL_MAX_DURATION = 65_535;

export type PixelUnlinkDialogProps = {
  frame: number;
  link: number;
  onConfirm: () => void;
  onCancel: () => void;
};

export const PIXEL_MAX_BRUSH = 16;
