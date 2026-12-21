import {
  Node,
  isContainer,
  treeChildren,
  type ConnectorEnd,
  type Document,
  type FrameNode,
  type Node as NodeT,
  type SpriteNode,
} from "./schema.js";
import { round4 } from "./num.js";
import { modeOf, resolveLength } from "./style.js";

export type ComponentNode = FrameNode | SpriteNode;
export type InstanceNode = ComponentNode & { instanceOf: string };

export const COPY_OVERRIDES = ["fill", "color", "text", "src", "alt", "visible", "opacity", "runs"] as const;
export const ROOT_DERIVED = ["fill", "fills", "blendMode", "stroke", "radius", "shadow", "outline", "filter", "backdropFilter", "layout", "clip", "width", "height"] as const;
export const SPRITE_ROOT_DERIVED = [
  ...ROOT_DERIVED,
  "gridWidth",
  "gridHeight",
  "colorMode",
  "palette",
  "transparentIndex",
  "frames",
  "tags",
  "rig",
  "layerGroups",
  "slices",
  "tilesets",
] as const;

const COPY_SET = new Set<string>(COPY_OVERRIDES);
const ROOT_SET = new Set<string>(ROOT_DERIVED);
const SPRITE_ROOT_SET = new Set<string>(SPRITE_ROOT_DERIVED);

export function isComponent(n: NodeT | undefined): n is ComponentNode & { component: true } {
  return (n?.type === "frame" || n?.type === "sprite") && n.component === true;
}

export function isInstance(n: NodeT | undefined): n is InstanceNode {
  return (n?.type === "frame" || n?.type === "sprite") && typeof n.instanceOf === "string";
}

export function instanceOwner(doc: Document, id: string | null): InstanceNode | undefined {
  for (let cur = id; cur; cur = doc.nodes[cur]?.parentId ?? null) {
    const n = doc.nodes[cur];
    if (isInstance(n)) return n;
  }
  return undefined;
}

export function copyOwner(doc: Document, n: NodeT): InstanceNode | undefined {
  if (n.type === "page" || n.sourceId === undefined) return undefined;
  return instanceOwner(doc, n.parentId);
}

export function isCopyOverride(key: string): boolean {
  return COPY_SET.has(key);
}

export function isRootDerived(key: string, type?: NodeT["type"]): boolean {
  return type === "sprite" ? SPRITE_ROOT_SET.has(key) : ROOT_SET.has(key);
}

function formatIssues(err: { issues: { path: PropertyKey[]; message: string }[] }): string {
  return err.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
}

function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let k = 0; k < s.length; k++) h = Math.imul(h ^ s.charCodeAt(k), 16777619) >>> 0;
  return h;
}

export function copyId(instId: string, srcId: string): string {
  const a = fnv(`${instId}/${srcId}`).toString(36).padStart(7, "0");
  const b = fnv(`${srcId}/${instId}`).toString(36).padStart(7, "0");
  return `${instId.slice(0, 40)}-${a}${b}`;
}

function jsonEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function sourceValue(n: NodeT | undefined, key: string): unknown {
  const v = n ? (n as Record<string, unknown>)[key] : undefined;
  return v === undefined ? null : v;
}

export function setOverride(inst: ComponentNode, srcId: string, key: string, v: unknown, src: NodeT | undefined) {
  if (srcId === "__proto__" || key === "__proto__") return;
  const all = new Map(Object.entries(inst.overrides ?? {}));
  const ov = new Map(Object.entries(all.get(srcId) ?? {}));
  if (v === null || jsonEqual(v, sourceValue(src, key))) ov.delete(key);
  else ov.set(key, v);
  if (ov.size) all.set(srcId, Object.fromEntries(ov));
  else all.delete(srcId);
  if (all.size) inst.overrides = Object.fromEntries(all);
  else delete inst.overrides;
}

