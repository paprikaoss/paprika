import { runPaprikaScript } from "@paprika/core";
import { useFormatForDisplay } from "@tanstack/react-hotkeys";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { resolvePageId } from "@/adapters/pages";
import { ScriptPane, type ScriptExecutionOutcome } from "@/components/frontends/script-pane";
import { FloatingPanel, type FloatingPosition } from "@/components/ui/floating-panel";
import { useLiveActions, useLiveClient } from "@/data/live";
import { listLocalPlugins, readLocalPlugin } from "@/data/plugins";
import { showStatusToast } from "@/lib/notify";
import { jsonCodec } from "@/lib/persist";
import { usePersistedState } from "@/lib/use-persisted-state";
import { useEditor, useEditorActions, useEditorStore } from "../editor-store";

const isFloatingPosition = (value: unknown): value is FloatingPosition =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as FloatingPosition).x === "number" &&
  Number.isFinite((value as FloatingPosition).x) &&
  typeof (value as FloatingPosition).y === "number" &&
  Number.isFinite((value as FloatingPosition).y);

const floatingPositionCodec = jsonCodec<FloatingPosition | null>((value): value is FloatingPosition | null => value === null || isFloatingPosition(value));

function ScriptPaneContainer() {
  const { t } = useTranslation();
  const client = useLiveClient();
  const editor = useEditorStore();
  const { apply } = useLiveActions();
  const { closeDialog } = useEditorActions();
  const selectionCount = useEditor((s) => s.selection.length);
  const format = useFormatForDisplay();
  const shortcut = useMemo(() => format("Mod+Shift+J", { parts: true }), [format]);
  const [position, setPosition] = usePersistedState<FloatingPosition | null>("scriptPane.position", null, floatingPositionCodec);
  const onResetPosition = useCallback(() => setPosition(null), [setPosition]);
  const onClose = useCallback(() => closeDialog("scripts"), [closeDialog]);

  const onRunScript = useCallback(
    async (source: string, mode: "dry-run" | "apply"): Promise<ScriptExecutionOutcome> => {
      const doc = client.store.state.doc;
      if (!doc) {
        return {
          mode,
          applied: false,
          result: {
            ok: false,
            ops: [],
            logs: [],
            error: t("frontends.scriptPane.unknownError"),
            steps: 0,
            durationMs: 0,
            summary: { created: 0, updated: 0, deleted: 0, other: 0 },
          },
        };
      }
      const pageId = resolvePageId(doc, editor.state.pageId);
      const result = runPaprikaScript(doc, source, {
        selection: editor.state.selection,
        pageId,
      });
      if (mode === "apply" && result.ok && result.ops.length > 0) {
        await apply(result.ops, t("frontends.scriptPane.title"));
        showStatusToast({
          status: "success",
          title: t("frontends.scriptPane.output.appliedToast", { count: result.ops.length }),
        });
        return { mode, applied: true, result };
      }
      return { mode, applied: false, result };
    },
    [apply, client, editor, t],
  );

  const onListPlugins = useCallback((dir: string) => listLocalPlugins(dir), []);
  const onReadPlugin = useCallback((path: string, dir: string) => readLocalPlugin(path, dir), []);

  return (
    <FloatingPanel
      position={position}
      onPositionCommit={setPosition}
      onPositionReset={onResetPosition}
      className="fixed end-4 bottom-16 z-30 max-h-[calc(100dvh-5.5rem)] w-128 max-w-[calc(100vw-1.5rem)] overflow-y-auto data-positioned:max-h-[calc(100dvh-var(--floating-y)-0.75rem)]"
      data-testid="script-pane-region"
    >
      <ScriptPane
        selectionCount={selectionCount}
        shortcut={shortcut}
        onRunScript={onRunScript}
        onListPlugins={onListPlugins}
        onReadPlugin={onReadPlugin}
        onClose={onClose}
      />
    </FloatingPanel>
  );
}

/** Mounted only when `dialogs.scripts` is open so normal canvas edits incur 0 commits. */
export function ScriptPaneRegion() {
  const open = useEditor((s) => s.dialogs.scripts);
  return open ? <ScriptPaneContainer /> : null;
}
