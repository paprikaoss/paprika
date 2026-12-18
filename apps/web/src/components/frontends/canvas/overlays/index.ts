import type { CanvasOverlay } from "../types";
import { AgentCursors } from "./agent-cursors";
import { BuildReplay } from "./build-replay";
import { ConnectorHandles, LinkDraft } from "./connector-handles";
import { ConnectorLabelEditor } from "./connector-label-editor";
import { CreateGhost } from "./create-ghost";
import { DeviceFramesOverlay } from "./device-frames";
import { DropMarker } from "./drop-marker";
import { FlowsOverlay } from "./flows-overlay";
import { FrameLabels } from "./frame-labels";
import { GradientHandles } from "./gradient-handles";
import { GridTracks } from "./grid-tracks";
import { SelectionHandlesOverlay } from "./handles";
import { HoverOutline } from "./hover-outline";
import { MarqueeBox } from "./marquee-box";
import { MeasureOverlay } from "./measure";
import { PathEditOverlay } from "./path-edit";
import { PeerCursors } from "./peer-cursors";
import { PixelEditOverlay } from "./pixel-edit";
import { PenDraftOverlay } from "./pen-draft";
import { PinDraft, Pins } from "./pins";
import { SelectionOutline } from "./selection-outline";
import { ShapeTextEditor } from "./shape-text-editor";
import { SmartGuidesOverlay } from "./smart-guides";
import { SpacingHandles } from "./spacing-handles";
import { TextEditor } from "./text-editor";
import { VerifyOverlay } from "./verify-overlay";

/**
 * Every overlay, bottom to top. The overlay layer is in world coordinates and carries the camera as CSS variables
 * (`--view-x`, `--view-y`, `--view-zoom`), so something that must keep its size on screen divides by `var(--view-zoom)`.
 * Each batch adds its own lines here and nothing else is shared, so a merge is the union of the lists.
 */
export const overlays: readonly CanvasOverlay[] = [
  { id: "device-frames", Component: DeviceFramesOverlay },
  { id: "frame-labels", Component: FrameLabels },
  { id: "flows", Component: FlowsOverlay },
  { id: "hover-outline", Component: HoverOutline },
  { id: "selection-outline", Component: SelectionOutline },
  { id: "grid-tracks", Component: GridTracks },
  // Alt held: the distances from the selection to the node under the pointer.
  { id: "measure", Component: MeasureOverlay },
  // What a gesture draws while it runs (never interactive).
  { id: "drop-marker", Component: DropMarker },
  { id: "smart-guides", Component: SmartGuidesOverlay },
  { id: "marquee-box", Component: MarqueeBox },
  { id: "create-ghost", Component: CreateGhost },
  { id: "pen-draft", Component: PenDraftOverlay },
  { id: "link-draft", Component: LinkDraft },
  // The handles of what is selected.
  { id: "selection-handles", Component: SelectionHandlesOverlay },
  { id: "path-edit", Component: PathEditOverlay },
  { id: "pixel-edit", Component: PixelEditOverlay },
  { id: "connector-handles", Component: ConnectorHandles },
  { id: "gradient-handles", Component: GradientHandles },
  { id: "spacing-handles", Component: SpacingHandles },
  // Pins and the pin being drawn.
  { id: "pins", Component: Pins },
  { id: "pin-draft", Component: PinDraft },
  // Visual verification diff overlays and score badges (PAP-A-153).
  { id: "verify-overlay", Component: VerifyOverlay },
  // The editors, over everything.
  { id: "text-editor", Component: TextEditor },
  { id: "shape-text-editor", Component: ShapeTextEditor },
  { id: "connector-label-editor", Component: ConnectorLabelEditor },
  // Other people and agents, and what they are building.
  { id: "build-replay", Component: BuildReplay },
  { id: "agent-cursors", Component: AgentCursors },
  { id: "peer-cursors", Component: PeerCursors },
];