export function scaleGeometry(n: Record<string, unknown>, s: number, withPosition: boolean, doc?: Document, mode?: string) {
  if (s === 1) return;
  const sc = (v: unknown) => {
    if (typeof v === "number") return round4(v * s);
    if (doc && typeof v === "string" && v.startsWith("$")) {
      const r = resolveLength(doc, v, mode);
      if (r !== undefined) return round4(r * s);
    }
    return v;
  };
  if (n.type === "path" && !n.viewBox) {
    const w = typeof n.width === "number" ? n.width : doc ? resolveLength(doc, n.width as string | number | undefined, mode) : undefined;
    const h = typeof n.height === "number" ? n.height : doc ? resolveLength(doc, n.height as string | number | undefined, mode) : undefined;
    if (w !== undefined && h !== undefined) n.viewBox = [0, 0, w, h];
  }
  if (withPosition && n.type !== "sprite_layer") {
    n.x = sc(n.x);
    n.y = sc(n.y);
  }
  for (const k of ["width", "height", "radius", "letterSpacing", "fontSize"]) {
    if (!(k in n)) continue;
    const v = n[k];
    n[k] = k === "radius" && Array.isArray(v) ? v.map(sc) : sc(v);
  }
  if (Array.isArray(n.runs)) {
    n.runs = n.runs.map((item) => {
      if (!item || typeof item !== "object") return item;
      const run = { ...(item as Record<string, unknown>) };
      if ("fontSize" in run) run.fontSize = sc(run.fontSize);
      return run;
    });
  }
  const stroke = n.stroke as Record<string, unknown> | undefined;
  if (stroke) n.stroke = { ...stroke, width: sc(stroke.width) };
  const shadow = n.shadow as Record<string, unknown> | Record<string, unknown>[] | string | undefined;
  if (shadow && typeof shadow !== "string") {
    const scaleOne = (s: Record<string, unknown>) => ({ ...s, x: sc(s.x), y: sc(s.y), blur: sc(s.blur), spread: sc(s.spread) });
    n.shadow = Array.isArray(shadow) ? shadow.map(scaleOne) : scaleOne(shadow);
  }
  const outline = n.outline as Record<string, unknown> | undefined;
  if (outline) n.outline = { ...outline, width: sc(outline.width), ...( "offset" in outline ? { offset: sc(outline.offset) } : {}) };
  for (const key of ["filter", "backdropFilter"] as const) {
    const fx = n[key] as Record<string, unknown> | undefined;
    if (fx && "blur" in fx) n[key] = { ...fx, blur: sc(fx.blur) };
  }
  const layout = n.layout as Record<string, unknown> | undefined;
  if (layout)
    n.layout = { ...layout, gap: sc(layout.gap), padding: Array.isArray(layout.padding) ? layout.padding.map(sc) : sc(layout.padding) };
}

function copyEnd(e: ConnectorEnd, instId: string, inComp: ReadonlySet<string>, s: number): ConnectorEnd {
  const out = { ...e };
  if (out.nodeId !== undefined && inComp.has(out.nodeId)) out.nodeId = copyId(instId, out.nodeId);
  if (s !== 1) {
    if (out.x !== undefined) out.x = round4(out.x * s);
    if (out.y !== undefined) out.y = round4(out.y * s);
  }
  return out;
}

function descendants(doc: Document, id: string): string[] {
  const out: string[] = [];
  const walk = (nid: string) => {
    const n = doc.nodes[nid];
    for (const c of treeChildren(n)) {
      out.push(c);
      walk(c);
    }
  };
  walk(id);
  return out;
}

export class InstanceError extends Error {}

type PropDecl = { name: string; type: "text" | "boolean" | "variant"; default?: string | boolean; options?: string[] };
type BindSpec = { text?: string; visible?: string; variant?: Record<string, string | string[]> };

function propDecls(comp: FrameNode): PropDecl[] {
  return comp.componentProps ?? [];
}

function nodeBind(n: NodeT): BindSpec | undefined {
  return "bind" in n ? n.bind : undefined;
}

function nodeSlot(n: NodeT): string | undefined {
  return "slot" in n ? n.slot : undefined;
}

function nodeSource(n: NodeT | undefined): string | undefined {
  if (!n || n.type === "page") return undefined;
  return n.sourceId;
}

export function owningComponent(doc: Document, id: string): FrameNode | undefined {
  let cur = doc.nodes[id]?.parentId ?? null;
  while (cur) {
    const n = doc.nodes[cur];
    if (!n) return undefined;
    if (isInstance(n)) return undefined;
    if (n.type === "frame" && n.component) return n;
    cur = n.parentId;
  }
  return undefined;
}

