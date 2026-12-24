import { z } from "zod";
import {
  BlendMode,
  ColorValue,
  Document,
  FilterEffects,
  Gradient,
  IMMUTABLE_KEYS,
  Outline,
  PaintLayers,
  ShadowValue,
  Stroke,
  type FrameNode,
  Node,
  NodeType,
  AssetName,
  GRADIENT_COLOR_MSG,
  AssetSrc,
  FontAsset,
  FontAssetName,
  type FontAsset as FontAssetT,
  ModeName,
  CollectionName,
  DesignSystem,
  LibraryTokenSource,
  type LibraryTokenSource as LibraryTokenSourceT,
  TokenName,
  TokenTypeName,
  TokenValue,
  type Document as DocumentT,
  type GroupNode,
  type Node as NodeT,
  type ShadowSpec,
  isContainer,
  isRootFrame,
  isScene,
  knownKeys,
  listShadows,
  treeChildren,
  SPRITE_MAX_FRAMES,
  SPRITE_MAX_GRID,
  SPRITE_MAX_LAYER_DATA,
  VectorNetworkSchema,
} from "./schema.js";
import { compileVectorNetwork, translateVectorNetwork } from "./vectorNetwork.js";
import { spriteError, spriteHasPixels } from "./sprite.js";
import { applyPaint, applySpriteFrames } from "./spriteOps.js";
import { DEVICE_PRESET_IDS, getDevicePreset } from "./deviceFrames.js";
import { newId } from "./id.js";
import { defaultUntitledName } from "./names.js";
import { normalizePath as shiftPathToOrigin, parsePath, pathBounds, serializePath } from "./path.js";
import { addPageOps, alignOps, distributeOps, groupOps, localBox, revealOps, ungroupOps, wrapOps } from "./structure.js";
import { combinePathsOps } from "./boolean.js";
import { convertToPathOps } from "./convert.js";
import { adoptPlan, frameFromShape, isFlatShape, shapeFromFrame, shapeInverse, type FlatShape } from "./shapeFrame.js";
import { round4 } from "./num.js";
import { PlaceSpecSchema, resolvePlace } from "./placement.js";
import { ConnectorError, connectorsAttachedTo, routeConnectors, shapeDefaults } from "./diagram.js";
import { parseColor } from "./lint.js";
import { parseShadowToken } from "./shadowToken.js";
import { hasExplicitFills, lengthTokenError, modeOf, nodeGradient, resolveLength, resolveValue, shadowsOf } from "./style.js";
import { isCalcExpr, isColorMixExpr, isComputedTokenExpr } from "./tokenExpr.js";
import { applyConstraints } from "./constraints.js";
import {
  COPY_OVERRIDES,
  InstanceError,
  copyOverrideTarget,
  copyOwner,
  detachOps,
  instanceOwner,
  isInstance,
  isRootDerived,
  overrideFields,
  setOverride,
  syncInstances,
  type ComponentNode,
} from "./component.js";
import {
  MAX_COLLECTED_ERRORS,
  MAX_CREATED_NODES,
  MAX_EXPANDED_OPS,
  MAX_OPS,
  REF_NAME_RE,
  REF_PREFIX,
  blameOpIndex,
  formatUnknownFieldError,
  isRefString,
  resolveRefPath,
  resolveRefValue,
  type OpErrorDetail,
} from "./opHints.js";
export { round4 } from "./num.js";

export const CANONICAL_OPS = [
  "create",
  "update",
  "delete",
  "move",
  "restore",
  "set_tokens",
  "update_document",
  "group",
  "arrange",
  "detach",
  "convert",
  "add_page",
  "reveal",
  "combine_paths",
  "paint",
  "sprite_frames",
] as const;

export const RefName = z
  .string()
  .regex(REF_NAME_RE, "ref must be [A-Za-z0-9_-]{1,64}")
  .refine((v) => v !== "__proto__", "ref cannot be __proto__");

export type NodeInput = { type: z.infer<typeof NodeType>; id?: string; ref?: string; children?: NodeInput[] } & Record<
  string,
  unknown
>;

export const NodeInputSchema: z.ZodType<NodeInput> = z.lazy(() =>
  z
    .object({
      type: NodeType,
      id: z.string().optional(),
      ref: RefName.optional(),
      children: z.array(NodeInputSchema).optional(),
    })
    .catchall(z.unknown()),
) as z.ZodType<NodeInput>;

export const CreateOp = z.object({
  op: z.literal("create"),
  node: NodeInputSchema,
  parentId: z.string().nullable().default(null),
  index: z.number().int().min(0).optional(),
  place: PlaceSpecSchema.optional(),
  ref: RefName.optional(),
});

export const UpdateOp = z.object({
  op: z.literal("update"),
  id: z.string().optional(),
  ids: z.array(z.string().min(1)).min(1).max(500).optional(),
  props: z.record(z.string(), z.unknown()),
});

export const DeleteOp = z.object({
  op: z.literal("delete"),
  id: z.string().optional(),
  ids: z.array(z.string().min(1)).min(1).max(500).optional(),
  ignoreMissing: z.boolean().optional(),
});

const Z_STEPS = ["front", "back", "forward", "backward"] as const;
type ZStep = (typeof Z_STEPS)[number];
const ZIndexSchema = z.union([z.number().int().min(0), z.enum(Z_STEPS)]);
const Z_INDEX_HINT = `props.index must be a number (0 is the back) or "front", "back", "forward" or "backward"`;

const isValidZIndex = (v: unknown): v is number | ZStep =>
  typeof v === "number" ? Number.isInteger(v) && v >= 0 : typeof v === "string" && (Z_STEPS as readonly string[]).includes(v);

function zStepToIndex(v: number | ZStep | undefined, fromIndex: number): number | undefined {
  if (v === undefined || v === "front") return undefined;
  if (typeof v === "number") return v;
  if (v === "back") return 0;
  if (v === "forward") return fromIndex + 1;
  return Math.max(0, fromIndex - 1);
}

export const MoveOp = z.object({
  op: z.literal("move"),
  id: z.string(),
  parentId: z.string().nullable(),
  index: z.optional(ZIndexSchema),
});

export const SetTokensOp = z.object({
  op: z.literal("set_tokens"),
  tokens: z.record(TokenName, TokenValue.nullable()),
  mode: ModeName.optional(),
  type: TokenTypeName.nullable().optional(),
  collection: CollectionName.nullable().optional(),
  library: LibraryTokenSource.nullable().optional(),
});

export const UpdateDocumentOp = z.object({
  op: z.literal("update_document"),
  name: z.string().min(1).max(200).optional(),
  assets: z.record(AssetName, AssetSrc.nullable()).optional(),
  fonts: z.record(FontAssetName, FontAsset.nullable()).optional(),
  designSystem: DesignSystem.nullable().optional(),
});

export const RenameDocumentOp = z.object({ op: z.literal("rename_document"), name: z.string().min(1).max(200) });

export const GroupOp = z.object({
  op: z.literal("group"),
  action: z.enum(["group", "wrap", "ungroup"]).optional(),
  ids: z.array(z.string()).min(1).max(500),
  id: z.string().optional(),
  name: z.string().max(200).optional(),
  ref: RefName.optional(),
});

export const UngroupOp = z.object({ op: z.literal("ungroup"), ids: z.array(z.string()).min(1).max(500) });

export const AddPageOp = z.object({
  op: z.literal("add_page"),
  id: z.string().optional(),
  name: z.string().max(200).optional(),
  firstId: z.string().optional(),
  firstName: z.string().max(200).optional(),
  ref: RefName.optional(),
});

const TokenField = z.string().regex(/^[a-zA-Z][a-zA-Z.]{0,39}$/, "field must be a token field name");

export const DetachOp = z.object({
  op: z.literal("detach"),
  target: z.enum(["instances", "tokens"]).optional(),
  ids: z.array(z.string()).min(1).max(500),
  fields: z.array(TokenField).max(20).optional(),
});

export const DetachTokensOp = z.object({
  op: z.literal("detach_tokens"),
  ids: z.array(z.string()).min(1).max(500),
  fields: z.array(TokenField).max(20).optional(),
});

export const ArrangeOp = z.object({
  op: z.literal("arrange"),
  action: z.enum(["align", "distribute"]),
  ids: z.array(z.string()).min(2).max(500),
  edge: z.enum(["left", "center", "right", "top", "middle", "bottom"]).optional(),
  axis: z.enum(["horizontal", "vertical"]).optional(),
});

export const AlignOp = z.object({
  op: z.literal("align"),
  ids: z.array(z.string()).min(2).max(500),
  edge: z.enum(["left", "center", "right", "top", "middle", "bottom"]),
});

export const DistributeOp = z.object({
  op: z.literal("distribute"),
  ids: z.array(z.string()).min(3).max(500),
  axis: z.enum(["horizontal", "vertical"]),
});

export const WrapOp = z.object({
  op: z.literal("wrap"),
  ids: z.array(z.string()).min(1).max(500),
  id: z.string().optional(),
  name: z.string().max(200).optional(),
  ref: RefName.optional(),
});

export const RevealOp = z.object({
  op: z.literal("reveal"),
  kind: z.enum(["hidden", "locked", "all"]),
  pageId: z.string().optional(),
});

const BooleanOperation = z.enum(["union", "subtract", "intersect", "exclude"]);

const CombineStepSchema = z.object({
  op: BooleanOperation,
  ids: z.array(z.string()).min(2).max(500),
  as: z.string().min(1).max(100).optional(),
});

const CombineStyleSchema = z.union([
  z.enum(["first", "last", "bottom", "top"]),
  z.object({
    from: z.string().optional(),
    fill: ColorValue.optional(),
    gradient: Gradient.optional(),
    fills: PaintLayers.optional(),
    blendMode: BlendMode.optional(),
    stroke: Stroke.optional(),
    opacity: z.number().min(0).max(1).optional(),
    shadow: ShadowValue.optional(),
    outline: Outline.optional(),
    filter: FilterEffects.optional(),
    backdropFilter: FilterEffects.optional(),
  }),
]);

export const CombinePathsOp = z.object({
  op: z.literal("combine_paths"),
  ids: z.array(z.string()).min(2).max(500).optional(),
  operation: BooleanOperation.optional(),
  operations: z.array(CombineStepSchema).min(1).max(50).optional(),
  style: CombineStyleSchema.optional(),
  id: z.string().optional(),
  name: z.string().max(200).optional(),
  ref: RefName.optional(),
});

export const ConvertOp = z.object({
  op: z.literal("convert"),
  to: z.enum(["path", "frame", "shape"]),
  id: z.string().optional(),
  ids: z.array(z.string()).min(1).max(500).optional(),
  adopt: z.array(z.string()).max(500).optional(),
  shape: z.enum(["rect", "ellipse", "path"]).optional(),
  radius: z.union([z.number(), z.string()]).optional(),
  props: z.record(z.string(), z.unknown()).optional(),
});

export const ConvertToPathOp = z.object({
  op: z.literal("convert_to_path"),
  ids: z.array(z.string()).min(1).max(500),
});

export const ConvertToFrameOp = z.object({
  op: z.literal("convert_to_frame"),
  id: z.string(),
  adopt: z.array(z.string()).max(500).optional(),
});

export const ConvertToShapeOp = z.object({
  op: z.literal("convert_to_shape"),
  id: z.string(),
  shape: z.enum(["rect", "ellipse", "path"]),
  radius: z.union([z.number(), z.string()]).optional(),
  props: z.record(z.string(), z.unknown()).optional(),
});

const pxInt = (min: number, max: number) => z.number().int().min(min).max(max);
const PaintBox = { x: pxInt(0, SPRITE_MAX_GRID - 1), y: pxInt(0, SPRITE_MAX_GRID - 1), w: pxInt(1, SPRITE_MAX_GRID), h: pxInt(1, SPRITE_MAX_GRID) };

export const PaintOp = z.object({
  op: z.literal("paint"),
  id: z.string(),
  frame: pxInt(0, SPRITE_MAX_FRAMES - 1),
  runs: z
    .array(z.object({ x: pxInt(0, SPRITE_MAX_GRID - 1), y: pxInt(0, SPRITE_MAX_GRID - 1), values: z.array(pxInt(0, 255)).min(1).max(4 * SPRITE_MAX_GRID) }))
    .max(65_536)
    .optional(),
  rect: z.object({ ...PaintBox, data: z.string().max(SPRITE_MAX_LAYER_DATA) }).optional(),
  unlink: z.boolean().optional(),
  cel: z.union([z.object(PaintBox), z.object({ link: pxInt(0, SPRITE_MAX_FRAMES - 1) })]).nullable().optional(),
});

export const SpriteFramesOp = z.object({
  op: z.literal("sprite_frames"),
  id: z.string(),
  action: z.enum(["insert", "delete", "move", "duplicate"]),
  at: pxInt(0, SPRITE_MAX_FRAMES),
  count: pxInt(1, SPRITE_MAX_FRAMES).optional(),
  to: pxInt(0, SPRITE_MAX_FRAMES - 1).optional(),
  durations: z.array(pxInt(1, 65_535)).max(SPRITE_MAX_FRAMES).optional(),
});

export const SetAssetsOp = z.object({
  op: z.literal("set_assets"),
  assets: z.record(AssetName, AssetSrc.nullable()),
});

export const SetFontsOp = z.object({
  op: z.literal("set_fonts"),
  fonts: z.record(FontAssetName, FontAsset.nullable()),
});

export const SetDesignSystemOp = z.object({
  op: z.literal("set_design_system"),
  designSystem: DesignSystem.nullable(),
});

export const RestoreOp = z.object({
  op: z.literal("restore"),
  nodes: z.array(Node),
  rootId: z.string(),
  parentId: z.string().nullable(),
  index: z.number().int().min(0),
});

