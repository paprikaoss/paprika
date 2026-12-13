import type { Document, FontAsset } from "@paprika/core";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { workspaceFontItems } from "@/adapters/doc-fonts";
import { FontImportDialog } from "@/components/frontends/font-import";
import { inspectFontFile } from "@/data/fonts";
import { useLive, useLiveActions } from "@/data/live";
import { showStatusToast } from "@/lib/notify";
import { useEditor, useEditorActions } from "../editor-store";

function FontsDialogBody({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const fontsMap = useLive((state) => state.doc?.fonts);
  const { apply, undo } = useLiveActions();

  const fonts = useMemo(
    () => workspaceFontItems(fontsMap ? ({ fonts: fontsMap } as unknown as Document) : null),
    [fontsMap],
  );

  const handleInspect = useCallback((file: File) => inspectFontFile(file, file.name || "font.ttf"), []);

  const handleImport = useCallback(
    async (payload: Record<string, FontAsset>, families: readonly string[]) => {
      const count = Object.keys(payload).length;
      if (count === 0) return;
      await apply([{ op: "set_fonts", fonts: payload }], "import font");
      showStatusToast({
        status: "success",
        title: t("frontends.fontImport.toasts.imported", { count }),
        description: families.join(", "),
        action: { label: t("frontends.fontImport.actions.undo"), onAction: () => void undo() },
      });
    },
    [apply, undo, t],
  );

  const handleRemove = useCallback(
    async (key: string, family: string) => {
      await apply([{ op: "set_fonts", fonts: { [key]: null } }], "remove font");
      showStatusToast({
        status: "success",
        title: t("frontends.fontImport.toasts.removed", { family }),
        action: { label: t("frontends.fontImport.actions.undo"), onAction: () => void undo() },
      });
    },
    [apply, undo, t],
  );

  return (
    <FontImportDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      fonts={fonts}
      onInspectFile={handleInspect}
      onImportFonts={handleImport}
      onRemoveFont={handleRemove}
    />
  );
}

/** Workspace fonts dialog region. Subscribes only to `dialogs.fonts` while closed (zero commits while idle). */
export function Fonts() {
  const open = useEditor((state) => state.dialogs.fonts);
  const { closeDialog } = useEditorActions();
  const close = useCallback(() => closeDialog("fonts"), [closeDialog]);
  if (!open) return null;
  return <FontsDialogBody onClose={close} />;
}