function resolvedProps(comp: FrameNode, inst?: FrameNode): Record<string, string | boolean> {
  const given = new Map(Object.entries(inst?.propValues ?? {}));
  return Object.fromEntries(
    propDecls(comp).map((p): [string, string | boolean] => {
      const v = given.get(p.name);
      if (v !== undefined) return [p.name, v];
      if (p.default !== undefined) return [p.name, p.default];
      if (p.type === "boolean") return [p.name, false];
      if (p.type === "text") return [p.name, ""];
      return [p.name, p.options?.[0] ?? ""];
    }),
  );
}

function variantShows(bind: BindSpec | undefined, values: Record<string, string | boolean>): boolean {
  if (!bind?.variant) return true;
  for (const [k, want] of Object.entries(bind.variant)) {
    const v = values[k];
    if (!(Array.isArray(want) ? typeof v === "string" && want.includes(v) : v === want)) return false;
  }
  return true;
}

export function variantHidden(doc: Document, n: NodeT): boolean {
  const bind = nodeBind(n);
  if (!bind?.variant || nodeSource(n) !== undefined) return false;
  const comp = owningComponent(doc, n.id);
  if (!comp) return false;
  return !variantShows(bind, resolvedProps(comp));
}

function applyBind(n: Record<string, unknown>, bind: BindSpec | undefined, values: Record<string, string | boolean>) {
  if (!bind) return;
  if (bind.text && (n.type === "text" || n.type === "shape")) {
    const v = values[bind.text];
    if (typeof v === "string") n.text = v;
  }
  if (bind.visible) {
    const v = values[bind.visible];
    if (typeof v === "boolean") n.visible = v;
  }
}

function componentRefs(doc: Document, compId: string): string[] {
  const out: string[] = [];
  const walk = (id: string) => {
    const n = doc.nodes[id];
    if (!isContainer(n)) return;
    for (const c of n.children) {
      const ch = doc.nodes[c];
      if (!ch || nodeSource(ch)) continue;
      if (isInstance(ch)) out.push(ch.instanceOf);
      else walk(c);
    }
  };
  walk(compId);
  return out;
}

function checkCycles(doc: Document) {
  const comps = Object.values(doc.nodes).filter(isComponent);
  const edges = new Map<string, string[]>();
  for (const c of comps) edges.set(c.id, componentRefs(doc, c.id));
  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const dfs = (id: string) => {
    color.set(id, 1);
    stack.push(id);
    for (const next of edges.get(id) ?? []) {
      if (!edges.has(next)) continue;
      const state = color.get(next) ?? 0;
      if (state === 1) {
        const i = stack.indexOf(next);
        throw new InstanceError(`component cycle: ${[...stack.slice(i), next].map((s) => `"${s}"`).join(" → ")}`);
      }
      if (state === 0) dfs(next);
    }
    stack.pop();
    color.set(id, 2);
  };
  for (const c of comps) if ((color.get(c.id) ?? 0) === 0) dfs(c.id);
}

function definitionSlots(doc: Document, compId: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (id: string) => {
    const n = doc.nodes[id];
    if (!isContainer(n)) return;
    for (const c of n.children) {
      const ch = doc.nodes[c];
      if (!ch || nodeSource(ch)) continue;
      const slot = nodeSlot(ch);
      if (slot) {
        if (out.has(slot)) throw new InstanceError(`component "${compId}": duplicate slot "${slot}"`);
        out.set(slot, ch.id);
      }
      if (!isInstance(ch)) walk(c);
    }
  };
  walk(compId);
  return out;
}

function validatePropDecl(comp: FrameNode, p: PropDecl) {
  if (p.type === "text" && p.default !== undefined && typeof p.default !== "string")
    throw new InstanceError(`component "${comp.id}": text prop "${p.name}" default must be text`);
  if (p.type === "boolean" && p.default !== undefined && typeof p.default !== "boolean")
    throw new InstanceError(`component "${comp.id}": boolean prop "${p.name}" default must be boolean`);
  if (p.type === "variant") {
    if (!p.options?.length) throw new InstanceError(`component "${comp.id}": variant "${p.name}" needs options`);
    if (typeof p.default !== "string" || !p.options.includes(p.default))
      throw new InstanceError(`component "${comp.id}": variant "${p.name}" default "${String(p.default)}" is not an option`);
  }
}