export const Op = z.discriminatedUnion("op", [
  CreateOp,
  UpdateOp,
  DeleteOp,
  MoveOp,
  RestoreOp,
  SetTokensOp,
  UpdateDocumentOp,
  GroupOp,
  ArrangeOp,
  DetachOp,
  ConvertOp,
  AddPageOp,
  RevealOp,
  CombinePathsOp,
  PaintOp,
  SpriteFramesOp,
  // Legacy op aliases (preserved for persisted SQLite history & backwards compat)
  RenameDocumentOp,
  UngroupOp,
  DetachTokensOp,
  AlignOp,
  DistributeOp,
  WrapOp,
  ConvertToPathOp,
  ConvertToFrameOp,
  ConvertToShapeOp,
  SetAssetsOp,
  SetFontsOp,
  SetDesignSystemOp,
]);

export type Op = z.input<typeof Op>;
type ParsedOp = z.output<typeof Op>;

export interface OpErrorInit {
  op?: string;
  nodeId?: string;
  field?: string;
  code?: string;
  suggestion?: string;
  errors?: OpErrorDetail[];
}

export class OpError extends Error {
  readonly op?: string;
  readonly nodeId?: string;
  readonly field?: string;
  readonly code: string;
  readonly rawMessage: string;
  readonly suggestion?: string;
  readonly errors?: OpErrorDetail[];

  constructor(
    message: string,
    readonly opIndex: number,
    init?: OpErrorInit,
  ) {
    super(`op[${opIndex}]: ${message}`);
    this.name = "OpError";
    this.rawMessage = message;
    this.op = init?.op;
    this.nodeId = init?.nodeId;
    this.field = init?.field;
    this.code = init?.code ?? "op_error";
    this.suggestion = init?.suggestion;
    this.errors = init?.errors;
  }

  details(): OpErrorDetail[] {
    if (this.errors && this.errors.length > 0) return this.errors;
    return [
      {
        opIndex: this.opIndex,
        ...(this.op !== undefined ? { op: this.op } : {}),
        ...(this.nodeId !== undefined ? { nodeId: this.nodeId } : {}),
        ...(this.field !== undefined ? { field: this.field } : {}),
        code: this.code,
        message: this.rawMessage,
        ...(this.suggestion !== undefined ? { suggestion: this.suggestion } : {}),
      },
    ];
  }
}

export interface ApplyOpsOptions {
  dryRun?: boolean;
  mode?: "atomic" | "best_effort";
  enforceLimits?: boolean;
  maxOps?: number;
  maxExpandedOps?: number;
  maxCreatedNodes?: number;
}

export interface ApplyResult {
  doc: DocumentT;
  inverse: Op[];
  created: string[];
  refs?: Record<string, string>;
  resolvedOps?: Op[];
  failed?: OpErrorDetail[];
  succeeded?: number;
}

function formatZod(err: z.ZodError): string {
  return err.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
}

function container(doc: DocumentT, parentId: string | null, i: number): string[] {
  if (parentId === null) return doc.rootIds;
  const parent = nodeAt(doc, parentId);
  if (!parent) throw new OpError(`parent "${parentId}" does not exist`, i);
  if (parent.type === "sprite") return parent.children;
  if (!isContainer(parent)) throw new OpError(`parent "${parentId}" is ${parent.type}; only frame, group and page have children`, i);
  return parent.children;
}

function insertAt(list: string[], id: string, index: number | undefined): number {
  const at = index === undefined ? list.length : Math.min(index, list.length);
  list.splice(at, 0, id);
  return at;
}

function subtree(doc: DocumentT, id: string): NodeT[] {
  const out: NodeT[] = [];
  const walk = (nid: string) => {
    const n = doc.nodes[nid];
    if (!n) return;
    out.push(n);
    treeChildren(n).forEach(walk);
  };
  walk(id);
  return out;
}

const PAGE_AT_ROOT = "a page can only be at the canvas level (parentId null)";

const LAYER_IN_SPRITE = "a sprite_layer can only be a child of a sprite";

function checkPlacement(doc: DocumentT, type: string, parentId: string | null, i: number) {
  if (type === "page" && parentId !== null) throw new OpError(PAGE_AT_ROOT, i);
  const parent = nodeAt(doc, parentId);
  if (type === "sprite_layer" && parent?.type !== "sprite") throw new OpError(LAYER_IN_SPRITE, i);
  if (parent?.type === "sprite" && type !== "sprite_layer") throw new OpError(`a sprite only takes sprite_layer children (got ${type})`, i);
}

function isDescendant(doc: DocumentT, maybeChild: string, ancestor: string): boolean {
  let cur = doc.nodes[maybeChild]?.parentId ?? null;
  while (cur) {
    if (cur === ancestor) return true;
    cur = doc.nodes[cur]?.parentId ?? null;
  }
  return false;
}

const SOURCE_ID = "sourceId is generated by instances; it cannot be written";
const inInstance = (inst: string) =>
  `"${inst}" is an instance: its content comes from the component; edit the component, use overrides or detach it`;
const copyRule = (id: string, inst: string) =>
  `"${id}" is a copy inside the instance "${inst}": only ${COPY_OVERRIDES.join(", ")} can change (they become overrides); edit the component or detach it`;

function updatePlain(doc: DocumentT, node: NodeT, props: Record<string, unknown>, i: number): Op {
  const allowed = knownKeys(node.type);
  const next: Record<string, unknown> = { ...node };
  const prev: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(props)) {
    if (IMMUTABLE_KEYS.has(k)) throw new OpError(`field "${k}" cannot be changed by update (use move/create)`, i, { op: "update", nodeId: node.id, field: k, code: "immutable_field" });
    if (!allowed.has(k)) {
      const hint = formatUnknownFieldError(node.type, [k], false);
      throw new OpError(hint.message, i, { op: "update", nodeId: node.id, field: k, code: "unknown_field", suggestion: hint.suggestion });
    }
    if (node.type === "group" && (k === "width" || k === "height")) throw new OpError(GROUP_SIZE, i, { op: "update", nodeId: node.id, field: k, code: "derived_field" });
    if (node.type === "connector" && CONNECTOR_DERIVED.has(k)) throw new OpError(CONNECTOR_GEOMETRY, i, { op: "update", nodeId: node.id, field: k, code: "derived_field" });
    prev[k] = k in node ? (node as Record<string, unknown>)[k] : null;
    if (v === null) delete next[k];
    else next[k] = v;
  }
  const parsed = Node.safeParse(next);
  if (!parsed.success) throw new OpError(`invalid update on "${node.id}": ${formatZod(parsed.error)}`, i);
  doc.nodes[node.id] = parsed.data;
  return { op: "update", id: node.id, props: prev };
}

function renormalizeUpdate(node: NodeT, props: Record<string, unknown>, i: number): Record<string, unknown> {
  if (node.type !== "path") return props;
  if (props.network && typeof props.network === "object" && props.d === undefined) {
    const netParsed = VectorNetworkSchema.safeParse(props.network);
    if (netParsed.success) {
      props = { ...props, d: compileVectorNetwork(netParsed.data) };
    }
  }
  let on = !("width" in props || "height" in props || "viewBox" in props);
  if ("normalize" in props) {
    const flag = props.normalize;
    if (flag !== true && flag !== false) throw new OpError(`normalize must be true or false`, i);
    props = { ...props };
    delete props.normalize;
    on = flag;
  }
  if (!on || typeof props.d !== "string") return props;
  if ((node as Record<string, unknown>).viewBox !== undefined && props.viewBox !== null) return props;
  try {
    const n = shiftPathToOrigin(parsePath(props.d));
    const out: Record<string, unknown> = {
      ...props,
      d: serializePath(n.segs),
      width: Math.max(1, Math.ceil(n.bounds.x + n.bounds.width)),
      height: Math.max(1, Math.ceil(n.bounds.y + n.bounds.height)),
    };
    if (n.origin.x || n.origin.y) {
      out.x = round4((typeof props.x === "number" ? props.x : node.x) + n.origin.x);
      out.y = round4((typeof props.y === "number" ? props.y : node.y) + n.origin.y);
      if (out.network && typeof out.network === "object") {
        const netParsed = VectorNetworkSchema.safeParse(out.network);
        if (netParsed.success) {
          out.network = translateVectorNetwork(netParsed.data, -n.origin.x, -n.origin.y);
        }
      }
    }
    return out;
  } catch {
    return props;
  }
}

function updateOverride(doc: DocumentT, inst: ComponentNode, node: NodeT, srcId: string, props: Record<string, unknown>, i: number): Op {
  const leaf = srcId.includes("/") ? srcId.slice(srcId.lastIndexOf("/") + 1) : srcId;
  const src = doc.nodes[leaf];
  const prev: Record<string, unknown> = {};
  const allowed = knownKeys(node.type);
  const unknown = Object.keys(props).filter((k) => !allowed.has(k));
  if (unknown.length) {
    const hint = formatUnknownFieldError(node.type, unknown, false);
    throw new OpError(hint.message, i, { op: "update", nodeId: node.id, field: unknown[0], code: "unknown_field", suggestion: hint.suggestion });
  }
  for (const [k, v] of Object.entries(props)) setOverride(inst, srcId, k, v, src);
  const next: Record<string, unknown> = { ...doc.nodes[node.id] };
  for (const [k, v] of Object.entries(props)) {
    prev[k] = k in node ? (node as Record<string, unknown>)[k] : null;
    if (v === null) {
      const sv = src ? (src as Record<string, unknown>)[k] : undefined;
      if (sv === undefined) delete next[k];
      else next[k] = sv;
    } else next[k] = v;
  }
  const parsed = Node.safeParse(next);
  if (!parsed.success) throw new OpError(`invalid update on "${node.id}": ${formatZod(parsed.error)}`, i);
  doc.nodes[node.id] = parsed.data;
  return { op: "update", id: node.id, props: prev };
}

const CONTAINER_TYPES = new Set(["frame", "group", "page", "sprite"]);
const GROUP_SIZE = "a group's width/height follow its children; move or resize the children";
const CONNECTOR_DERIVED = new Set(["x", "y", "width", "height", "d"]);
const CONNECTOR_GEOMETRY = "a connector's x, y, width, height and d follow its ends; change from/to (nodeId, side, or x/y of a free end)";

interface ApplyCtx {
  created: string[];
  refs: Record<string, string>;
  maxCreatedNodes: number;
  anyRef: boolean;
}

function declareRef(ctx: ApplyCtx, refName: string, actualId: string, i: number, opName: string): void {
  if (refName === "__proto__" || !REF_NAME_RE.test(refName)) {
    throw new OpError(`invalid ref "${refName}": ref name must be [A-Za-z0-9_-]{1,64}`, i, { op: opName, field: "ref", code: "invalid_ref" });
  }
  if (Object.hasOwn(ctx.refs, refName)) {
    throw new OpError(`ref "${refName}" is already declared in this batch`, i, { op: opName, field: "ref", code: "duplicate_ref" });
  }
  ctx.refs[refName] = actualId;
  ctx.anyRef = true;
}

function resolveRef(ctx: ApplyCtx, v: string, i: number, opName: string, field: string): string {
  if (!isRefString(v)) return v;
  ctx.anyRef = true;
  return resolveRefValue(v, ctx.refs, (code, message, suggestion) => {
    throw new OpError(message, i, { op: opName, field, code, suggestion });
  });
}

function resolveRefList(ctx: ApplyCtx, list: readonly string[], i: number, opName: string, field: string): string[] {
  return list.map((item) => resolveRef(ctx, item, i, opName, field));
}

function resolveNodeRefs(ctx: ApplyCtx, props: Record<string, unknown>, i: number, opName: string): void {
  const err = (field: string) => (code: string, message: string, suggestion?: string): never => {
    throw new OpError(message, i, { op: opName, field, code, suggestion });
  };
  for (const endKey of ["from", "to"] as const) {
    const end = props[endKey];
    if (end && typeof end === "object" && !Array.isArray(end)) {
      const rec = end as Record<string, unknown>;
      if (isRefString(rec.nodeId)) {
        ctx.anyRef = true;
        props[endKey] = { ...rec, nodeId: resolveRefValue(rec.nodeId, ctx.refs, err(`${endKey}.nodeId`)) };
      }
    }
    const dotKey = `${endKey}.nodeId`;
    if (isRefString(props[dotKey])) {
      ctx.anyRef = true;
      props[dotKey] = resolveRefValue(props[dotKey] as string, ctx.refs, err(dotKey));
    }
  }
  if (isRefString(props.instanceOf)) {
    ctx.anyRef = true;
    props.instanceOf = resolveRefValue(props.instanceOf, ctx.refs, err("instanceOf"));
  }
  if (props.slots && typeof props.slots === "object" && !Array.isArray(props.slots)) {
    const nextSlots: Record<string, unknown> = {};
    let changed = false;
    for (const [slotName, val] of Object.entries(props.slots as Record<string, unknown>)) {
      if (Array.isArray(val) && val.some(isRefString)) {
        ctx.anyRef = true;
        changed = true;
        nextSlots[slotName] = val.map((v) => (isRefString(v) ? resolveRefValue(v, ctx.refs, err(`slots.${slotName}`)) : v));
      } else {
        nextSlots[slotName] = val;
      }
    }
    if (changed) props.slots = nextSlots;
  }
  for (const k of Object.keys(props)) {
    if (k.startsWith("slots.") && Array.isArray(props[k]) && (props[k] as unknown[]).some(isRefString)) {
      ctx.anyRef = true;
      props[k] = (props[k] as unknown[]).map((v) => (isRefString(v) ? resolveRefValue(v, ctx.refs, err(k)) : v));
    }
  }
  if (props.overrides && typeof props.overrides === "object" && !Array.isArray(props.overrides)) {
    const ov = props.overrides as Record<string, unknown>;
    if (Object.keys(ov).some((k) => k.includes(REF_PREFIX))) {
      ctx.anyRef = true;
      const nextOv: Record<string, unknown> = {};
      for (const [ok, oval] of Object.entries(ov)) {
        nextOv[resolveRefPath(ok, ctx.refs, err(`overrides.${ok}`))] = oval;
      }
      props.overrides = nextOv;
    }
  }
  for (const k of Object.keys(props)) {
    if (k.startsWith("overrides.") && k.includes(REF_PREFIX)) {
      ctx.anyRef = true;
      const sub = k.slice("overrides.".length);
      const resolvedKey = `overrides.${resolveRefPath(sub, ctx.refs, err(k))}`;
      const val = props[k];
      delete props[k];
      props[resolvedKey] = val;
    }
  }
  if (Array.isArray(props.interactions)) {
    let changed = false;
    const next = (props.interactions as unknown[]).map((it) => {
      if (it && typeof it === "object" && !Array.isArray(it)) {
        const rec = it as Record<string, unknown>;
        if (isRefString(rec.targetId)) {
          ctx.anyRef = true;
          changed = true;
          return { ...rec, targetId: resolveRefValue(rec.targetId, ctx.refs, err("interactions.targetId")) };
        }
      }
      return it;
    });
    if (changed) props.interactions = next;
  }
  if (props.animation && typeof props.animation === "object" && !Array.isArray(props.animation)) {
    const anim = props.animation as Record<string, unknown>;
    if (Array.isArray(anim.tracks)) {
      let changed = false;
      const nextTracks = (anim.tracks as unknown[]).map((tr) => {
        if (tr && typeof tr === "object" && !Array.isArray(tr)) {
          const rec = tr as Record<string, unknown>;
          if (isRefString(rec.nodeId)) {
            ctx.anyRef = true;
            changed = true;
            return { ...rec, nodeId: resolveRefValue(rec.nodeId, ctx.refs, err("animation.tracks.nodeId")) };
          }
        }
        return tr;
      });
      if (changed) props.animation = { ...anim, tracks: nextTracks };
    }
  }
}

