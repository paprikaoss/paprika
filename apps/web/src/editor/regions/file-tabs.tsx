import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toFileTabEntries, toSwitcherEntries } from "@/adapters/file-tabs";
import { FileTabs } from "@/components/frontends/file-tabs";
import { useLive, useLiveEvent } from "@/data/live";
import { useLibraries } from "@/data/queries/libraries";
import { refreshWorkspaces, useWorkspaces } from "@/data/queries/workspaces";
import { useEditor } from "../editor-store";
import { useOpenTabsActions, useOpenTabsIds } from "../open-tabs-store";
import { standsAside } from "../shortcuts";

const isTypingField = (target: EventTarget | null) =>
  target instanceof HTMLInputElement ||
  target instanceof HTMLTextAreaElement ||
  target instanceof HTMLSelectElement ||
  (target instanceof HTMLElement && target.isContentEditable);

/**
 * Open-file tab strip mounted above `EditorHeader`.
 * Subscribes only to the active document id/name, library flag, and `openIds` so canvas node deltas trigger 0 commits.
 */
export function FileTabsRegion() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const activeId = useLive((s) => s.doc?.id ?? null);
  const activeName = useLive((s) => s.doc?.name ?? "");
  const activeIsLibrary = useEditor((s) => s.library);
  const openIds = useOpenTabsIds();
  const openTabs = useOpenTabsActions();
  const [switcherOpen, setSwitcherOpen] = useState(false);

  useEffect(() => {
    if (activeId) openTabs.ensureOpen(activeId);
  }, [activeId, openTabs]);

  const needList = switcherOpen || openIds.length > 1;
  const workspacesQuery = useWorkspaces(needList);
  const librariesQuery = useLibraries(needList);

  useEffect(() => {
    if (!workspacesQuery.data || !librariesQuery.data) return;
    const validIds = new Set<string>();
    for (const w of workspacesQuery.data.workspaces) {
      if (!w.archived && !w.error) validIds.add(w.id);
    }
    for (const l of librariesQuery.data) {
      if (!l.archived) validIds.add(l.id);
    }
    openTabs.prune(validIds, activeId);
  }, [workspacesQuery.data, librariesQuery.data, openTabs, activeId]);

  useLiveEvent((event) => {
    if (event.type !== "workspaceOp") return;
    if (event.op.op === "delete") {
      // If the active workspace is deleted, `useWorkspaceView` navigates back to `/`; clear it from the strip without double navigation.
      openTabs.close(event.op.workspaceId, null);
    }
    if (needList) void refreshWorkspaces(queryClient);
  });

  const tabs = useMemo(
    () =>
      toFileTabEntries({
        openIds,
        activeId,
        activeName,
        activeIsLibrary,
        workspaces: workspacesQuery.data?.workspaces,
        libraries: librariesQuery.data,
      }),
    [openIds, activeId, activeName, activeIsLibrary, workspacesQuery.data?.workspaces, librariesQuery.data],
  );

  const switcher = useMemo(
    () => toSwitcherEntries(openIds, workspacesQuery.data?.workspaces, librariesQuery.data),
    [openIds, workspacesQuery.data?.workspaces, librariesQuery.data],
  );

  const onSelect = useCallback(
    (id: string) => {
      if (id === activeId) return;
      void navigate({ to: "/w/$workspaceId", params: { workspaceId: id } });
    },
    [activeId, navigate],
  );

  const onOpen = useCallback(
    (id: string) => {
      openTabs.ensureOpen(id);
      if (id === activeId) return;
      void navigate({ to: "/w/$workspaceId", params: { workspaceId: id } });
    },
    [activeId, navigate, openTabs],
  );

  const onClose = useCallback(
    (id: string) => {
      const next = openTabs.close(id, activeId);
      if (id !== activeId) return;
      if (next) void navigate({ to: "/w/$workspaceId", params: { workspaceId: next } });
      else void navigate({ to: "/" });
    },
    [activeId, navigate, openTabs],
  );

  const onHome = useCallback(() => {
    void navigate({ to: "/" });
  }, [navigate]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (standsAside(event, "app") || isTypingField(event.target)) return;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.shiftKey && !event.altKey) {
        const isPrev = event.code === "BracketLeft" || event.key === "[" || event.key === "{";
        const isNext = event.code === "BracketRight" || event.key === "]" || event.key === "}";
        if ((isPrev || isNext) && tabs.length > 1) {
          event.preventDefault();
          const currentIdx = Math.max(0, tabs.findIndex((t) => t.id === activeId));
          const delta = isPrev ? -1 : 1;
          const target = tabs[(currentIdx + delta + tabs.length) % tabs.length];
          if (target) onSelect(target.id);
        }
        return;
      }
      if (event.altKey && !mod && !event.shiftKey && (event.code === "KeyW" || event.key.toLowerCase() === "w")) {
        if (!activeId) return;
        event.preventDefault();
        onClose(activeId);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [tabs, activeId, onSelect, onClose]);

  return (
    <FileTabs
      tabs={tabs}
      activeId={activeId}
      workspaces={switcher.workspaces}
      libraries={switcher.libraries}
      loadingSwitcher={switcherOpen && (workspacesQuery.isPending || librariesQuery.isPending)}
      switcherOpen={switcherOpen}
      onSwitcherOpenChange={setSwitcherOpen}
      onSelect={onSelect}
      onClose={onClose}
      onOpen={onOpen}
      onHome={onHome}
    />
  );
}
