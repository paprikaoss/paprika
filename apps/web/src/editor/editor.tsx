import { useEffect } from "react";
import { EditorLayout } from "@/components/frontends/editor-layout";
import { useLiveClient } from "@/data/live";
import type { LinkSearch, ReturnTo } from "@/lib/node-link";
import { RegionProfiler } from "@/perf";
import { readPersisted } from "@/lib/persist";
import { EditorProvider, initialEditorState, useEditor, useEditorStore, type EditorToolbarDock } from "./editor-store";
import { useOpenTabsActions } from "./open-tabs-store";
import { readNudgePreference } from "./nudge-preference";
import { readRatioLockPreference } from "./ratio-lock-preference";
import { readRendererMode, readRendererPreference } from "./renderer-preference";
import { readSnapPreference } from "./snap-preference";
import { EditorBoundary } from "./regions/boundary";
import { CodeComponents } from "./regions/code-components";
import { Export } from "./regions/export";
import { FileTabsRegion } from "./regions/file-tabs";
import { Fonts } from "./regions/fonts";
import { Header } from "./regions/header";
import { History } from "./regions/history";
import { Import } from "./regions/import";
import { LiveData } from "./regions/live-data";
import { LeftPanel } from "./regions/left-panel";
import { Notice } from "./regions/notice";
import { Pins } from "./regions/pins";
import { Present } from "./regions/present";
import { ReturnBar } from "./regions/return-bar";
import { RightPanel } from "./regions/right-panel";
import { ScriptPaneRegion } from "./regions/script-pane";
import { Stage } from "./regions/stage";
import { OpenLink } from "./use-node-link";
import { WorkspaceFonts } from "./use-workspace-fonts";

/**
 * The editor of one workspace. The route mounts it with `key={workspaceId}` once the document is in, so every
 * workspace gets its own editor state. Each region sits in a `RegionProfiler` and reads its own slices.
 */
export type EditorProps = {
  link?: LinkSearch;
  onLinkOpened?: () => void;
  /** Where "Back to" returns, when the editor was opened from another workspace ("Open in library"). */
  back?: ReturnTo | null;
  onBack?: () => void;
  onDismissBack?: () => void;
};

function EditorHeaderChrome() {
  const focusMode = useEditor((s) => s.focusMode);
  return (
    <div className={focusMode ? "hidden" : undefined}>
      <RegionProfiler id="file-tabs">
        <FileTabsRegion />
      </RegionProfiler>
      <RegionProfiler id="header">
        <Header />
      </RegionProfiler>
    </div>
  );
}

/** Keeps the current tab's session snapshot (page, designSystemOpen, zoom, selection) updated outside React so node deltas cause 0 renders. */
function TabSessionSync() {
  const client = useLiveClient();
  const editor = useEditorStore();
  const openTabs = useOpenTabsActions();
  useEffect(() => {
    let lastPageId = editor.state.pageId;
    const save = () => {
      const id = client.store.state.doc?.id;
      if (!id) return;
      const { pageId, designSystemOpen, zoom, selection } = editor.state;
      const pageChanged = pageId !== lastPageId;
      lastPageId = pageId;
      openTabs.saveSnapshot(id, {
        pageId,
        designSystemOpen,
        zoom,
        selection,
        ...(pageChanged ? { camera: null } : {}),
      });
    };
    const sub = editor.subscribe(save);
    return () => {
      sub.unsubscribe();
      save();
    };
  }, [client, editor, openTabs]);
  return null;
}

function EditorWorkspaceLayout() {
  const expandLeftRequest = useEditor((s) => s.leftSearchFocusSeq);
  const expandRightRequest = useEditor((s) => s.rightExpandSeq);
  const focusMode = useEditor((s) => s.focusMode);
  return (
    <EditorLayout
      storageKey="layout"
      expandLeftRequest={expandLeftRequest}
      expandRightRequest={expandRightRequest}
      hidePanels={focusMode}
      left={<LeftPanel />}
      center={
        <RegionProfiler id="stage">
          <Stage />
        </RegionProfiler>
      }
      right={<RightPanel />}
    />
  );
}

const readToolbarDock = (): EditorToolbarDock => {
  const raw = readPersisted("toolbar.dock");
  return raw === "top" || raw === "bottom" || raw === "left" || raw === "right" ? raw : "top";
};

export function Editor({ link, onLinkOpened, back, onBack, onDismissBack }: EditorProps = {}) {
  const client = useLiveClient();
  const openTabs = useOpenTabsActions();
  return (
    <EditorProvider
      initial={() => {
        const doc = client.store.state.doc;
        const hasLinkTarget = Boolean(link?.page || link?.node);
        const saved = !hasLinkTarget && doc ? openTabs.getSnapshot(doc.id) : null;
        const validPage = saved && saved.pageId !== null && doc?.nodes[saved.pageId]?.type === "page" ? saved.pageId : null;
        const validSelection = saved && doc ? saved.selection.filter((id) => Boolean(doc.nodes[id])) : [];
        return initialEditorState({
          ...(saved
            ? {
                pageId: validPage,
                designSystemOpen: saved.designSystemOpen,
                zoom: saved.zoom,
                selection: validSelection,
              }
            : {}),
          renderer: readRendererPreference(),
          rendererMode: readRendererMode(),
          toolbarDock: readToolbarDock(),
          snap: readSnapPreference(),
          ratioLocked: readRatioLockPreference(),
          nudge: readNudgePreference(),
        });
      }}
    >
      <TabSessionSync />
      <WorkspaceFonts />
      {link ? <OpenLink link={link} onOpened={onLinkOpened} /> : null}
      <EditorBoundary>
        <div data-workspace-route="editor" className="vt-open-target flex h-(--app-height,100dvh) min-h-0 flex-col bg-bg text-fg">
          <EditorHeaderChrome />
          {back && onBack ? (
            <RegionProfiler id="return">
              <ReturnBar back={back} onBack={onBack} onDismiss={onDismissBack} />
            </RegionProfiler>
          ) : null}
          <div className="min-h-0 flex-1">
            <EditorWorkspaceLayout />
          </div>
          <RegionProfiler id="history">
            <History />
          </RegionProfiler>
          <RegionProfiler id="pins">
            <Pins />
          </RegionProfiler>
          <RegionProfiler id="notice">
            <Notice />
          </RegionProfiler>
          <RegionProfiler id="export">
            <Export />
          </RegionProfiler>
          <RegionProfiler id="import">
            <Import />
          </RegionProfiler>
          <RegionProfiler id="live-data">
            <LiveData />
          </RegionProfiler>
          <RegionProfiler id="code-components">
            <CodeComponents />
          </RegionProfiler>
          <RegionProfiler id="script-pane">
            <ScriptPaneRegion />
          </RegionProfiler>
          <RegionProfiler id="fonts">
            <Fonts />
          </RegionProfiler>
          <Present />
        </div>
      </EditorBoundary>
    </EditorProvider>
  );
}

/** Names of the regions (the profiler ids). `agents` (the roster, inside the header) and `team` (the team tab of the right panel) mount only when there are agents or a team; `return` (the "Back to" bar) only when the editor was opened from another workspace. */
export const editorRegionIds = ["file-tabs", "header", "pages", "layers", "stage", "properties", "activity", "history", "pins", "chat", "verify", "agents", "team", "notice", "export", "import", "fonts", "return"] as const;
/** The regions that are always mounted once the editor is open. */
export const alwaysMountedRegionIds = editorRegionIds.filter((id) => id !== "agents" && id !== "team" && id !== "return");
