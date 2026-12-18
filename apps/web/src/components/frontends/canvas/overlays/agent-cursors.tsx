import { isRootFrame, type Document } from "@paprika/core";
import { Code2, Eye, Pencil } from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toneSurface, type AgentColor } from "@/components/ui/agent-tone";
import { Cursor } from "@/components/ui/cursor";
import { useCollab, type CanvasAgent } from "../collab";
import { useCanvasState } from "../region";
import { useCanvasRuntime } from "../runtime";
import type { Box } from "../types";
import { ring } from "./stroke";
import { useDocVersion } from "./use-doc-version";
import { useFontsLoaded, visibleBox } from "./visible-box";

/** The outlines of one agent's nodes drawn at most; an agent that touches thousands of nodes is shown by the first of them. */
export const MAX_OUTLINES = 60;

const toneVar: Record<AgentColor, string> = { "agent-1": "var(--color-agent-1)", "agent-2": "var(--color-agent-2)", "agent-3": "var(--color-agent-3)", "agent-4": "var(--color-agent-4)" };
const cornerGap = 12;

/** The frame an agent is working in: the root frame above a node (or the outermost frame when none is a root). */
export function topFrameId(doc: Document, nodeId: string): string | undefined {
  let current = doc.nodes[nodeId];
  let frame: string | undefined;
  const seen = new Set<string>();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    if (current.type === "frame") {
      frame = current.id;
      if (isRootFrame(doc, current)) return current.id;
    }
    current = current.parentId ? doc.nodes[current.parentId] : undefined;
  }
  return frame;
}

type Measured = { outlines: Box[]; frame: Box | null };

const union = (boxes: readonly Box[]): Box => {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const b of boxes) {
    left = Math.min(left, b.x);
    top = Math.min(top, b.y);
    right = Math.max(right, b.x + b.width);
    bottom = Math.max(bottom, b.y + b.height);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
};

type Refs = {
  outlines: HTMLElement[];
  cursor: HTMLElement | null;
  tag: HTMLElement | null;
  frame: HTMLElement | null;
};

/**
 * The layer above sets `--view-x` and `--view-y` on every pan frame. Nothing here reads them (only `--view-zoom`), but a changed custom
 * property restyles everything below it: a fixed value here stops the pan from reaching the marks of every agent.
 */
const noPan = { "--view-x": "0px", "--view-y": "0px" } as React.CSSProperties;
const scaled = { transformOrigin: "0 0", scale: "calc(1 / var(--view-zoom))" } as const;

function activeFrameId(doc: Document, agent: CanvasAgent): string | null {
  if (agent.activity !== "writing" || agent.idle) return null;
  for (const id of agent.nodes) {
    const top = topFrameId(doc, id);
    if (top) return top;
  }
  return null;
}