function createNode(
  doc: DocumentT,
  input: NodeInput,
  parentId: string | null,
  index: number | undefined,
  i: number,
  ctx: ApplyCtx,
  topRef?: string,
): { id: string; resolved: NodeInput } {
  if (ctx.maxCreatedNodes > 0 && ctx.created.length >= ctx.maxCreatedNodes) {
    throw new OpError(`batch would create more than ${ctx.maxCreatedNodes} nodes`, i, { op: "create", code: "limit_exceeded" });
  }
  const { children, ref: nodeRef, ...restIn } = input;
  if (topRef !== undefined && nodeRef !== undefined && topRef !== nodeRef) {
    throw new OpError(`conflicting refs "${topRef}" and "${nodeRef}" on the same create op`, i, { op: "create", field: "ref", code: "conflicting_ref" });
  }
  const effectiveRef = topRef ?? nodeRef;
  const rest: Record<string, unknown> = { ...restIn };
  resolveNodeRefs(ctx, rest, i, "create");
  let doNormalize = input.type === "path" && rest.width === undefined && rest.height === undefined && rest.viewBox === undefined;
  if ("normalize" in rest) {
    if (input.type !== "path") {
    } else if (rest.normalize !== true && rest.normalize !== false) {
      throw new OpError(`normalize must be true or false`, i);
    } else {
      doNormalize = rest.normalize === true;
      delete rest.normalize;
    }
  }
  if ("preset" in rest && input.type === "frame") {
    if (typeof rest.preset !== "string") {
      throw new OpError(`preset must be one of: ${DEVICE_PRESET_IDS.join(", ")}`, i);
    }
    const preset = getDevicePreset(rest.preset);
    if (!preset) {
      throw new OpError(`unknown frame preset "${rest.preset}" (valid: ${DEVICE_PRESET_IDS.join(", ")})`, i);
    }
    if (rest.width === undefined) rest.width = preset.width;
    if (rest.height === undefined) rest.height = preset.height;
    delete rest.preset;
  }
  const id = input.id ?? newId();
  if (id === "__proto__") throw new OpError(`id "__proto__" is reserved`, i, { op: "create", field: "id", code: "reserved_id" });
  if (nodeAt(doc, id)) throw new OpError(`id "${id}" already exists`, i, { op: "create", nodeId: id, field: "id", code: "duplicate_id" });
  if (children && !CONTAINER_TYPES.has(input.type) && !isFlatShape(input.type))
    throw new OpError(`only frame, group, page and sprite take children, and a rect, ellipse or path with children becomes a frame with that contour (got ${input.type})`, i);
  const allowed = knownKeys(input.type);
  const unknown = Object.keys(rest).filter((k) => !allowed.has(k));
  if (unknown.length) {
    const hint = formatUnknownFieldError(input.type, unknown, true);
    throw new OpError(hint.message, i, { op: "create", nodeId: id, field: unknown[0], code: "unknown_field", suggestion: hint.suggestion });
  }
  if ("parentId" in rest) throw new OpError(`use the operation's parentId, not the node's`, i);
  if (input.type === "group" && ("width" in rest || "height" in rest)) throw new OpError(GROUP_SIZE, i);
  if (input.type === "connector" && Object.keys(rest).some((k) => CONNECTOR_DERIVED.has(k))) throw new OpError(CONNECTOR_GEOMETRY, i);
  if ("sourceId" in rest) throw new OpError(SOURCE_ID, i);
  const owner = instanceOwner(doc, parentId);
  if (owner) throw new OpError(inInstance(owner.id), i);
  if (typeof rest.instanceOf === "string" && children?.length)
    throw new OpError(`an instance's children come from the component; create the instance without children`, i);
  const list = container(doc, parentId, i);
  checkPlacement(doc, input.type, parentId, i);
  const props: Record<string, unknown> = { ...rest };
  if (input.type === "path" && props.network && typeof props.network === "object" && (props.d === undefined || props.d === "")) {
    const netParsed = VectorNetworkSchema.safeParse(props.network);
    if (netParsed.success) {
      props.d = compileVectorNetwork(netParsed.data);
    }
  }
  if (input.type === "path" && doNormalize && typeof props.d === "string") {
    try {
      const n = shiftPathToOrigin(parsePath(props.d));
      props.d = serializePath(n.segs);
      if (n.origin.x || n.origin.y) {
        props.x = round4((typeof props.x === "number" ? props.x : 0) + n.origin.x);
        props.y = round4((typeof props.y === "number" ? props.y : 0) + n.origin.y);
        if (props.network && typeof props.network === "object") {
          const netParsed = VectorNetworkSchema.safeParse(props.network);
          if (netParsed.success) {
            props.network = translateVectorNetwork(netParsed.data, -n.origin.x, -n.origin.y);
          }
        }
      }
    } catch {
    }
  }
  if (input.type === "path" && typeof props.d === "string" && (props.width === undefined || props.height === undefined)) {
    const vb = Array.isArray(props.viewBox) ? (props.viewBox as number[]) : null;
    let w: number, h: number;
    if (vb) [w, h] = [vb[2]!, vb[3]!];
    else {
      try {
        const b = pathBounds(parsePath(props.d));
        [w, h] = [b.x + b.width, b.y + b.height];
      } catch {
        [w, h] = [100, 100];
      }
    }
    props.width ??= Math.max(1, Math.ceil(w));
    props.height ??= Math.max(1, Math.ceil(h));
  }
  if (input.type === "text") {
    props.width ??= "hug";
    props.height ??= "hug";
  }
  if (input.type === "shape") {
    const kind = typeof props.shape === "string" ? props.shape : "rect";
    if (kind === "rect" || kind === "ellipse" || kind === "diamond" || kind === "triangle" || kind === "cylinder" || kind === "parallelogram" || kind === "cloud" || kind === "note") {
      for (const [k, v] of Object.entries(shapeDefaults(kind))) if (props[k] === undefined) props[k] = v;
    }
  }
  if ((input.type === "frame" || input.type === "sprite") && typeof props.instanceOf === "string" && "fill" in props) {
    const fill = props.fill;
    delete props.fill;
    const base = doc.nodes[props.instanceOf] as Record<string, unknown> | undefined;
    if (fill !== null && !(base && JSON.stringify(fill) === JSON.stringify(base.fill))) {
      const ov = (props.overrides ?? {}) as Record<string, Record<string, unknown>>;
      props.overrides = { ...ov, [props.instanceOf]: { ...(ov[props.instanceOf] ?? {}), fill } };
    }
  }
  let parsed = Node.safeParse({ ...props, id, parentId, children: CONTAINER_TYPES.has(input.type) ? [] : undefined });
  if (!parsed.success) throw new OpError(`invalid node: ${formatZod(parsed.error)}`, i, { op: "create", nodeId: id, code: "invalid_node" });
  if (children && isFlatShape(input.type)) {
    let framed: Record<string, unknown>;
    try {
      framed = frameFromShape(doc, parsed.data);
    } catch (e) {
      throw new OpError((e as Error).message, i);
    }
    parsed = Node.safeParse(framed);
    if (!parsed.success) throw new OpError(`invalid node: ${formatZod(parsed.error)}`, i, { op: "create", nodeId: id, code: "invalid_node" });
  }
  doc.nodes[id] = parsed.data;
  insertAt(list, id, index);
  ctx.created.push(id);
  if (effectiveRef !== undefined) declareRef(ctx, effectiveRef, id, i, "create");
  const resolvedNode: NodeInput = { ...rest, type: input.type, id };
  if (children) {
    resolvedNode.children = children.map((child) => createNode(doc, child, id, undefined, i, ctx).resolved);
  }
  return { id, resolved: resolvedNode };
}