function bindOutsideMessage(doc: Document, id: string): string {
  let inInstance: string | undefined;
  for (let cur = doc.nodes[id]?.parentId ?? null; cur; cur = doc.nodes[cur]?.parentId ?? null) {
    const a = doc.nodes[cur];
    if (a && isInstance(a)) {
      inInstance = a.id;
      break;
    }
  }
  const why = inInstance
    ? `it sits inside the instance "${inInstance}", and a bind belongs on the component's own nodes`
    : `none of its ancestors is a component`;
  return `"${id}" has a bind outside a component: ${why}; the frame that contains it must be a component (component: true, or create_component) when the transaction ends`;
}

function validateBind(comp: FrameNode, n: NodeT, byName: Map<string, PropDecl>) {
  const bind = nodeBind(n);
  if (!bind) return;
  if (bind.text) {
    const p = byName.get(bind.text);
    if (!p || p.type !== "text") throw new InstanceError(`component "${comp.id}": "${n.id}" binds text prop "${bind.text}", which is not a text prop`);
    if (n.type !== "text" && n.type !== "shape")
      throw new InstanceError(`component "${comp.id}": "${n.id}" binds text, but only text and shape nodes can`);
  }
  if (bind.visible) {
    const p = byName.get(bind.visible);
    if (!p || p.type !== "boolean")
      throw new InstanceError(`component "${comp.id}": "${n.id}" binds visible prop "${bind.visible}", which is not a boolean prop`);
  }
  for (const [k, want] of Object.entries(bind.variant ?? {})) {
    const p = byName.get(k);
    const list = Array.isArray(want) ? want : [want];
    const label = Array.isArray(want) ? `[${want.join(", ")}]` : want;
    if (!p || p.type !== "variant" || !list.every((w) => p.options?.includes(w)))
      throw new InstanceError(`component "${comp.id}": "${n.id}" variant bind "${k}=${label}" does not match a variant prop`);
  }
}

function insideOf(doc: Document, id: string, ancestor: string): boolean {
  for (let cur: string | null = id; cur; cur = doc.nodes[cur]?.parentId ?? null) if (cur === ancestor) return true;
  return false;
}

function subtreeHas(doc: Document, root: string, target: string): boolean {
  if (root === target) return true;
  const n = doc.nodes[root];
  if (!isContainer(n)) return false;
  return n.children.some((c) => subtreeHas(doc, c, target));
}

export function copyOverrideTarget(
  doc: Document,
  node: NodeT,
): { inst: InstanceNode; key: string } | undefined {
  const owner = copyOwner(doc, node);
  if (!owner || nodeSource(node) === undefined) return undefined;
  let key = nodeSource(node)!;
  let inst = owner;
  while (inst.sourceId) {
    key = `${inst.sourceId}/${key}`;
    const outer = copyOwner(doc, inst);
    if (!outer) return undefined;
    inst = outer;
  }
  return { inst, key };
}

export function overrideFields(node: NodeT): readonly string[] {
  if (node.type === "sprite_layer") return [];
  return node.type === "frame" && isInstance(node) ? [...COPY_OVERRIDES, "propValues", "slots"] : COPY_OVERRIDES;
}

function propMap(comp: FrameNode): Map<string, PropDecl> {
  const byName = new Map<string, PropDecl>();
  for (const p of propDecls(comp)) {
    if (byName.has(p.name)) throw new InstanceError(`component "${comp.id}": duplicate prop "${p.name}"`);
    validatePropDecl(comp, p);
    byName.set(p.name, p);
  }
  return byName;
}

/**
 * A slot reference to a node that no longer exists, kept from before this write, renders as an empty slot and is listed by
 * `lint_design` (`dangling-slot`), so it never blocks an unrelated write. A write that creates one is refused: deleting a node
 * a slot shows, or pointing a slot at a missing node. Undo (`restore`) brings back what was there, old references included.
 * Without `prev` (a whole-document check) every such reference is old.
 */