/** One agent: a box around each node it touches, its cursor at the corner of them, a tag above, and the frame it is writing in. Placed by the parent. */
const AgentMark = memo(function AgentMark({
  agent,
  refs,
  working,
  target,
  frameId,
  codeLabel,
  onInspectCode,
}: {
  agent: CanvasAgent;
  refs: (id: string) => Refs;
  working: string;
  target: string;
  frameId: string | null;
  codeLabel: string;
  onInspectCode?: (frameId: string) => void;
}) {
  const mine = refs(agent.id);
  const writing = agent.activity === "writing" && !agent.idle;
  const nodes = agent.nodes.length > MAX_OUTLINES ? agent.nodes.slice(0, MAX_OUTLINES) : agent.nodes;
  const Icon = agent.activity === "writing" ? Pencil : Eye;
  return (
    <div data-testid="agent-cursor" data-agent={agent.id} data-activity={agent.activity} data-idle={agent.idle ? "" : undefined} className={`transition-opacity duration-600 ease-[ease] ${agent.idle ? "opacity-45" : ""}`}>
      {writing ? (
        <div data-testid="agent-working" ref={(el) => void (mine.frame = el)} className="absolute hidden">
          <div aria-hidden="true" className="absolute inset-0 rounded-xs" style={ring(2, toneVar[agent.tone])} />
          <div
            className="absolute top-0 left-1/2 flex items-center gap-1.5"
            style={{ transformOrigin: "50% 100%", transform: "translate(-50%, calc(-100% - 4px)) scale(calc(1 / var(--view-zoom)))" }}
          >
            <span className={`rounded-md px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap ${toneSurface[agent.tone]}`}>
              {working}
            </span>
            {frameId && onInspectCode ? (
              <button
                type="button"
                data-testid="build-code-button"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  onInspectCode(frameId);
                }}
                className="pointer-events-auto inline-flex cursor-pointer items-center gap-1 rounded-md border border-select bg-panel px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-fg shadow-xs transition-colors hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-select"
              >
                <Code2 aria-hidden="true" className="size-3" />
                {codeLabel}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {nodes.map((id, i) => (
        <div
          key={id}
          ref={(el) => {
            if (el) mine.outlines[i] = el;
          }}
          aria-hidden="true"
          data-agent-box={id}
          className="absolute box-border hidden rounded-xs transition-[left,top,width,height] duration-450 ease-out motion-reduce:transition-none"
          style={ring(1.5, toneVar[agent.tone])}
        />
      ))}
      {!agent.idle ? (
        <div aria-hidden="true" ref={(el) => void (mine.tag = el)} data-testid="agent-frame-state" data-activity={agent.activity} className="absolute hidden" style={scaled}>
          <span className={`inline-flex -translate-y-full items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${toneSurface[agent.tone]}`}>
            <Icon aria-hidden="true" className="size-3" />
            {agent.name} {agent.tool}
          </span>
        </div>
      ) : null}
      <div aria-hidden="true" ref={(el) => void (mine.cursor = el)} className="absolute top-0 left-0 hidden transition-[translate] duration-550 ease-out motion-reduce:transition-none" style={scaled}>
        <Cursor tone={agent.tone} label={target ? `${agent.name} · ${agent.verb} ${target}` : `${agent.name} · ${agent.verb}`} />
      </div>
    </div>
  );
});

/** The name of what an agent is working on (the first node it touches), for the label of its cursor. */
const targetName = (doc: Document, agent: CanvasAgent) => {
  const node = agent.nodes.length > 0 ? doc.nodes[agent.nodes[0]!] : undefined;
  return node && node.type !== "page" ? node.name : "";
};

const show = (el: HTMLElement | null, on: boolean) => {
  if (el) el.style.display = on ? "block" : "none";
};

function AgentCursorsActive({ agents }: { agents: readonly CanvasAgent[] }) {
  const { t } = useTranslation();
  const rt = useCanvasRuntime();
  const working = useCollab(rt.collab, (c) => c.working);
  const docVersion = useDocVersion();
  const preview = useCanvasState((s) => s.preview);
  const all = useRef(new Map<string, Refs>());
  const refs = useCallback((id: string) => {
    let entry = all.current.get(id);
    if (!entry) all.current.set(id, (entry = { outlines: [], cursor: null, tag: null, frame: null }));
    return entry;
  }, []);

  // What was read last for each agent, with what it was read for: a flush of presence measures the agents that changed (or came), and
  // only a new document or preview (a node may have moved or grown) measures them all again.
  const known = useRef(new Map<string, { key: string; measured: Measured }>());
  const seenDoc = useRef(-1);
  const seenPreview = useRef<unknown>(null);
  const seenZoom = useRef(Number.NaN);

  const place = useCallback(
    (force = false) => {
      if (!rt.viewport()) return;
      const doc = rt.doc();
      const live = new Set(agents.map((agent) => agent.id));
      for (const id of [...all.current.keys()]) if (!live.has(id)) all.current.delete(id);
      for (const id of [...known.current.keys()]) if (!live.has(id)) known.current.delete(id);
      const moved = force || seenDoc.current !== docVersion || seenPreview.current !== preview;
      seenDoc.current = docVersion;
      seenPreview.current = preview;
      // Read every box first, write after (one layout). Share measured ancestor boxes across the pass.
      const cache = new Map<string, Box | null>();
      const fresh = new Set<string>();
      for (const agent of agents) {
        const key = `${agent.activity}|${agent.idle}|${agent.nodes.join(",")}`;
        const have = known.current.get(agent.id);
        if (have && have.key === key && !moved) continue;
        const outlines: Box[] = [];
        for (const id of agent.nodes.length > MAX_OUTLINES ? agent.nodes.slice(0, MAX_OUTLINES) : agent.nodes) {
          const box = visibleBox(rt, id, cache);
          outlines.push(box ?? { x: Number.NaN, y: Number.NaN, width: 0, height: 0 });
        }
        let frame: Box | null = null;
        if (agent.activity === "writing" && !agent.idle) {
          for (const id of agent.nodes) {
            const top = topFrameId(doc, id);
            if (!top) continue;
            const box = visibleBox(rt, top, cache);
            if (box) {
              frame = box;
              break;
            }
          }
        }
        known.current.set(agent.id, { key, measured: { outlines, frame } });
        fresh.add(agent.id);
      }
      const stacked = new Map<string, number>();
      const zoom = rt.view.get().zoom;
      seenZoom.current = zoom;
      for (const agent of agents) {
        const mine = all.current.get(agent.id);
        const m = known.current.get(agent.id)?.measured;
        if (!mine || !m) continue;
        const present = m.outlines.filter((b) => !Number.isNaN(b.x));
        // The elements of an agent that did not change are as they were left: only the stack (who shares a spot) is worked out again for all.
        if (fresh.has(agent.id)) {
          m.outlines.forEach((b, i) => {
            const el = mine.outlines[i];
            if (!el) return;
            const ok = !Number.isNaN(b.x);
            show(el, ok);
            if (ok) Object.assign(el.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.width}px`, height: `${b.height}px` });
          });
          show(mine.cursor, present.length > 0);
          show(mine.tag, present.length > 0);
          if (mine.frame) {
            show(mine.frame, !!m.frame);
            if (m.frame) Object.assign(mine.frame.style, { left: `${m.frame.x}px`, top: `${m.frame.y}px`, width: `${m.frame.width}px`, height: `${m.frame.height}px` });
          }
        }
        if (present.length === 0) continue;
        const box = union(present);
        const key = `${Math.round(box.x)},${Math.round(box.y)},${Math.round(box.width)},${Math.round(box.height)}`;
        const stack = stacked.get(key) ?? 0;
        stacked.set(key, stack + 1);
        const tipX = box.x + box.width - Math.min(cornerGap / zoom, box.width / 4) + (stack * 10) / zoom;
        const tipY = box.y + box.height - Math.min(cornerGap / zoom, box.height / 4) + (stack * 24) / zoom;
        const cursorAt = `${tipX}px ${tipY}px`;
        const tagAt = `${box.x}px ${box.y - (stack * 18) / zoom - 4 / zoom}px`;
        if (mine.cursor && mine.cursor.style.translate !== cursorAt) mine.cursor.style.translate = cursorAt;
        if (mine.tag && mine.tag.style.translate !== tagAt) mine.tag.style.translate = tagAt;
      }
    },
    [rt, agents, docVersion, preview],
  );

  useLayoutEffect(() => place(false), [place]);
  // The viewport (and initial camera fit) attaches after children's first layout pass: re-measure once after mount if needed.
  useEffect(() => {
    if (seenDoc.current === -1 || seenZoom.current !== rt.view.get().zoom) place(true);
  }, [place, rt]);
  useFontsLoaded(() => place(true), true);

  const doc = rt.doc();
  const codeLabel = t("frontends.canvas.buildReplay.code");
  const onInspectCode = rt.inspectBuildCode;
  return (
    <div data-testid="agent-layer" style={noPan}>
      {agents.map((agent) => (
        <AgentMark
          key={agent.id}
          agent={agent}
          refs={refs}
          working={working}
          target={targetName(doc, agent)}
          frameId={activeFrameId(doc, agent)}
          codeLabel={codeLabel}
          onInspectCode={onInspectCode}
        />
      ))}
    </div>
  );
}

/**
 * Who is working where. For each agent: the boxes of the nodes it touches that are on this page, its cursor at their corner (agents on
 * the same spot stack), the tag above, and the frame it is writing in. Everything is measured after a commit that painted
 * something and written to the elements; a presence heartbeat renders nothing, and a node never re-renders for an agent.
 */
export function AgentCursors() {
  const rt = useCanvasRuntime();
  const agents = useCollab(rt.collab, (c) => c.agents);
  if (agents.length === 0) return null;
  return <AgentCursorsActive agents={agents} />;
}