function gradientColorProblem(input: unknown, path: string[] = []): string | undefined {
  if (Array.isArray(input)) {
    for (let k = 0; k < input.length; k++) {
      const found = gradientColorProblem(input[k], [...path, String(k)]);
      if (found) return found;
    }
    return;
  }
  if (!input || typeof input !== "object") return;
  for (const [key, value] of Object.entries(input)) {
    if ((key === "fill" || key === "color") && typeof value === "string" && /(gradient|url)\s*\(/i.test(value)) return `${[...path, key].join(".")}: ${GRADIENT_COLOR_MSG}`;
    const found = gradientColorProblem(value, [...path, key]);
    if (found) return found;
  }
}

type PatchedField = { existed: boolean; subs: Map<string, unknown> };

function expandPatch(node: NodeT, props: Record<string, unknown>, i: number): { props: Record<string, unknown>; fields: Map<string, PatchedField> } {
  const out: Record<string, unknown> = {};
  const fields = new Map<string, PatchedField>();
  for (const [key, value] of Object.entries(props)) {
    const dot = key.indexOf(".");
    if (dot < 0) {
      out[key] = value;
      continue;
    }
    const field = key.slice(0, dot);
    const sub = key.slice(dot + 1);
    if (!field || !sub || sub.includes(".")) throw new OpError(`"${key}": a patch key is "field.key", one level deep`, i);
    if (field in props) throw new OpError(`"${key}" and "${field}" in the same update: send one or the other`, i);
    const current = (node as Record<string, unknown>)[field];
    if (current !== undefined && (typeof current !== "object" || current === null || Array.isArray(current)))
      throw new OpError(`"${key}": ${field} of "${node.id}" is not an object, so it cannot be patched by key; set the whole ${field}`, i);
    const base = current as Record<string, unknown> | undefined;
    let entry = fields.get(field);
    if (!entry) {
      entry = { existed: base !== undefined, subs: new Map() };
      fields.set(field, entry);
      out[field] = { ...base };
    }
    entry.subs.set(sub, base && Object.hasOwn(base, sub) ? base[sub] : null);
    const target = out[field] as Record<string, unknown>;
    if (value === null) delete target[sub];
    else target[sub] = value;
  }
  return { props: out, fields };
}

function patchInverse(inverse: Op[], id: string, fields: Map<string, PatchedField>): Op[] {
  return inverse.map((inv) => {
    if (inv.op !== "update" || inv.id !== id) return inv;
    const props: Record<string, unknown> = { ...inv.props };
    for (const [field, entry] of fields) {
      if (!(field in props)) continue;
      if (!entry.existed) continue;
      delete props[field];
      for (const [sub, prev] of entry.subs) props[`${field}.${sub}`] = prev;
    }
    return { ...inv, props };
  });
}

function applyUpdateDocument(
  doc: DocumentT,
  fields: {
    name?: string;
    assets?: Record<string, string | null>;
    fonts?: Record<string, FontAssetT | null>;
    designSystem?: DocumentT["designSystem"] | null;
  },
  i: number,
  opName: string,
): Op[] {
  const { name, assets, fonts, designSystem } = fields;
  if (name === undefined && assets === undefined && fonts === undefined && designSystem === undefined) {
    throw new OpError("update_document requires at least one of name, assets, fonts or designSystem", i, {
      op: opName,
      code: "empty_update",
    });
  }
  const prev: Record<string, unknown> = { op: "update_document" };
  if (name !== undefined) {
    prev.name = doc.name;
    doc.name = name;
  }
  if (assets !== undefined) {
    const prevAssets: Record<string, string | null> = {};
    const target = (doc.assets ??= {});
    for (const [k, v] of Object.entries(assets)) {
      if (k === "__proto__") continue;
      prevAssets[k] = Object.hasOwn(target, k) ? target[k]! : null;
      if (v === null) delete target[k];
      else target[k] = v;
    }
    if (Object.keys(target).length === 0) delete doc.assets;
    prev.assets = prevAssets;
  }
  if (fonts !== undefined) {
    const prevFonts: Record<string, FontAssetT | null> = {};
    const target = (doc.fonts ??= {});
    for (const [k, v] of Object.entries(fonts)) {
      if (k === "__proto__") continue;
      prevFonts[k] = Object.hasOwn(target, k) ? structuredClone(target[k]!) : null;
      if (v === null) delete target[k];
      else target[k] = structuredClone(v);
    }
    if (Object.keys(target).length === 0) delete doc.fonts;
    prev.fonts = prevFonts;
  }
  if (designSystem !== undefined) {
    prev.designSystem = doc.designSystem ? structuredClone(doc.designSystem) : null;
    if (designSystem && !designSystemEmpty(designSystem)) doc.designSystem = structuredClone(designSystem);
    else delete doc.designSystem;
  }
  return [prev as Op];
}

function applyOne(doc: DocumentT, op: ParsedOp, i: number, ctx: ApplyCtx, origDoc?: DocumentT, deleted?: Set<string>): { inverse: Op[]; resolved: Op } {
  if (op.op === "update") {
    if (op.id !== undefined && op.ids !== undefined) {
      throw new OpError(`update cannot set both "id" and "ids"`, i, { op: "update", code: "invalid_op" });
    }
    if (op.id === undefined && op.ids === undefined) {
      throw new OpError(`update requires "id" or "ids"`, i, { op: "update", code: "invalid_op" });
    }
    if (op.ids !== undefined) {
      const ids = resolveRefList(ctx, op.ids, i, "update", "ids");
      const propsCopy = { ...op.props };
      resolveNodeRefs(ctx, propsCopy, i, "update");
      const inverse: Op[] = [];
      for (const id of ids) {
        inverse.unshift(...applyOne(doc, { op: "update", id, props: propsCopy }, i, ctx, origDoc, deleted).inverse);
      }
      return { inverse, resolved: { op: "update", ids, props: propsCopy } };
    }
    const id = resolveRef(ctx, op.id!, i, "update", "id");
    const propsIn = { ...op.props };
    resolveNodeRefs(ctx, propsIn, i, "update");
    if (Object.keys(propsIn).some((k) => k.includes("."))) {
      const node = nodeAt(doc, id);
      if (!node) throw new OpError(`node "${id}" does not exist`, i, { op: "update", nodeId: id, code: "not_found" });
      const { props, fields } = expandPatch(node, propsIn, i);
      const res = applyOne(doc, { op: "update", id, props }, i, ctx, origDoc, deleted);
      return { inverse: patchInverse(res.inverse, id, fields), resolved: { op: "update", id, props: propsIn } };
    }
    const bad = gradientColorProblem(propsIn);
    if (bad) throw new OpError(`invalid props: ${bad}`, i, { op: "update", nodeId: id, code: "invalid_props" });
    const node = nodeAt(doc, id);
    if (!node) throw new OpError(`node "${id}" does not exist`, i, { op: "update", nodeId: id, code: "not_found" });
    let props = propsIn;
    const reorder: Op[] = [];
    if ("index" in props) {
      const v = props.index;
      if (!isValidZIndex(v)) throw new OpError(`${Z_INDEX_HINT} (got ${JSON.stringify(v)})`, i, { op: "update", nodeId: id, field: "index", code: "invalid_value" });
      const ownerCopy = copyOwner(doc, node);
      if (ownerCopy) throw new OpError(copyRule(id, ownerCopy.id), i, { op: "update", nodeId: id, code: "instance_copy" });
      const list = container(doc, node.parentId, i);
      const fromIndex = list.indexOf(id);
      list.splice(fromIndex, 1);
      insertAt(list, id, zStepToIndex(v, fromIndex));
      reorder.push({ op: "move", id, parentId: node.parentId, index: fromIndex });
      props = { ...props };
      delete props.index;
    }
    const target = copyOverrideTarget(doc, node);
    if (target) {
      if (node.type === "sprite_layer") throw new OpError(inInstance(target.inst.id), i, { op: "update", nodeId: id, code: "instance_copy" });
      const allowed = new Set<string>(overrideFields(node));
      const badKeys = Object.keys(props).filter((k) => !allowed.has(k));
      if (badKeys.length) throw new OpError(`${copyRule(id, target.inst.id)} (got ${badKeys.join(", ")})`, i, { op: "update", nodeId: id, field: badKeys[0], code: "instance_copy" });
      return { inverse: [...[updateOverride(doc, target.inst, node, target.key, props, i)], ...reorder], resolved: { op: "update", id, props: propsIn } };
    }
    if ("sourceId" in props && instanceOwner(doc, node.parentId)) throw new OpError(SOURCE_ID, i, { op: "update", nodeId: id, field: "sourceId", code: "immutable_field" });
    if (node.type === "sprite" && "colorMode" in props && props.colorMode !== node.colorMode && spriteHasPixels(doc, node))
      throw new OpError(`sprite "${node.id}" has pixels; colorMode can change only while its layers are empty`, i, { op: "update", nodeId: id, field: "colorMode", code: "invalid_state" });
    if (!isInstance(node)) return { inverse: [updatePlain(doc, node, renormalizeUpdate(node, props, i), i), ...reorder], resolved: { op: "update", id, props: propsIn } };
    const derived = Object.keys(props).filter((k) => isRootDerived(k, node.type) && k !== "fill");
    if (derived.length)
      throw new OpError(`${derived.join(", ")} of "${id}" come from the component "${node.instanceOf}"; edit the component, change scale or detach it`, i, { op: "update", nodeId: id, field: derived[0], code: "instance_derived" });
    const { fill, ...rest } = props;
    const inverse: Op[] = [];
    if (Object.keys(rest).length) inverse.push(updatePlain(doc, node, rest, i));
    if ("fill" in props) {
      const cur = nodeAt(doc, id)!;
      inverse.unshift(isInstance(cur) ? updateOverride(doc, cur, cur, cur.instanceOf, { fill }, i) : updatePlain(doc, cur, { fill }, i));
    }
    return { inverse: [...inverse, ...reorder], resolved: { op: "update", id, props: propsIn } };
  }
  if (op.op === "create") {
    const bad = gradientColorProblem(op.node);
    if (bad) throw new OpError(`invalid node: ${bad}`, i, { op: "create", code: "invalid_node" });
  }
  switch (op.op) {
    case "create": {
      let parentId = op.parentId !== null ? resolveRef(ctx, op.parentId, i, "create", "parentId") : null;
      let place = op.place;
      if (place && typeof place === "object" && isRefString(place.near)) {
        place = { ...place, near: resolveRef(ctx, place.near, i, "create", "place.near") };
      }
      const node = op.node;
      if (place && place !== "none") {
        try {
          parentId = resolvePlace(doc, parentId, node, place);
        } catch (e) {
          throw new OpError(e instanceof Error ? e.message : String(e), i, { op: "create", field: "place", code: "invalid_place" });
        }
      }
      const { id, resolved: resolvedNode } = createNode(doc, node, parentId, op.index, i, ctx, op.ref);
      const resolvedOp: Op = {
        op: "create",
        node: resolvedNode,
        parentId,
        ...(op.index !== undefined ? { index: op.index } : {}),
        ...(place !== undefined ? { place } : {}),
      };
      return { inverse: [{ op: "delete", id }], resolved: resolvedOp };
    }
    case "delete": {
      if (op.id !== undefined && op.ids !== undefined) {
        throw new OpError(`delete cannot set both "id" and "ids"`, i, { op: "delete", code: "invalid_op" });
      }
      if (op.id === undefined && op.ids === undefined) {
        throw new OpError(`delete requires "id" or "ids"`, i, { op: "delete", code: "invalid_op" });
      }
      if (op.ids !== undefined) {
        const ids = resolveRefList(ctx, op.ids, i, "delete", "ids");
        const inverse: Op[] = [];
        for (const id of ids) {
          if (deleted && !doc.nodes[id] && origDoc?.nodes[id]?.type === "connector" && !deleted.has(id)) {
            deleted.add(id);
            continue;
          }
          if (deleted) deleted.add(id);
          inverse.unshift(...applyOne(doc, { op: "delete", id, ...(op.ignoreMissing ? { ignoreMissing: true } : {}) }, i, ctx, origDoc, deleted).inverse);
        }
        return { inverse, resolved: { op: "delete", ids, ...(op.ignoreMissing ? { ignoreMissing: true } : {}) } };
      }
      const id = resolveRef(ctx, op.id!, i, "delete", "id");
      const node = nodeAt(doc, id);
      if (!node) {
        if (op.ignoreMissing) return { inverse: [], resolved: { op: "delete", id, ignoreMissing: true } };
        throw new OpError(`node "${id}" does not exist`, i, { op: "delete", nodeId: id, code: "not_found" });
      }
      const owner = copyOwner(doc, node);
      if (owner) throw new OpError(`${copyRule(id, owner.id)}; to hide it, use visible: false`, i, { op: "delete", nodeId: id, code: "instance_copy" });
      const attached = connectorsAttachedTo(doc, new Set(subtree(doc, id).map((n) => n.id))).filter((cid) => !copyOwner(doc, doc.nodes[cid]!));
      if (attached.length) {
        const inverse: Op[] = [];
        for (const cid of attached) inverse.unshift(...applyOne(doc, { op: "delete", id: cid }, i, ctx).inverse);
        return { inverse: [...applyOne(doc, { op: "delete", id }, i, ctx).inverse, ...inverse], resolved: { op: "delete", id } };
      }
      const nodes = subtree(doc, id);
      const list = container(doc, node.parentId, i);
      const index = list.indexOf(id);
      list.splice(index, 1);
      for (const n of nodes) delete doc.nodes[n.id];
      return {
        inverse: [{ op: "restore", nodes: structuredClone(nodes), rootId: id, parentId: node.parentId, index }],
        resolved: { op: "delete", id, ...(op.ignoreMissing ? { ignoreMissing: true } : {}) },
      };
    }
    case "restore": {
      const rootId = resolveRef(ctx, op.rootId, i, "restore", "rootId");
      const parentId = op.parentId !== null ? resolveRef(ctx, op.parentId, i, "restore", "parentId") : null;
      for (const n of op.nodes) {
        if (n.id === "__proto__") throw new OpError(`id "__proto__" is reserved`, i);
        if (nodeAt(doc, n.id)) throw new OpError(`id "${n.id}" already exists`, i);
      }
      const list = container(doc, parentId, i);
      const root = op.nodes.find((n) => n.id === rootId);
      if (root) checkPlacement(doc, root.type, parentId, i);
      for (const n of op.nodes) doc.nodes[n.id] = structuredClone(n);
      insertAt(list, rootId, op.index);
      return { inverse: [{ op: "delete", id: rootId }], resolved: { ...op, rootId, parentId } };
    }
    case "move": {
      const id = resolveRef(ctx, op.id, i, "move", "id");
      const parentId = op.parentId !== null ? resolveRef(ctx, op.parentId, i, "move", "parentId") : null;
      const node = nodeAt(doc, id);
      if (!node) throw new OpError(`node "${id}" does not exist`, i, { op: "move", nodeId: id, code: "not_found" });
      if (parentId === id || (parentId && isDescendant(doc, parentId, id))) {
        throw new OpError(`moving "${id}" into itself would create a cycle`, i, { op: "move", nodeId: id, code: "cycle" });
      }
      const owner = copyOwner(doc, node);
      if (owner) throw new OpError(copyRule(id, owner.id), i, { op: "move", nodeId: id, code: "instance_copy" });
      const target = instanceOwner(doc, parentId);
      if (target) throw new OpError(inInstance(target.id), i, { op: "move", nodeId: id, code: "instance_copy" });
      const from = container(doc, node.parentId, i);
      const fromIndex = from.indexOf(id);
      const to = container(doc, parentId, i);
      checkPlacement(doc, node.type, parentId, i);
      if (node.type === "sprite_layer" && parentId !== node.parentId) throw new OpError(`a sprite_layer cannot leave its sprite "${node.parentId}"`, i, { op: "move", nodeId: id, code: "invalid_placement" });
      from.splice(fromIndex, 1);
      insertAt(to, id, zStepToIndex(op.index, fromIndex));
      const oldParent = node.parentId;
      node.parentId = parentId;
      return { inverse: [{ op: "move", id, parentId: oldParent, index: fromIndex }], resolved: { ...op, id, parentId } };
    }
    case "set_tokens": {
      if (op.mode === "__proto__") throw new Error("mode name cannot be __proto__");
      const prev: Record<string, string | number | null> = {};
      const prevMeta: Record<string, NonNullable<DocumentT["tokenMeta"]>[string] | undefined> = {};
      const target = op.mode ? ((doc.modes ??= {})[op.mode] ??= {}) : doc.tokens;
      const entries = Object.entries(op.tokens).filter(([k]) => k !== "__proto__");
      for (const [k, v] of entries) {
        prevMeta[k] = doc.tokenMeta?.[k] ? { ...doc.tokenMeta[k] } : undefined;
        prev[k] = Object.hasOwn(target, k) ? (target[k] ?? null) : null;
        if (v === null) delete target[k];
        else target[k] = v;
      }
      const metaTouched = op.type !== undefined || op.collection !== undefined || op.library !== undefined;
      if (metaTouched) {
        for (const [k, v] of entries) {
          if (v === null) continue;
          writeTokenMeta(doc, k, op.type, op.collection, op.library);
        }
      }
      for (const [k] of entries) {
        if (!tokenAlive(doc, k)) clearTokenMeta(doc, k);
      }
      for (const [k, v] of entries) {
        if (v === null) continue;
        const type = doc.tokenMeta?.[k]?.type;
        if (!type) {
          if (typeof v === "string" && isComputedTokenExpr(v)) {
            const problem = computedTokenProblem(doc, k, v, op.mode);
            if (problem) throw new OpError(problem, i);
          }
          continue;
        }
        const problem = tokenAssignProblem(doc, k, v, type, op.mode);
        if (problem) throw new OpError(problem, i, { op: "set_tokens", field: k, code: "invalid_token" });
      }
      if (op.mode && doc.modes) {
        if (Object.keys(target).length === 0) delete doc.modes[op.mode];
        if (Object.keys(doc.modes).length === 0) delete doc.modes;
      }
      const split = metaTouched || entries.some(([k]) => prevMeta[k]);
      if (!split) return { inverse: [op.mode ? { op: "set_tokens", tokens: prev, mode: op.mode } : { op: "set_tokens", tokens: prev }], resolved: op };
      const inv = entries.map(([k]) => {
        const was = prevMeta[k];
        const died = !tokenAlive(doc, k);
        const extra: {
          type?: NonNullable<DocumentT["tokenMeta"]>[string]["type"] | null;
          collection?: string | null;
          library?: LibraryTokenSourceT | null;
        } = {};
        if (op.type !== undefined || (died && was?.type)) extra.type = was?.type ?? null;
        if (op.collection !== undefined || (died && was?.collection)) extra.collection = was?.collection ?? null;
        if (op.library !== undefined || (died && was?.library)) extra.library = was?.library ?? null;
        return { op: "set_tokens" as const, tokens: { [k]: prev[k] ?? null }, ...(op.mode ? { mode: op.mode } : {}), ...extra };
      });
      return { inverse: inv, resolved: op };
    }
    case "update_document":
      return { inverse: applyUpdateDocument(doc, op, i, "update_document"), resolved: op };
    case "rename_document":
      return { inverse: applyUpdateDocument(doc, { name: op.name }, i, "rename_document"), resolved: op };
    case "set_assets":
      return { inverse: applyUpdateDocument(doc, { assets: op.assets }, i, "set_assets"), resolved: op };
    case "set_fonts":
      return { inverse: applyUpdateDocument(doc, { fonts: op.fonts }, i, "set_fonts"), resolved: op };
    case "set_design_system":
      return { inverse: applyUpdateDocument(doc, { designSystem: op.designSystem }, i, "set_design_system"), resolved: op };
    case "detach_tokens": {
      const ids = resolveRefList(ctx, op.ids, i, "detach_tokens", "ids");
      const inverse: Op[] = [];
      let changed = 0;
      let skippedAny = false;
      for (const id of ids) {
        const node = nodeAt(doc, id);
        if (!node) throw new OpError(`node "${id}" does not exist`, i, { op: "detach_tokens", nodeId: id, code: "not_found" });
        const plan = detachTokenPlan(doc, node, op.fields, i);
        if (plan.skipped.length) skippedAny = true;
        if (!plan.props) continue;
        changed++;
        inverse.unshift(...applyOne(doc, Op.parse({ op: "update", id, props: plan.props }), i, ctx).inverse);
      }
      if (!changed && !skippedAny) throw new OpError(`no token to detach on ${ids.map((id) => `"${id}"`).join(", ")}`, i, { op: "detach_tokens", code: "noop" });
      return { inverse, resolved: { ...op, ids } };
    }
    case "detach": {
      const target = op.target ?? "instances";
      const ids = resolveRefList(ctx, op.ids, i, "detach", "ids");
      if (target === "tokens") {
        const res = applyOne(doc, Op.parse({ op: "detach_tokens", ids, ...(op.fields ? { fields: op.fields } : {}) }), i, ctx);
        return { inverse: res.inverse, resolved: { op: "detach", target: "tokens", ids, ...(op.fields ? { fields: op.fields } : {}) } };
      }
      if (op.fields !== undefined) {
        throw new OpError(`fields is only valid with target "tokens"`, i, { op: "detach", field: "fields", code: "invalid_op" });
      }
      let plan: Op[];
      try {
        syncInstances(doc);
        plan = detachOps(doc, ids);
      } catch (e) {
        throw e instanceof OpError ? e : new OpError((e as Error).message, i, { op: "detach" });
      }
      const inverse: Op[] = [];
      for (const sub of plan) inverse.unshift(...applyOne(doc, Op.parse(sub), i, ctx).inverse);
      return { inverse, resolved: { op: "detach", ...(op.target ? { target: op.target } : {}), ids } };
    }
    case "convert": {
      if (op.to === "path") {
        if (op.adopt !== undefined || op.shape !== undefined || op.radius !== undefined || op.props !== undefined) {
          throw new OpError(`adopt, shape, radius and props are not valid with convert to "path"`, i, { op: "convert", code: "invalid_op" });
        }
        const rawIds = op.ids ?? (op.id !== undefined ? [op.id] : undefined);
        if (!rawIds) throw new OpError(`convert to "path" requires id or ids`, i, { op: "convert", code: "invalid_op" });
        const ids = resolveRefList(ctx, rawIds, i, "convert", "ids");
        const res = applyOne(doc, Op.parse({ op: "convert_to_path", ids }), i, ctx);
        return { inverse: res.inverse, resolved: { op: "convert", to: "path", ids } };
      }
      if (op.to === "frame") {
        if (op.ids !== undefined || op.shape !== undefined || op.radius !== undefined || op.props !== undefined) {
          throw new OpError(`ids, shape, radius and props are not valid with convert to "frame"`, i, { op: "convert", code: "invalid_op" });
        }
        if (op.id === undefined) throw new OpError(`convert to "frame" requires id`, i, { op: "convert", field: "id", code: "invalid_op" });
        const id = resolveRef(ctx, op.id, i, "convert", "id");
        const adopt = op.adopt ? resolveRefList(ctx, op.adopt, i, "convert", "adopt") : undefined;
        const res = applyOne(doc, Op.parse({ op: "convert_to_frame", id, ...(adopt ? { adopt } : {}) }), i, ctx);
        return { inverse: res.inverse, resolved: { op: "convert", to: "frame", id, ...(adopt ? { adopt } : {}) } };
      }
      // to === "shape"
      if (op.ids !== undefined || op.adopt !== undefined) {
        throw new OpError(`ids and adopt are not valid with convert to "shape"`, i, { op: "convert", code: "invalid_op" });
      }
      if (op.id === undefined) throw new OpError(`convert to "shape" requires id`, i, { op: "convert", field: "id", code: "invalid_op" });
      if (op.shape === undefined) throw new OpError(`convert to "shape" requires shape ("rect", "ellipse" or "path")`, i, { op: "convert", field: "shape", code: "invalid_op" });
      const id = resolveRef(ctx, op.id, i, "convert", "id");
      const res = applyOne(
        doc,
        Op.parse({
          op: "convert_to_shape",
          id,
          shape: op.shape,
          ...(op.radius !== undefined ? { radius: op.radius } : {}),
          ...(op.props !== undefined ? { props: op.props } : {}),
        }),
        i,
        ctx,
      );
      return {
        inverse: res.inverse,
        resolved: {
          op: "convert",
          to: "shape",
          id,
          shape: op.shape,
          ...(op.radius !== undefined ? { radius: op.radius } : {}),
          ...(op.props !== undefined ? { props: op.props } : {}),
        },
      };
    }
    case "convert_to_frame": {
      const id = resolveRef(ctx, op.id, i, "convert_to_frame", "id");
      const adopt = op.adopt ? resolveRefList(ctx, op.adopt, i, "convert_to_frame", "adopt") : [];
      const node = nodeAt(doc, id);
      if (!node) throw new OpError(`node "${id}" does not exist`, i, { op: "convert_to_frame", nodeId: id, code: "not_found" });
      let next: Record<string, unknown>;
      let plan: Op[];
      try {
        next = frameFromShape(doc, node);
        plan = adoptPlan(doc, node as Extract<NodeT, { type: FlatShape }>, adopt, next);
      } catch (e) {
        throw new OpError((e as Error).message, i, { op: "convert_to_frame", nodeId: id });
      }
      const parsed = Node.safeParse(next);
      if (!parsed.success) throw new OpError(`invalid conversion of "${id}": ${formatZod(parsed.error)}`, i, { op: "convert_to_frame", nodeId: id });
      const inverse: Op[] = [shapeInverse(node)];
      doc.nodes[id] = parsed.data;
      for (const sub of plan) inverse.unshift(...applyOne(doc, Op.parse(sub), i, ctx).inverse);
      return { inverse, resolved: { op: "convert_to_frame", id, ...(op.adopt ? { adopt } : {}) } };
    }
    case "convert_to_shape": {
      const id = resolveRef(ctx, op.id, i, "convert_to_shape", "id");
      const node = nodeAt(doc, id);
      if (!node) throw new OpError(`node "${id}" does not exist`, i, { op: "convert_to_shape", nodeId: id, code: "not_found" });
      let next: Record<string, unknown>;
      try {
        next = shapeFromFrame(doc, node, op.shape, op.radius, op.props);
      } catch (e) {
        throw new OpError((e as Error).message, i, { op: "convert_to_shape", nodeId: id });
      }
      const parsed = Node.safeParse(next);
      if (!parsed.success) throw new OpError(`invalid conversion of "${id}": ${formatZod(parsed.error)}`, i, { op: "convert_to_shape", nodeId: id });
      doc.nodes[id] = parsed.data;
      return { inverse: [{ op: "convert", to: "frame", id }], resolved: { ...op, id } };
    }
    case "paint": {
      const id = resolveRef(ctx, op.id, i, "paint", "id");
      const layer = nodeAt(doc, id);
      if (layer) {
        const owner = copyOwner(doc, layer) ?? instanceOwner(doc, layer.parentId);
        if (owner) throw new OpError(inInstance(owner.id), i, { op: "paint", nodeId: id, code: "instance_copy" });
      }
      try {
        return { inverse: applyPaint(doc, { ...op, id }) as Op[], resolved: { ...op, id } };
      } catch (e) {
        throw new OpError((e as Error).message, i, { op: "paint", nodeId: id });
      }
    }
    case "sprite_frames": {
      const id = resolveRef(ctx, op.id, i, "sprite_frames", "id");
      const sp = nodeAt(doc, id);
      if (sp) {
        const owner = isInstance(sp) ? sp : copyOwner(doc, sp);
        if (owner) throw new OpError(inInstance(owner.id), i, { op: "sprite_frames", nodeId: id, code: "instance_copy" });
      }
      try {
        return { inverse: applySpriteFrames(doc, { ...op, id }) as Op[], resolved: { ...op, id } };
      } catch (e) {
        throw new OpError((e as Error).message, i, { op: "sprite_frames", nodeId: id });
      }
    }
    case "arrange": {
      const ids = resolveRefList(ctx, op.ids, i, "arrange", "ids");
      if (op.action === "align") {
        if (op.axis !== undefined) throw new OpError(`axis goes with action "distribute", not "align"`, i, { op: "arrange", field: "axis", code: "invalid_op" });
        if (op.edge === undefined) throw new OpError(`action "align" requires edge`, i, { op: "arrange", field: "edge", code: "invalid_op" });
        const res = applyOne(doc, Op.parse({ op: "align", ids, edge: op.edge }), i, ctx);
        return { inverse: res.inverse, resolved: { op: "arrange", action: "align", ids, edge: op.edge } };
      }
      if (op.edge !== undefined) throw new OpError(`edge goes with action "align", not "distribute"`, i, { op: "arrange", field: "edge", code: "invalid_op" });
      if (op.axis === undefined) throw new OpError(`action "distribute" requires axis`, i, { op: "arrange", field: "axis", code: "invalid_op" });
      if (ids.length < 3) throw new OpError(`distribute requires at least 3 ids`, i, { op: "arrange", field: "ids", code: "invalid_op" });
      const res = applyOne(doc, Op.parse({ op: "distribute", ids, axis: op.axis }), i, ctx);
      return { inverse: res.inverse, resolved: { op: "arrange", action: "distribute", ids, axis: op.axis } };
    }
    case "group": {
      const action = op.action ?? "group";
      const ids = resolveRefList(ctx, op.ids, i, "group", "ids");
      if (action === "ungroup") {
        if (op.id !== undefined || op.name !== undefined || op.ref !== undefined) {
          throw new OpError(`id, name and ref are only used with action "group" or "wrap"`, i, { op: "group", code: "invalid_op" });
        }
        const res = applyOne(doc, Op.parse({ op: "ungroup", ids }), i, ctx);
        return { inverse: res.inverse, resolved: { op: "group", action: "ungroup", ids } };
      }
      let plan: { ops: Op[]; id: string };
      try {
        plan =
          action === "wrap"
            ? wrapOps(doc, ids, { id: op.id, name: op.name })
            : groupOps(doc, ids, { id: op.id, name: op.name });
      } catch (e) {
        throw e instanceof OpError ? e : new OpError((e as Error).message, i, { op: "group" });
      }
      const inverse: Op[] = [];
      for (const sub of plan.ops) inverse.unshift(...applyOne(doc, Op.parse(sub), i, ctx).inverse);
      if (op.ref !== undefined) declareRef(ctx, op.ref, plan.id, i, "group");
      return {
        inverse,
        resolved: { op: "group", ...(op.action ? { action: op.action } : {}), ids, id: plan.id, ...(op.name !== undefined ? { name: op.name } : {}) },
      };
    }
    case "ungroup":
    case "add_page":
    case "combine_paths":
    case "align":
    case "distribute":
    case "wrap":
    case "reveal":
    case "convert_to_path": {
      let plan: Op[];
      let createdId: string | undefined;
      let resolvedOp: Op;
      try {
        if (op.op === "ungroup") {
          const ids = resolveRefList(ctx, op.ids, i, "ungroup", "ids");
          plan = ungroupOps(doc, ids).ops;
          resolvedOp = { op: "ungroup", ids };
        } else if (op.op === "combine_paths") {
          const nextOp = { ...op };
          if (nextOp.ids) nextOp.ids = resolveRefList(ctx, nextOp.ids, i, "combine_paths", "ids");
          if (nextOp.operations) {
            nextOp.operations = nextOp.operations.map((st) => ({ ...st, ids: resolveRefList(ctx, st.ids, i, "combine_paths", "operations.ids") }));
          }
          if (nextOp.style && typeof nextOp.style === "object" && isRefString(nextOp.style.from)) {
            nextOp.style = { ...nextOp.style, from: resolveRef(ctx, nextOp.style.from, i, "combine_paths", "style.from") };
          }
          const cp = combinePathsOps(doc, nextOp);
          plan = cp.ops;
          createdId = cp.id;
          const { ref: _r, ...restCp } = nextOp;
          resolvedOp = { ...restCp, id: cp.id };
        } else if (op.op === "align") {
          const ids = resolveRefList(ctx, op.ids, i, "align", "ids");
          plan = alignOps(doc, ids, op.edge).ops;
          resolvedOp = { op: "align", ids, edge: op.edge };
        } else if (op.op === "distribute") {
          const ids = resolveRefList(ctx, op.ids, i, "distribute", "ids");
          plan = distributeOps(doc, ids, op.axis).ops;
          resolvedOp = { op: "distribute", ids, axis: op.axis };
        } else if (op.op === "wrap") {
          const ids = resolveRefList(ctx, op.ids, i, "wrap", "ids");
          const wp = wrapOps(doc, ids, { id: op.id, name: op.name });
          plan = wp.ops;
          createdId = wp.id;
          resolvedOp = { op: "wrap", ids, id: wp.id, ...(op.name !== undefined ? { name: op.name } : {}) };
        } else if (op.op === "reveal") {
          const pageId = op.pageId !== undefined ? resolveRef(ctx, op.pageId, i, "reveal", "pageId") : undefined;
          plan = revealOps(doc, op.kind, pageId).ops;
          resolvedOp = { op: "reveal", kind: op.kind, ...(pageId !== undefined ? { pageId } : {}) };
        } else if (op.op === "convert_to_path") {
          const ids = resolveRefList(ctx, op.ids, i, "convert_to_path", "ids");
          plan = convertToPathOps(doc, ids).ops;
          resolvedOp = { op: "convert_to_path", ids };
        } else {
          // add_page
          const ap = addPageOps(doc, op);
          plan = ap.ops;
          createdId = ap.id;
          const { ref: _r, ...restAp } = op;
          resolvedOp = { ...restAp, id: ap.id };
        }
      } catch (e) {
        throw e instanceof OpError ? e : new OpError((e as Error).message, i, { op: op.op });
      }
      const inverse: Op[] = [];
      for (const sub of plan) inverse.unshift(...applyOne(doc, Op.parse(sub), i, ctx).inverse);
      if ("ref" in op && op.ref !== undefined && createdId !== undefined) {
        declareRef(ctx, op.ref, createdId, i, op.op);
      }
      return { inverse, resolved: resolvedOp };
    }
  }
}

function tokenAlive(doc: DocumentT, name: string): boolean {
  if (Object.hasOwn(doc.tokens, name)) return true;
  return Object.values(doc.modes ?? {}).some((m) => Object.hasOwn(m, name));
}

function designSystemEmpty(ds: NonNullable<DocumentT["designSystem"]>): boolean {
  return ds.pages === undefined && ds.groups === undefined && ds.rules === undefined && ds.fonts === undefined;
}

function clearTokenMeta(doc: DocumentT, name: string) {
  if (!doc.tokenMeta || !Object.hasOwn(doc.tokenMeta, name)) return;
  delete doc.tokenMeta[name];
  if (Object.keys(doc.tokenMeta).length === 0) delete doc.tokenMeta;
}

function writeTokenMeta(
  doc: DocumentT,
  name: string,
  type: string | null | undefined,
  collection: string | null | undefined,
  library: LibraryTokenSourceT | null | undefined,
) {
  const next: { type?: string; collection?: string; library?: LibraryTokenSourceT } = { ...(doc.tokenMeta?.[name] ?? {}) };
  if (type !== undefined) {
    if (type === null) delete next.type;
    else next.type = type;
  }
  if (collection !== undefined) {
    if (collection === null) delete next.collection;
    else next.collection = collection;
  }
  if (library !== undefined) {
    if (library === null) delete next.library;
    else next.library = { ...library };
  }
  if (!next.type && !next.collection && !next.library) clearTokenMeta(doc, name);
  else (doc.tokenMeta ??= {})[name] = next as NonNullable<DocumentT["tokenMeta"]>[string];
}

function computedTokenProblem(doc: DocumentT, name: string, value: string, mode?: string): string | undefined {
  const resolved = resolveValue(doc, value, mode);
  if (isCalcExpr(value)) {
    if (typeof resolved !== "number" || !Number.isFinite(resolved)) {
      return `token "${name}": invalid calc() expression "${value}"`;
    }
    return;
  }
  if (isColorMixExpr(value)) {
    if (typeof resolved !== "string" || resolved.includes("$") || !parseColor(resolved)) {
      return `token "${name}": invalid color-mix() expression "${value}"`;
    }
  }
}

function tokenAssignProblem(doc: DocumentT, name: string, value: string | number, type: string, mode?: string): string | undefined {
  let literal: string | number = value;
  if (typeof value === "string" && (value.startsWith("$") || isComputedTokenExpr(value))) {
    const resolved = resolveValue(doc, value, mode);
    if (
      (typeof resolved === "string" && (resolved.startsWith("$") || isCalcExpr(value) || (isColorMixExpr(value) && resolved.includes("$")))) ||
      (typeof resolved !== "string" && typeof resolved !== "number")
    )
      return `token "${name}": "${value}" does not resolve to a ${type}`;
    literal = resolved;
  }
  const shown = JSON.stringify(literal);
  switch (type) {
    case "color":
      if (typeof literal !== "string" || !parseColor(literal)) return `token "${name}": type color expects a color, got ${shown}`;
      return;
    case "length":
      if (typeof literal !== "number" || !Number.isFinite(literal)) return `token "${name}": type length expects a number, got ${shown}`;
      return;
    case "fontFamily":
      if (typeof literal !== "string" || literal.length === 0 || literal.length > 200 || /[;{}<>()]/.test(literal))
        return `token "${name}": type fontFamily expects a font family, got ${shown}`;
      return;
    case "fontWeight":
      if (typeof literal !== "number" || !Number.isInteger(literal) || literal < 100 || literal > 900)
        return `token "${name}": type fontWeight expects an integer from 100 to 900, got ${shown}`;
      return;
    case "fontSize":
      if (typeof literal !== "number" || !Number.isFinite(literal) || literal < 1 || literal > 1000)
        return `token "${name}": type fontSize expects a number from 1 to 1000, got ${shown}`;
      return;
    case "lineHeight":
      if (typeof literal !== "number" || !Number.isFinite(literal) || literal < 0 || literal > 10)
        return `token "${name}": type lineHeight expects a number from 0 to 10, got ${shown}`;
      return;
    case "letterSpacing":
      if (typeof literal !== "number" || !Number.isFinite(literal)) return `token "${name}": type letterSpacing expects a number, got ${shown}`;
      return;
    case "container":
    case "breakpoint":
      if (typeof literal !== "number" || !Number.isFinite(literal) || literal <= 0 || literal > 100_000)
        return `token "${name}": type ${type} expects a positive number up to 100000, got ${shown}`;
      return;
    case "shadow": {
      if (typeof literal !== "string") return `token "${name}": type shadow expects a shadow like "0 4px 12px #0003", got ${shown}`;
      const parsed = parseShadowToken(literal, doc);
      if ("error" in parsed) return `token "${name}": type shadow: ${parsed.error}`;
      return;
    }
    default:
      return `token "${name}": unknown type ${type}`;
  }
}

const TOKEN_FIELDS = new Set([
  "fill",
  "fills",
  "radius",
  "stroke",
  "stroke.color",
  "stroke.width",
  "shadow",
  "shadow.x",
  "shadow.y",
  "shadow.blur",
  "shadow.spread",
  "shadow.color",
  "outline",
  "outline.color",
  "outline.width",
  "outline.offset",
  "filter",
  "filter.blur",
  "backdropFilter",
  "backdropFilter.blur",
  "layout",
  "layout.gap",
  "layout.padding",
  "color",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "lineHeight",
  "letterSpacing",
]);

function fieldOn(fields: ReadonlySet<string> | null, name: string): boolean {
  if (!fields) return true;
  if (fields.has(name)) return true;
  const head = name.split(".")[0] ?? name;
  return fields.has(head);
}

function detachScalar(doc: DocumentT, id: string, field: string, value: unknown, mode: string | undefined, kind: "number" | "string", opIndex: number): { value: string | number; changed: boolean } {
  if (typeof value !== "string" || !value.startsWith("$")) return { value: value as string | number, changed: false };
  const resolved = resolveValue(doc, value, mode);
  if (typeof resolved === "string" && resolved.startsWith("$")) throw new OpError(`node "${id}" ${field}: token "${value}" does not resolve`, opIndex);
  if (kind === "number" && typeof resolved !== "number")
    throw new OpError(`node "${id}" ${field}: token "${value}" resolved to ${JSON.stringify(resolved)}, expected a length`, opIndex);
  if (kind === "string" && typeof resolved !== "string")
    throw new OpError(`node "${id}" ${field}: token "${value}" resolved to ${JSON.stringify(resolved)}, expected text`, opIndex);
  return { value: resolved, changed: true };
}

function detachTokenPlan(
  doc: DocumentT,
  node: NodeT,
  fields: readonly string[] | undefined,
  opIndex: number,
): { props?: Record<string, unknown>; skipped: string[] } {
  const all = detachTokenProps(doc, node, fields, opIndex);
  const owner = copyOwner(doc, node);
  if (!all || (!owner && !isInstance(node))) return all ? { props: all, skipped: [] } : { skipped: [] };
  let overrides: Record<string, unknown> | undefined;
  let allowed: readonly string[];
  if (owner) {
    const target = copyOverrideTarget(doc, node);
    overrides = target ? (target.inst.overrides?.[target.key] as Record<string, unknown> | undefined) : undefined;
    allowed = overrideFields(node);
  } else {
    const inst = node as NodeT & { instanceOf: string; overrides?: Record<string, Record<string, unknown>> };
    overrides = inst.overrides?.[inst.instanceOf];
    allowed = ["fill"];
  }
  const props: Record<string, unknown> = {};
  const skipped: string[] = [];
  for (const [k, v] of Object.entries(all)) {
    if (allowed.includes(k) && overrides && k in overrides) props[k] = v;
    else skipped.push(k);
  }
  return { ...(Object.keys(props).length ? { props } : {}), skipped };
}

export function detachTokensSkipped(doc: DocumentT, ids: readonly string[], fields?: readonly string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const id of ids) {
    const node = doc.nodes[id];
    if (!node) continue;
    const { skipped } = detachTokenPlan(doc, node, fields, 0);
    if (skipped.length) out[id] = skipped;
  }
  return out;
}