export type SlotCheck = { prev: Document; restored: ReadonlySet<string> };

function staleSlotRef(check: SlotCheck | undefined, inst: FrameNode, name: string, id: string): boolean {
  if (!check) return true;
  const before = check.prev.nodes[id];
  if (before && before.type !== "page") return false;
  if (check.restored.has(inst.id)) return true;
  const old = check.prev.nodes[inst.id];
  return old?.type === "frame" && (old.slots?.[name] ?? []).includes(id);
}

function validateInstanceValues(doc: Document, inst: FrameNode & { instanceOf: string }, comp: FrameNode, check?: SlotCheck) {
  const byName = propMap(comp);
  for (const [k, v] of Object.entries(inst.propValues ?? {})) {
    const p = byName.get(k);
    if (!p) throw new InstanceError(`instance "${inst.id}": unknown prop "${k}"`);
    if (p.type === "boolean" && typeof v !== "boolean") throw new InstanceError(`instance "${inst.id}": prop "${k}" expects a boolean`);
    if (p.type !== "boolean" && typeof v !== "string") throw new InstanceError(`instance "${inst.id}": prop "${k}" expects text`);
    if (p.type === "variant" && !p.options?.includes(v as string))
      throw new InstanceError(`instance "${inst.id}": prop "${k}" value "${String(v)}" is not an option`);
  }
  const slots = definitionSlots(doc, comp.id);
  for (const [name, ids] of Object.entries(inst.slots ?? {})) {
    if (!slots.has(name)) throw new InstanceError(`instance "${inst.id}": unknown slot "${name}"`);
    for (const id of ids) {
      const n = doc.nodes[id];
      if (!n || n.type === "page") {
        if (staleSlotRef(check, inst, name, id)) continue;
        throw new InstanceError(`instance "${inst.id}": slot "${name}" node "${id}" does not exist`);
      }
      if (insideOf(doc, id, inst.id) || subtreeHas(doc, id, inst.id))
        throw new InstanceError(`instance "${inst.id}": slot "${name}" node "${id}" is inside the instance`);
    }
  }
}

function mergeOverrideMaps(
  base: FrameNode["overrides"] | undefined,
  extra: Record<string, Record<string, unknown>>,
): FrameNode["overrides"] {
  const all = new Map(Object.entries(base ?? {}));
  for (const [k, v] of Object.entries(extra)) {
    const prev = new Map(Object.entries(all.get(k) ?? {}));
    for (const [fk, fv] of Object.entries(v)) prev.set(fk, fv);
    if (prev.size) all.set(k, Object.fromEntries(prev));
    else all.delete(k);
  }
  return all.size ? (Object.fromEntries(all) as FrameNode["overrides"]) : undefined;
}

function ownedBy(doc: Document, nodeId: string | null, instId: string): boolean {
  let cur = instanceOwner(doc, nodeId);
  while (cur) {
    if (cur.id === instId) return true;
    if (!cur.sourceId) return false;
    cur = instanceOwner(doc, cur.parentId);
  }
  return false;
}

export function syncInstances(doc: Document, check?: SlotCheck): void {
  const all = Object.values(doc.nodes);
  for (const n of all) {
    if (n.type === "page") continue;
    const isComp = isComponent(n);
    if (isComp && isInstance(n)) throw new InstanceError(`"${n.id}" is an instance and cannot be a component`);
    if (n.type === "frame" && n.componentProps && !n.component)
      throw new InstanceError(`"${n.id}" has componentProps but is not a component`);
    if (n.type === "frame" && n.propValues && !isInstance(n)) throw new InstanceError(`"${n.id}" has propValues but is not an instance`);
    if (n.type === "frame" && n.slots && !isInstance(n)) throw new InstanceError(`"${n.id}" has slots but is not an instance`);
    if (n.type === "frame" && n.component) {
      propMap(n);
      definitionSlots(doc, n.id);
    }
    if (isInstance(n) && nodeSource(n) === undefined) {
      const c = doc.nodes[n.instanceOf];
      if (!c) throw new InstanceError(`instance "${n.id}": component "${n.instanceOf}" does not exist`);
      if (!isComponent(c))
        throw new InstanceError(`instance "${n.id}": "${n.instanceOf}" is not a component (set component: true on a frame or sprite)`);
      if (n.type !== c.type)
        throw new InstanceError(`instance "${n.id}" is a ${n.type}, but component "${n.instanceOf}" is a ${c.type}`);
      if (n.type === "frame" && c.type === "frame") validateInstanceValues(doc, n, c, check);
    }
    if (nodeBind(n) && nodeSource(n) === undefined && !isComp) {
      const owner = owningComponent(doc, n.id);
      if (!owner) throw new InstanceError(bindOutsideMessage(doc, n.id));
      validateBind(owner, n, propMap(owner));
    }
    if (nodeSource(n) !== undefined && !copyOwner(doc, n))
      throw new InstanceError(`"${n.id}" has a sourceId outside an instance; sourceId is generated by instances`);
  }
  checkCycles(doc);
  for (const n of Object.values(doc.nodes)) if (isInstance(n) && doc.nodes[n.id] === n) buildInstance(doc, n);
}

