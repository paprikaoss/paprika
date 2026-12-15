import { PresentPlayer } from "@/components/frontends/present-player";
import { resolvePageId } from "@/adapters/pages";
import { useLive } from "@/data/live";
import { useEditor, useEditorActions } from "../editor-store";

function PresentActive() {
  const doc = useLive((s) => s.doc);
  const chosenPage = useEditor((s) => s.pageId);
  const startFrameId = useEditor((s) => s.presentStartFrameId);
  const { closePresent } = useEditorActions();
  if (!doc) return null;
  const pageId = resolvePageId(doc, chosenPage);
  return <PresentPlayer doc={doc} pageId={pageId} initialFrameId={startFrameId} onClose={closePresent} />;
}

/**
 * Full-screen interactive Present / Demo player (PAP-A-221).
 * Subscribes only to `dialogs.present` when closed, so it adds zero live-doc subscriptions or React commits during editing.
 */
export function Present() {
  const open = useEditor((s) => s.dialogs.present);
  if (!open) return null;
  return <PresentActive />;
}