function detachTokenProps(doc: DocumentT, node: NodeT, fields: readonly string[] | undefined, opIndex: number): Record<string, unknown> | undefined {
  if (fields) {
    for (const f of fields) {
      if (!TOKEN_FIELDS.has(f)) throw new OpError(`field "${f}" cannot hold a token`, opIndex);
    }
  }
  const picked = fields ? new Set(fields) : null;
  const mode = modeOf(doc, node);
  const props: Record<string, unknown> = {};
  const on = (name: string) => fieldOn(picked, name);
  if ("fill" in node && on("fill") && node.fill) {
    const got = detachScalar(doc, node.id, "fill", node.fill, mode, "string", opIndex);
    if (got.changed) props.fill = got.value;
  }
  if ("color" in node && on("color")) {
    const got = detachScalar(doc, node.id, "color", node.color, mode, "string", opIndex);
    if (got.changed) props.color = got.value;
  }
  if ("fontFamily" in node && on("fontFamily")) {
    const got = detachScalar(doc, node.id, "fontFamily", node.fontFamily, mode, "string", opIndex);
    if (got.changed) props.fontFamily = got.value;
  }
  if ("fontSize" in node && on("fontSize")) {
    const got = detachScalar(doc, node.id, "fontSize", node.fontSize, mode, "number", opIndex);
    if (got.changed) props.fontSize = got.value;
  }
  if ("fontWeight" in node && on("fontWeight")) {
    const got = detachScalar(doc, node.id, "fontWeight", node.fontWeight, mode, "number", opIndex);
    if (got.changed) props.fontWeight = got.value;
  }
  if ("lineHeight" in node && on("lineHeight")) {
    const got = detachScalar(doc, node.id, "lineHeight", node.lineHeight, mode, "number", opIndex);
    if (got.changed) props.lineHeight = got.value;
  }
  if ("letterSpacing" in node && on("letterSpacing")) {
    const got = detachScalar(doc, node.id, "letterSpacing", node.letterSpacing, mode, "number", opIndex);
    if (got.changed) props.letterSpacing = got.value;
  }
  if ("radius" in node && on("radius")) {
    const radius = node.radius;
    if (Array.isArray(radius)) {
      let changed = false;
      const next = radius.map((item, idx) => {
        const got = detachScalar(doc, node.id, `radius.${idx}`, item, mode, "number", opIndex);
        changed = changed || got.changed;
        return got.value;
      });
      if (changed) props.radius = next;
    } else {
      const got = detachScalar(doc, node.id, "radius", radius, mode, "number", opIndex);
      if (got.changed) props.radius = got.value;
    }
  }
  if ("fills" in node && node.fills && on("fills")) {
    let changed = false;
    const next = node.fills.map((layer, idx) => {
      if (layer.kind === "solid") {
        const got = detachScalar(doc, node.id, `fills.${idx}.color`, layer.color, mode, "string", opIndex);
        if (!got.changed) return layer;
        changed = true;
        return { ...layer, color: String(got.value) };
      }
      if (layer.kind === "mesh") {
        let mChanged = false;
        const points = layer.points.map((pt, j) => {
          const got = detachScalar(doc, node.id, `fills.${idx}.points.${j}.color`, pt.color, mode, "string", opIndex);
          if (!got.changed) return pt;
          mChanged = true;
          return { ...pt, color: String(got.value) };
        });
        if (!mChanged) return layer;
        changed = true;
        return { ...layer, points };
      }
      if (layer.kind === "halftone") {
        let hChanged = false;
        let color = layer.color;
        let background = layer.background;
        const gotC = detachScalar(doc, node.id, `fills.${idx}.color`, layer.color, mode, "string", opIndex);
        if (gotC.changed) {
          color = String(gotC.value);
          hChanged = true;
        }
        if (layer.background !== undefined) {
          const gotB = detachScalar(doc, node.id, `fills.${idx}.background`, layer.background, mode, "string", opIndex);
          if (gotB.changed) {
            background = String(gotB.value);
            hChanged = true;
          }
        }
        if (!hChanged) return layer;
        changed = true;
        return { ...layer, color, ...(background !== undefined ? { background } : {}) };
      }
      if (layer.kind === "warp") {
        let wChanged = false;
        const colors = layer.colors.map((col, j) => {
          const got = detachScalar(doc, node.id, `fills.${idx}.colors.${j}`, col, mode, "string", opIndex);
          if (!got.changed) return col;
          wChanged = true;
          return String(got.value);
        });
        if (!wChanged) return layer;
        changed = true;
        return { ...layer, colors };
      }
      if (layer.kind !== "gradient") return layer;
      let gChanged = false;
      const stops = layer.gradient.stops.map((stop, j) => {
        const got = detachScalar(doc, node.id, `fills.${idx}.gradient.stops.${j}.color`, stop.color, mode, "string", opIndex);
        if (!got.changed) return stop;
        gChanged = true;
        return { ...stop, color: String(got.value) };
      });
      if (!gChanged) return layer;
      changed = true;
      return { ...layer, gradient: { ...layer.gradient, stops } };
    });
    if (changed) props.fills = next;
  }
  if ("stroke" in node && node.stroke && (on("stroke") || on("stroke.color") || on("stroke.width"))) {
    const stroke = { ...node.stroke };
    let changed = false;
    if (on("stroke") || on("stroke.color")) {
      const got = detachScalar(doc, node.id, "stroke.color", stroke.color, mode, "string", opIndex);
      if (got.changed) {
        stroke.color = String(got.value);
        changed = true;
      }
    }
    if (on("stroke") || on("stroke.width")) {
      const got = detachScalar(doc, node.id, "stroke.width", stroke.width, mode, "number", opIndex);
      if (got.changed) {
        stroke.width = got.value as number;
        changed = true;
      }
    }
    if (changed) props.stroke = stroke;
  }
  if ("shadow" in node && node.shadow && (on("shadow") || [...TOKEN_FIELDS].some((f) => f.startsWith("shadow.") && on(f)))) {
    const one = (shadow: ShadowSpec, prefix: string) => {
      const next = { ...shadow };
      let changed = false;
      for (const key of ["x", "y", "blur", "spread"] as const) {
        if (!(on("shadow") || on(`shadow.${key}`))) continue;
        const got = detachScalar(doc, node.id, `${prefix}.${key}`, shadow[key], mode, "number", opIndex);
        if (got.changed) {
          next[key] = got.value as number;
          changed = true;
        }
      }
      if (on("shadow") || on("shadow.color")) {
        const got = detachScalar(doc, node.id, `${prefix}.color`, shadow.color, mode, "string", opIndex);
        if (got.changed) {
          next.color = String(got.value);
          changed = true;
        }
      }
      return { next, changed };
    };
    if (typeof node.shadow === "string") {
      if (on("shadow")) {
        const list = shadowsOf(doc, node.shadow, mode).map((shadow, i, all) => one(shadow, all.length > 1 ? `shadow.${i}` : "shadow").next);
        if (list.length) props.shadow = list.length === 1 ? list[0]! : list;
      }
    } else if (Array.isArray(node.shadow)) {
      let changed = false;
      const next = node.shadow.map((shadow, i) => {
        const got = one(shadow, `shadow.${i}`);
        changed = changed || got.changed;
        return got.next;
      });
      if (changed) props.shadow = next;
    } else {
      const got = one(node.shadow, "shadow");
      if (got.changed) props.shadow = got.next;
    }
  }
  if ("outline" in node && node.outline && (on("outline") || on("outline.color") || on("outline.width") || on("outline.offset"))) {
    const outline = { ...node.outline };
    let changed = false;
    if (on("outline") || on("outline.color")) {
      const got = detachScalar(doc, node.id, "outline.color", outline.color, mode, "string", opIndex);
      if (got.changed) {
        outline.color = String(got.value);
        changed = true;
      }
    }
    if (on("outline") || on("outline.width")) {
      const got = detachScalar(doc, node.id, "outline.width", outline.width, mode, "number", opIndex);
      if (got.changed) {
        outline.width = got.value as number;
        changed = true;
      }
    }
    if ((on("outline") || on("outline.offset")) && outline.offset !== undefined) {
      const got = detachScalar(doc, node.id, "outline.offset", outline.offset, mode, "number", opIndex);
      if (got.changed) {
        outline.offset = got.value as number;
        changed = true;
      }
    }
    if (changed) props.outline = outline;
  }
  if ("filter" in node && node.filter?.blur !== undefined && (on("filter") || on("filter.blur"))) {
    const got = detachScalar(doc, node.id, "filter.blur", node.filter.blur, mode, "number", opIndex);
    if (got.changed) props.filter = { ...node.filter, blur: got.value as number };
  }
  if ("backdropFilter" in node && node.backdropFilter?.blur !== undefined && (on("backdropFilter") || on("backdropFilter.blur"))) {
    const got = detachScalar(doc, node.id, "backdropFilter.blur", node.backdropFilter.blur, mode, "number", opIndex);
    if (got.changed) props.backdropFilter = { ...node.backdropFilter, blur: got.value as number };
  }
  if (node.type === "frame" && node.layout && (on("layout") || on("layout.gap") || on("layout.padding"))) {
    const layout = { ...node.layout };
    let changed = false;
    if (on("layout") || on("layout.gap")) {
      const got = detachScalar(doc, node.id, "layout.gap", layout.gap, mode, "number", opIndex);
      if (got.changed) {
        layout.gap = got.value as number;
        changed = true;
      }
    }
    if (on("layout") || on("layout.padding")) {
      const padding = layout.padding;
      if (Array.isArray(padding)) {
        let padChanged = false;
        const next = padding.map((item, idx) => {
          const got = detachScalar(doc, node.id, `layout.padding.${idx}`, item, mode, "number", opIndex);
          padChanged = padChanged || got.changed;
          return got.value as number;
        });
        if (padChanged) {
          layout.padding = next as typeof layout.padding;
          changed = true;
        }
      } else {
        const got = detachScalar(doc, node.id, "layout.padding", padding, mode, "number", opIndex);
        if (got.changed) {
          layout.padding = got.value as number;
          changed = true;
        }
      }
    }
    if (changed) props.layout = layout;
  }
  return Object.keys(props).length ? props : undefined;
}