function overrideAllowed(doc: Document, comp: ComponentNode, srcId: string, key: string): boolean {
  if (srcId === comp.id) return key === "fill";
  const leaf = srcId.includes("/") ? srcId.slice(srcId.lastIndexOf("/") + 1) : srcId;
  if (doc.nodes[leaf]?.type === "sprite_layer") return false;
  if (key === "propValues" || key === "slots") {
    const head = doc.nodes[srcId.split("/")[0] ?? ""];
    return head?.type === "frame" && isInstance(head);
  }
  return COPY_SET.has(key);
}

function materialize(doc: Document, inst: InstanceNode): { root: NodeT; nodes: NodeT[] } {
  const comp = doc.nodes[inst.instanceOf] as ComponentNode;
  const s = inst.scale ?? 1;
  const overrides = inst.overrides ?? {};
  const values = comp.type === "frame" && inst.type === "frame" ? resolvedProps(comp, inst) : {};
  for (const [srcId, ov] of Object.entries(overrides))
    for (const k of Object.keys(ov))
      if (!overrideAllowed(doc, comp, srcId, k))
        throw new InstanceError(
          `instance "${inst.id}": override "${k}" in "${srcId}" is not allowed (root: fill; copies: ${COPY_OVERRIDES.join(", ")}; instance path: propValues, slots)`,
        );

  const root: Record<string, unknown> = { ...inst };
  const src = comp as Record<string, unknown>;
  const derivedKeys = inst.type === "sprite" ? SPRITE_ROOT_DERIVED : ROOT_DERIVED;
  for (const k of derivedKeys) {
    if (k in src) root[k] = structuredClone(src[k]);
    else delete root[k];
  }
  const instMode = modeOf(doc, inst);
  scaleGeometry(root, s, false, doc, instMode);
  if (overrides[comp.id] && "fill" in overrides[comp.id]!) root.fill = overrides[comp.id]!.fill;
  const parsedRoot = Node.safeParse(root);
  if (!parsedRoot.success) throw new InstanceError(`instance "${inst.id}": invalid override on the root: ${formatIssues(parsedRoot.error)}`);

  const inComp = definitionIds(doc, comp.id);
  const want: NodeT[] = [];
  const claim = (id: string, srcId: string) => {
    const existing = doc.nodes[id];
    if (existing && (existing.type === "page" || nodeSource(existing) !== srcId || !ownedBy(doc, existing.parentId, inst.id)))
      throw new InstanceError(`instance "${inst.id}": the generated id "${id}" is already used by another node`);
  };
  const copy = (srcId: string, parentId: string, mode: string | undefined): string | undefined => {
    const srcNode = doc.nodes[srcId];
    if (!srcNode || nodeSource(srcNode)) return undefined;
    if (!variantShows(nodeBind(srcNode), values)) return undefined;
    const id = copyId(inst.id, srcId);
    claim(id, srcId);
    if (isInstance(srcNode)) return nest(srcNode, srcId, id, parentId);
    const curMode = srcNode.type === "frame" && srcNode.mode ? srcNode.mode : mode;
    const n = structuredClone(srcNode) as Record<string, unknown>;
    n.id = id;
    n.parentId = parentId;
    n.sourceId = srcId;
    delete n.component;
    delete n.componentProps;
    scaleGeometry(n, s, true, doc, curMode);
    if (n.type === "connector") {
      for (const k of ["from", "to"] as const) n[k] = copyEnd(n[k] as ConnectorEnd, inst.id, inComp, s);
      if (s !== 1 && n.control && typeof n.control === "object") {
        const ctl = n.control as { x: number; y: number };
        n.control = { x: round4(ctl.x * s), y: round4(ctl.y * s) };
      }
    }
    applyBind(n, nodeBind(srcNode), values);
    for (const [k, v] of Object.entries(overrides[srcId] ?? {})) n[k] = structuredClone(v);
    const slot = want.length;
    want.push(undefined as unknown as NodeT);
    const slotName = nodeSlot(srcNode);
    if (slotName && inst.type === "frame" && inst.slots && Object.hasOwn(inst.slots, slotName)) n.children = cloneSlot(srcId, id, inst.slots[slotName] ?? [], curMode);
    else if (isContainer(srcNode) || srcNode.type === "sprite") {
      const kids: string[] = [];
      for (const c of srcNode.children) {
        const cid = copy(c, id, curMode);
        if (cid) kids.push(cid);
      }
      n.children = kids;
    }
    const parsed = Node.safeParse(n);
    if (!parsed.success) throw new InstanceError(`instance "${inst.id}": invalid override on "${srcId}": ${formatIssues(parsed.error)}`);
    want[slot] = parsed.data;
    return id;
  };
  function nest(srcNode: InstanceNode, srcId: string, id: string, parentId: string): string {
    const n = structuredClone(srcNode) as Record<string, unknown>;
    n.id = id;
    n.parentId = parentId;
    n.sourceId = srcId;
    delete n.component;
    delete n.componentProps;
    const own = (overrides[srcId] ?? {}) as Record<string, unknown>;
    const prefix = `${srcId}/`;
    const nested: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(overrides)) if (k.startsWith(prefix)) nested[k.slice(prefix.length)] = v;
    let merged = mergeOverrideMaps(srcNode.overrides, nested);
    if ("fill" in own) merged = mergeOverrideMaps(merged, { [srcNode.instanceOf]: { fill: own.fill } });
    if (merged) n.overrides = merged;
    else delete n.overrides;
    applyBind(n, nodeBind(srcNode), values);
    for (const [k, v] of Object.entries(own)) {
      if (k === "fill") continue;
      if (((k === "propValues" || k === "slots") && srcNode.type === "frame") || COPY_SET.has(k)) n[k] = structuredClone(v);
    }
    const inner = typeof n.scale === "number" ? n.scale : 1;
    const eff = round4(inner * s);
    if (eff !== 1) n.scale = eff;
    else delete n.scale;
    if (s !== 1) {
      n.x = round4(Number(n.x) * s);
      n.y = round4(Number(n.y) * s);
    }
    n.children = [];
    const shell = Node.safeParse(n);
    if (!shell.success) throw new InstanceError(`instance "${inst.id}": invalid override on "${srcId}": ${formatIssues(shell.error)}`);
    const shellNode = shell.data;
    if (!isInstance(shellNode))
      throw new InstanceError(`instance "${inst.id}": invalid override on "${srcId}": not an instance`);
    const innerTree = materialize(doc, shellNode);
    want.push(innerTree.root, ...innerTree.nodes);
    return innerTree.root.id;
  }
  function cloneSlot(slotFrameId: string, parentId: string, ids: readonly string[], mode: string | undefined): string[] {
    const map = new Map<string, string>();
    const index = (nid: string) => {
      const node = doc.nodes[nid];
      if (!node || node.type === "page") return;
      map.set(nid, copyId(inst.id, `${slotFrameId}/${nid}`));
      if ((isContainer(node) || node.type === "sprite") && !isInstance(node)) for (const c of node.children) index(c);
    };
    for (const id of ids) index(id);
    const walk = (nid: string, parent: string, walkMode: string | undefined): string => {
      const srcNode = doc.nodes[nid];
      if (!srcNode || srcNode.type === "page") throw new InstanceError(`instance "${inst.id}": slot node "${nid}" does not exist`);
      const path = `${slotFrameId}/${nid}`;
      const id = map.get(nid)!;
      claim(id, path);
      if (isInstance(srcNode)) return nest(srcNode, path, id, parent);
      const curMode = srcNode.type === "frame" && srcNode.mode ? srcNode.mode : walkMode;
      const n = structuredClone(srcNode) as Record<string, unknown>;
      n.id = id;
      n.parentId = parent;
      n.sourceId = path;
      delete n.component;
      delete n.componentProps;
      scaleGeometry(n, s, true, doc, curMode);
      if (n.type === "connector") {
        for (const k of ["from", "to"] as const) {
          const end = { ...(n[k] as ConnectorEnd) };
          if (end.nodeId && map.has(end.nodeId)) end.nodeId = map.get(end.nodeId);
          if (s !== 1) {
            if (end.x !== undefined) end.x = round4(end.x * s);
            if (end.y !== undefined) end.y = round4(end.y * s);
          }
          n[k] = end;
        }
        if (s !== 1 && n.control && typeof n.control === "object") {
          const ctl = n.control as { x: number; y: number };
          n.control = { x: round4(ctl.x * s), y: round4(ctl.y * s) };
        }
      }
      for (const [k, v] of Object.entries(overrides[path] ?? {})) n[k] = structuredClone(v);
      const slot = want.length;
      want.push(undefined as unknown as NodeT);
      if (isContainer(srcNode) || srcNode.type === "sprite") n.children = srcNode.children.map((c) => walk(c, id, curMode));
      const parsed = Node.safeParse(n);
      if (!parsed.success) throw new InstanceError(`instance "${inst.id}": invalid override on "${path}": ${formatIssues(parsed.error)}`);
      want[slot] = parsed.data;
      return id;
    };
    return ids.filter((id) => doc.nodes[id] && doc.nodes[id].type !== "page").map((id) => walk(id, parentId, mode));
  }
  const children: string[] = [];
  for (const c of comp.children) {
    const cid = copy(c, inst.id, instMode);
    if (cid) children.push(cid);
  }
  const nextRoot = { ...parsedRoot.data, children } as NodeT;
  return { root: nextRoot, nodes: want };
}

