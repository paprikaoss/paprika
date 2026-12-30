import { newId, type Op } from "@paprika/core";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { resolvePageId } from "@/adapters/pages";
import { CodeComponentsDialog, type CodeComponentInsertPayload } from "@/components/frontends/code-components";
import { scanCodeComponents } from "@/data/code-components";
import { useLiveActions, useLiveClient } from "@/data/live";
import { showStatusToast } from "@/lib/notify";
import { useEditor, useEditorActions, useEditorStore } from "../editor-store";

function CodeComponentsContainer() {
  const { t } = useTranslation();
  const client = useLiveClient();
  const editor = useEditorStore();
  const { apply } = useLiveActions();
  const { closeDialog, select } = useEditorActions();

  const onOpenChange = useCallback((next: boolean) => {
    if (!next) closeDialog("codeComponents");
  }, [closeDialog]);

  const onScanRepo = useCallback((dir: string) => scanCodeComponents(dir), []);

  const onInsert = useCallback(
    async (payload: CodeComponentInsertPayload) => {
      const doc = client.store.state.doc;
      if (!doc) return;
      const parentId = resolvePageId(doc, editor.state.pageId);
      const id = newId();
      const op: Op = {
        op: "create",
        parentId: parentId ?? null,
        node: {
          id,
          type: "embed",
          kind: "code",
          name: payload.component ?? payload.title ?? "Code Component",
          src: payload.src,
          width: payload.width,
          height: payload.height,
          ...(payload.component ? { component: payload.component } : {}),
          ...(payload.modulePath ? { modulePath: payload.modulePath } : {}),
          ...(payload.props ? { props: payload.props } : {}),
          title: payload.title ?? payload.component ?? "",
        },
      };
      await apply([op], t("frontends.codeComponents.title"));
      select([id]);
      showStatusToast({
        status: "success",
        title: t("frontends.codeComponents.actions.inserted", { name: payload.component ?? "Component" }),
      });
    },
    [apply, client, editor, select, t],
  );

  return <CodeComponentsDialog open onOpenChange={onOpenChange} onScanRepo={onScanRepo} onInsert={onInsert} />;
}

/** Mounted only when `dialogs.codeComponents` is open so normal canvas edits incur 0 commits. */
export function CodeComponents() {
  const open = useEditor((s) => s.dialogs.codeComponents);
  return open ? <CodeComponentsContainer /> : null;
}