function nodeAt(doc: DocumentT, id: string | null | undefined): NodeT | undefined {
  if (id == null || id === "__proto__" || !Object.hasOwn(doc.nodes, id)) return undefined;
  return doc.nodes[id];
}

function expandedOpCount(op: ParsedOp): number {
  if ((op.op === "update" || op.op === "delete") && op.ids) return op.ids.length;
  return 1;
}

function recordOpTouched(
  draft: DocumentT,
  op: ParsedOp,
  i: number,
  touched: string[],
  restored: Set<string>,
  lastOpByNode: Map<string, number>,
): void {
  if (op.op === "update") {
    if (op.id !== undefined) {
      touched.push(op.id);
      lastOpByNode.set(op.id, i);
    }
    if (op.ids !== undefined) {
      for (const id of op.ids) {
        touched.push(id);
        lastOpByNode.set(id, i);
      }
    }
  } else if (op.op === "move" || op.op === "sprite_frames" || op.op === "convert_to_frame" || op.op === "convert_to_shape") {
    touched.push(op.id);
    lastOpByNode.set(op.id, i);
  } else if (op.op === "convert") {
    if (op.id !== undefined) {
      touched.push(op.id);
      lastOpByNode.set(op.id, i);
    }
    if (op.ids !== undefined) {
      for (const id of op.ids) {
        touched.push(id);
        lastOpByNode.set(id, i);
      }
    }
  } else if (op.op === "restore") {
    for (const n of op.nodes) {
      touched.push(n.id);
      restored.add(n.id);
      lastOpByNode.set(n.id, i);
    }
  } else if (op.op === "paint") {
    lastOpByNode.set(op.id, i);
    const layer = nodeAt(draft, op.id);
    if (layer?.parentId) touched.push(layer.parentId);
  } else if (op.op === "delete") {
    if (op.id !== undefined) lastOpByNode.set(op.id, i);
    if (op.ids !== undefined) for (const id of op.ids) lastOpByNode.set(id, i);
  }
}