function definitionIds(doc: Document, compId: string): Set<string> {
  const out = new Set<string>();
  const walk = (id: string) => {
    const n = doc.nodes[id];
    for (const c of treeChildren(n)) {
      const ch = doc.nodes[c];
      if (!ch || nodeSource(ch)) continue;
      out.add(c);
      if (!isInstance(ch)) walk(c);
    }
  };
  walk(compId);
  return out;
}

function buildInstance(doc: Document, inst: InstanceNode) {
  const { root, nodes } = materialize(doc, inst);
  const old = descendants(doc, inst.id);
  const same =
    jsonEqual(root, inst) && old.length === nodes.length && nodes.every((n, k) => old[k] === n.id && jsonEqual(doc.nodes[n.id], n));
  if (same) return;
  const keep = new Set(nodes.map((n) => n.id));
  for (const id of old) if (!keep.has(id)) delete doc.nodes[id];
  doc.nodes[inst.id] = root;
  for (const n of nodes) doc.nodes[n.id] = n;
}

export function detachOps(doc: Document, ids: readonly string[]): { op: "update"; id: string; props: Record<string, unknown> }[] {
  if (!ids.length) throw new Error("pass at least one instance id");
  const ops: { op: "update"; id: string; props: Record<string, unknown> }[] = [];
  for (const id of new Set(ids)) {
    const n = doc.nodes[id];
    if (!n) throw new Error(`node "${id}" does not exist`);
    if (!isInstance(n)) throw new Error(`node "${id}" is not an instance (a frame or sprite with instanceOf)`);
    const rootProps: Record<string, unknown> =
      n.type === "frame"
        ? { instanceOf: null, scale: null, overrides: null, propValues: null, slots: null }
        : { instanceOf: null, scale: null, overrides: null };
    ops.push({ op: "update", id, props: rootProps });
    for (const d of descendants(doc, id)) {
      const dn = doc.nodes[d];
      ops.push({ op: "update", id: d, props: { sourceId: null, ...(dn && nodeBind(dn) ? { bind: null } : {}) } });
    }
  }
  return ops;
}