function runPostTxChecks(
  doc: DocumentT,
  draft: DocumentT,
  inverse: Op[],
  touched: string[],
  created: string[],
  restored: Set<string>,
  lastOpByNode: Map<string, number>,
  last: number,
): void {
  checkPages(draft, last, lastOpByNode);
  applyConstraints(doc, draft);
  inverse.unshift(...fitGroups(draft));
  try {
    syncInstances(draft, { prev: doc, restored });
  } catch (e) {
    if (e instanceof InstanceError) {
      const idx = blameOpIndex(e.message, lastOpByNode, last);
      throw new OpError(e.message, idx, { code: "instance_error" });
    }
    throw e;
  }
  inverse.unshift(...fitGroups(draft));
  const lengthErr = lengthTokenError(draft);
  if (lengthErr) throw new OpError(lengthErr, blameOpIndex(lengthErr, lastOpByNode, last), { code: "token_error" });
  const webErr = webSemanticsError(draft);
  if (webErr) throw new OpError(webErr, blameOpIndex(webErr, lastOpByNode, last), { code: "web_semantics" });
  const nestErr = nestingError(doc, draft);
  if (nestErr) throw new OpError(nestErr, blameOpIndex(nestErr, lastOpByNode, last), { code: "nesting_limit" });
  const spriteErr = spriteError(draft, [...touched, ...created]);
  if (spriteErr) throw new OpError(spriteErr, blameOpIndex(spriteErr, lastOpByNode, last), { code: "sprite_error" });
  try {
    routeConnectors(draft);
  } catch (e) {
    if (e instanceof ConnectorError) {
      throw new OpError(e.message, blameOpIndex(e.message, lastOpByNode, last), { code: "connector_error" });
    }
    throw e;
  }
}

function toDetail(err: unknown, opIndex: number, opName?: string): OpErrorDetail {
  if (err instanceof OpError) {
    return err.details()[0]!;
  }
  const message = err instanceof Error ? err.message : String(err);
  return { opIndex, ...(opName ? { op: opName } : {}), code: "op_error", message };
}

export function applyOps(doc: DocumentT, ops: readonly Op[], opts?: ApplyOpsOptions): ApplyResult {
  const enforce = opts?.enforceLimits === true;
  const maxOps = enforce ? (opts?.maxOps && opts.maxOps > 0 ? opts.maxOps : MAX_OPS) : 0;
  const maxExpanded = enforce ? (opts?.maxExpandedOps && opts.maxExpandedOps > 0 ? opts.maxExpandedOps : MAX_EXPANDED_OPS) : 0;
  const maxCreated = enforce ? (opts?.maxCreatedNodes && opts.maxCreatedNodes > 0 ? opts.maxCreatedNodes : MAX_CREATED_NODES) : 0;
  const mode = opts?.mode ?? "atomic";
  if (maxOps > 0 && ops.length > maxOps) {
    throw new OpError(`too many operations: ${ops.length} (limit ${maxOps})`, 0, { code: "limit_exceeded" });
  }

  if (mode === "best_effort") {
    let cur = structuredClone(doc);
    const inverse: Op[] = [];
    const created: string[] = [];
    const deleted = new Set<string>();
    const touched: string[] = [];
    const restored = new Set<string>();
    const lastOpByNode = new Map<string, number>();
    let refs: Record<string, string> = {};
    let anyRef = false;
    const resolvedOps: Op[] = [];
    const failed: OpErrorDetail[] = [];
    let succeeded = 0;
    let expandedTotal = 0;
    let lastSucceededIdx = 0;

    for (let i = 0; i < ops.length; i++) {
      const raw = ops[i]!;
      const rawOpName = raw && typeof raw === "object" && "op" in raw && typeof raw.op === "string" ? raw.op : undefined;
      const parsed = Op.safeParse(raw);
      if (!parsed.success) {
        failed.push({ opIndex: i, ...(rawOpName ? { op: rawOpName } : {}), code: "invalid_op", message: `invalid operation: ${formatZod(parsed.error)}` });
        continue;
      }
      const op = parsed.data;
      expandedTotal += expandedOpCount(op);
      if (maxExpanded > 0 && expandedTotal > maxExpanded) {
        failed.push({ opIndex: i, op: op.op, code: "limit_exceeded", message: `too many expanded operations: ${expandedTotal} (limit ${maxExpanded})` });
        break;
      }
      const stepDoc = structuredClone(cur);
      const stepRefs = { ...refs };
      const stepDeleted = new Set(deleted);
      const stepCreated: string[] = [];
      const stepCtx: ApplyCtx = { created: [...created], refs: stepRefs, maxCreatedNodes: maxCreated, anyRef };
      const beforeCreatedLen = stepCtx.created.length;
      try {
        let stepInv: Op[] = [];
        let stepResolved: Op = op;
        let skipped = false;
        if (op.op === "delete" && op.id !== undefined && !isRefString(op.id)) {
          if (!stepDoc.nodes[op.id] && doc.nodes[op.id]?.type === "connector" && !stepDeleted.has(op.id)) {
            stepDeleted.add(op.id);
            skipped = true;
          } else {
            stepDeleted.add(op.id);
          }
        }
        if (!skipped) {
          const res = applyOne(stepDoc, op, i, stepCtx, doc, stepDeleted);
          stepInv = res.inverse;
          stepResolved = res.resolved;
        }
        for (let k = beforeCreatedLen; k < stepCtx.created.length; k++) {
          const cid = stepCtx.created[k]!;
          stepCreated.push(cid);
          lastOpByNode.set(cid, i);
        }
        cur = stepDoc;
        refs = stepCtx.refs;
        anyRef = stepCtx.anyRef;
        for (const d of stepDeleted) deleted.add(d);
        created.push(...stepCreated);
        inverse.unshift(...stepInv);
        resolvedOps.push(stepResolved);
        recordOpTouched(cur, Op.safeParse(stepResolved).success ? Op.parse(stepResolved) : op, i, touched, restored, lastOpByNode);
        succeeded++;
        lastSucceededIdx = i;
      } catch (e) {
        failed.push(toDetail(e, i, op.op));
      }
    }

    if (succeeded === 0 && failed.length > 0) {
      const first = failed[0]!;
      throw new OpError(first.message, first.opIndex, { ...first, errors: failed });
    }
    if (succeeded > 0) {
      runPostTxChecks(doc, cur, inverse, touched, created, restored, lastOpByNode, lastSucceededIdx);
    }
    return {
      doc: cur,
      inverse,
      created,
      ...(Object.keys(refs).length ? { refs } : {}),
      ...(anyRef ? { resolvedOps } : {}),
      failed,
      succeeded,
    };
  }

  // Atomic mode: pre-parse all ops to collect up to MAX_COLLECTED_ERRORS static schema errors in one pass
  const parsedOps: ParsedOp[] = new Array(ops.length);
  const schemaErrors: OpErrorDetail[] = [];
  let expandedTotal = 0;
  for (let i = 0; i < ops.length; i++) {
    const raw = ops[i]!;
    const parsed = Op.safeParse(raw);
    if (!parsed.success) {
      const rawOpName = raw && typeof raw === "object" && "op" in raw && typeof raw.op === "string" ? raw.op : undefined;
      schemaErrors.push({
        opIndex: i,
        ...(rawOpName ? { op: rawOpName } : {}),
        code: "invalid_op",
        message: `invalid operation: ${formatZod(parsed.error)}`,
      });
      if (schemaErrors.length >= MAX_COLLECTED_ERRORS) break;
      continue;
    }
    parsedOps[i] = parsed.data;
    expandedTotal += expandedOpCount(parsed.data);
  }
  if (schemaErrors.length > 0) {
    const first = schemaErrors[0]!;
    throw new OpError(first.message, first.opIndex, { ...first, errors: schemaErrors });
  }
  if (maxExpanded > 0 && expandedTotal > maxExpanded) {
    throw new OpError(`too many expanded operations: ${expandedTotal} (limit ${maxExpanded})`, 0, { code: "limit_exceeded" });
  }

  const draft = structuredClone(doc);
  const inverse: Op[] = [];
  const created: string[] = [];
  const deleted = new Set<string>();
  const touched: string[] = [];
  const restored = new Set<string>();
  const lastOpByNode = new Map<string, number>();
  const ctx: ApplyCtx = { created, refs: {}, maxCreatedNodes: maxCreated, anyRef: false };
  const resolvedOps: Op[] = [];

  for (let i = 0; i < parsedOps.length; i++) {
    const op = parsedOps[i]!;
    const beforeCreated = created.length;
    if (op.op === "delete" && op.id !== undefined && !isRefString(op.id)) {
      if (!draft.nodes[op.id] && doc.nodes[op.id]?.type === "connector" && !deleted.has(op.id)) {
        deleted.add(op.id);
        resolvedOps.push(op);
        continue;
      }
      deleted.add(op.id);
    }
    const res = applyOne(draft, op, i, ctx, doc, deleted);
    inverse.unshift(...res.inverse);
    resolvedOps.push(res.resolved);
    for (let k = beforeCreated; k < created.length; k++) {
      lastOpByNode.set(created[k]!, i);
    }
    recordOpTouched(draft, Op.safeParse(res.resolved).success ? Op.parse(res.resolved) : op, i, touched, restored, lastOpByNode);
  }
  if (ops.length) {
    runPostTxChecks(doc, draft, inverse, touched, created, restored, lastOpByNode, ops.length - 1);
  }
  return {
    doc: draft,
    inverse,
    created,
    ...(Object.keys(ctx.refs).length ? { refs: ctx.refs } : {}),
    ...(ctx.anyRef ? { resolvedOps } : {}),
  };
}

export function validateOps(doc: DocumentT, ops: readonly Op[]): { valid: true; result: ApplyResult } | { valid: false; errors: OpErrorDetail[] } {
  try {
    const result = applyOps(doc, ops, { dryRun: true });
    return { valid: true, result };
  } catch (e) {
    if (e instanceof OpError) return { valid: false, errors: e.details() };
    return { valid: false, errors: [{ opIndex: 0, code: "op_error", message: e instanceof Error ? e.message : String(e) }] };
  }
}

export function createDocument(name = defaultUntitledName(), id = newId()): DocumentT {
  return Document.parse({ format: "paprika/1", id, name });
}

export function parseDocument(input: unknown): DocumentT {
  const doc = Document.parse(input);
  const seen = new Set<string>();
  const check = (ids: string[], parentId: string | null, level: number) => {
    for (const id of ids) {
      if (level > MAX_NESTING) throw new Error(`inconsistent document: "${id}" is nested ${level} levels deep; the limit is ${MAX_NESTING} levels`);
      const n = doc.nodes[id];
      if (!n) throw new Error(`inconsistent document: "${id}" is referenced but missing`);
      if (seen.has(id)) throw new Error(`inconsistent document: "${id}" appears more than once`);
      if (n.parentId !== parentId) throw new Error(`inconsistent document: parentId of "${id}" differs`);
      seen.add(id);
      if (n.type === "page" && parentId !== null) throw new Error(`inconsistent document: page "${id}" outside the top level`);
      if (n.type === "sprite_layer" && doc.nodes[parentId ?? ""]?.type !== "sprite") throw new Error(`inconsistent document: ${LAYER_IN_SPRITE} ("${id}")`);
      if (n.type === "sprite") for (const c of n.children) if (doc.nodes[c] && doc.nodes[c]!.type !== "sprite_layer") throw new Error(`inconsistent document: sprite "${id}" only takes sprite_layer children (got ${doc.nodes[c]!.type} "${c}")`);
      check(treeChildren(n), id, level + 1);
    }
  };
  check(doc.rootIds, null, 1);
  const rootTypes = new Set(doc.rootIds.map((id) => doc.nodes[id]!.type === "page"));
  if (rootTypes.size > 1) throw new Error("inconsistent document: with pages, every top-level node must be a page");
  const orphans = Object.keys(doc.nodes).filter((id) => !seen.has(id));
  if (orphans.length) throw new Error(`inconsistent document: orphan nodes ${orphans.join(", ")}`);
  const webErr = webSemanticsError(doc);
  if (webErr) throw new Error(`inconsistent document: ${webErr}`);
  return doc;
}

export const MAX_NESTING = 64;

function nesting(doc: DocumentT): { max: number; first: string | null } {
  let max = 0;
  let first: string | null = null;
  const visit = (id: string, level: number) => {
    const n = doc.nodes[id];
    if (!n) return;
    if (level > max) max = level;
    if (level > MAX_NESTING && first === null) first = id;
    for (const c of treeChildren(n)) visit(c, level + 1);
  };
  for (const id of doc.rootIds) visit(id, 1);
  return { max, first };
}

export function nestingError(prev: DocumentT | null, doc: DocumentT): string | null {
  const { max, first } = nesting(doc);
  if (first === null || (prev && nesting(prev).max >= max)) return null;
  return `"${first}" would be nested ${MAX_NESTING + 1} levels deep; the limit is ${MAX_NESTING} levels (a top-level node is level 1). Ungroup wrapper groups or frames, or move the content to a shallower parent`;
}

function contourError(n: NodeT): string | null {
  if (n.type !== "frame") return null;
  if (n.contour === "path") {
    if (!n.contourPath) return `frame "${n.id}" has contour "path" but no contourPath {d, viewBox}`;
    if (typeof n.shadow === "string" || listShadows(n.shadow).length)
      return `frame "${n.id}" has contour "path": shadow is not supported on it yet; put a path with the same d behind the frame and give it the shadow`;
    if (nodeGradient(n)?.type === "conic" || (hasExplicitFills(n) && n.fills!.some((l) => l.kind === "gradient" && l.gradient.type === "conic")))
      return `frame "${n.id}" has contour "path": use a linear or radial gradient, a conic gradient is not supported on it yet`;
  }
  return null;
}

function webSemanticsError(doc: DocumentT): string | null {
  for (const n of Object.values(doc.nodes)) {
    const contourErr = contourError(n);
    if (contourErr) return contourErr;
    if (n.type === "frame" && (n.minWidth != null || n.maxWidth != null)) {
      if (!isRootFrame(doc, n)) return `minWidth and maxWidth are only valid on a root frame ("${n.id}")`;
      const mode = modeOf(doc, n);
      const minW = resolveLength(doc, n.minWidth, mode);
      const maxW = resolveLength(doc, n.maxWidth, mode);
      if (minW !== undefined && maxW !== undefined && minW > maxW)
        return `minWidth cannot be greater than maxWidth on "${n.id}"`;
    }
    if (n.type === "frame" && n.responsive?.length) {
      const mode = modeOf(doc, n);
      for (let i = 0; i < n.responsive.length; i++) {
        const r = n.responsive[i]!;
        const minW = resolveLength(doc, r.minWidth, mode);
        const maxW = resolveLength(doc, r.maxWidth, mode);
        if (minW !== undefined && maxW !== undefined && minW > maxW)
          return `responsive[${i}]: minWidth cannot be greater than maxWidth on "${n.id}"`;
      }
    }
    if (n.type === "image" && n.src.startsWith("$")) {
      const name = n.src.slice(1);
      if (!doc.assets || !Object.hasOwn(doc.assets, name))
        return `image "${n.id}" src "${n.src}" does not match an asset (set_assets)`;
    }
    if (n.type === "embed") {
      if (n.src.startsWith("$")) {
        const name = n.src.slice(1);
        if (!doc.assets || !Object.hasOwn(doc.assets, name))
          return `embed "${n.id}" src "${n.src}" does not match an asset (set_assets)`;
      }
      if (n.poster && n.poster.startsWith("$")) {
        const name = n.poster.slice(1);
        if (!doc.assets || !Object.hasOwn(doc.assets, name))
          return `embed "${n.id}" poster "${n.poster}" does not match an asset (set_assets)`;
      }
    }
  }
  return null;
}

function checkPages(doc: DocumentT, fallback: number, lastOpByNode?: ReadonlyMap<string, number>) {
  if (!doc.rootIds.some((id) => doc.nodes[id]?.type === "page")) return;
  const loose = doc.rootIds.filter((id) => doc.nodes[id]?.type !== "page");
  if (loose.length) {
    let idx = fallback;
    if (lastOpByNode) {
      for (const id of loose) {
        const hit = lastOpByNode.get(id);
        if (hit !== undefined) {
          idx = hit;
          break;
        }
      }
    }
    throw new OpError(
      `the document has pages, but ${loose.map((id) => `"${id}"`).join(", ")} is at the canvas level; move it to a page (parentId = the page id)`,
      idx,
      { nodeId: loose[0], code: "page_required" },
    );
  }
}


const EPS = 1e-3;

function fitGroups(doc: DocumentT): Op[] {
  const inverse: Op[] = [];
  const visit = (id: string) => {
    const n = doc.nodes[id];
    if (!isContainer(n)) return;
    n.children.forEach(visit);
    if (n.type === "group" && n.sourceId === undefined) fitGroup(doc, n, inverse);
  };
  doc.rootIds.forEach(visit);
  return inverse;
}

function fitGroup(doc: DocumentT, g: GroupNode, inverse: Op[]) {
  const kids = g.children.map((c) => doc.nodes[c]).filter(isScene).filter((k) => k.type !== "connector");
  if (!kids.length) return;
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const k of kids) {
    const b = localBox(k);
    minX = Math.min(minX, b.minX);
    minY = Math.min(minY, b.minY);
    maxX = Math.max(maxX, b.maxX);
    maxY = Math.max(maxY, b.maxY);
  }
  minX = round4(minX);
  minY = round4(minY);
  const w = round4(maxX - minX);
  const h = round4(maxY - minY);
  const shift = Math.abs(minX) >= EPS || Math.abs(minY) >= EPS;
  if (!shift && Math.abs(w - g.width) < EPS && Math.abs(h - g.height) < EPS) return;
  if (shift) {
    for (const k of kids) {
      inverse.push({ op: "update", id: k.id, props: { x: k.x, y: k.y } });
      k.x = round4(k.x - minX);
      k.y = round4(k.y - minY);
    }
    inverse.push({ op: "update", id: g.id, props: { x: g.x, y: g.y } });
    g.x = round4(g.x + minX);
    g.y = round4(g.y + minY);
  }
  g.width = w;
  g.height = h;
}
