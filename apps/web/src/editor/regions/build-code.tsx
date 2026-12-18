import { exportReact } from "@paprika/core";
import { Check, Code2, Copy, ExternalLink, X } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { useLive } from "@/data/live";
import { useEditor, useEditorActions } from "../editor-store";

/**
 * Live JSX code preview panel opened from the "Code" button on an agent's active build-replay frame (PAP-A-090).
 * Subscribes only to `buildCodeFrameId` when closed (0 idle subscriptions to the document).
 */
export const BuildCodeRegion = memo(function BuildCodeRegion() {
  const frameId = useEditor((s) => s.buildCodeFrameId);
  return frameId ? <BuildCodePanel frameId={frameId} /> : null;
});

function BuildCodePanel({ frameId }: { frameId: string }) {
  const { t } = useTranslation();
  const doc = useLive((s) => s.doc);
  const { setBuildCodeFrame, openDialog, select } = useEditorActions();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const node = doc?.nodes[frameId];
  const name = node && "name" in node && node.name ? node.name : frameId;
  const code = useMemo(() => {
    if (!doc || !doc.nodes[frameId]) return "";
    try {
      return exportReact(doc, frameId);
    } catch {
      return "";
    }
  }, [doc, frameId]);

  const onCopy = useCallback(() => {
    if (!code || typeof navigator === "undefined" || !navigator.clipboard?.writeText) return;
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1600);
    });
  }, [code]);

  const onOpenExport = useCallback(() => {
    select([frameId]);
    setBuildCodeFrame(null);
    openDialog("export");
  }, [frameId, openDialog, select, setBuildCodeFrame]);

  const title = t("app.buildCode.title", { name });

  return (
    <section
      role="region"
      aria-label={title}
      data-testid="build-code-panel"
      className="absolute end-3 bottom-14 z-20 flex max-h-[60vh] w-[min(460px,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-lg"
    >
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <Code2 aria-hidden="true" className="size-4 shrink-0 text-select" />
        <h2 className="min-w-0 flex-1 truncate text-xs font-semibold text-fg">{title}</h2>
        <Button type="button" variant="secondary" size="sm" onClick={onCopy} disabled={!code} data-testid="build-code-copy">
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {t(copied ? "app.buildCode.copied" : "app.buildCode.copy")}
        </Button>
        <Button type="button" variant="secondary" size="sm" onClick={onOpenExport} disabled={!code}>
          <ExternalLink aria-hidden="true" />
          {t("app.buildCode.openExport")}
        </Button>
        <IconButton size="sm" aria-label={t("app.buildCode.close")} onClick={() => setBuildCodeFrame(null)} data-testid="build-code-close">
          <X aria-hidden="true" />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 overflow-auto bg-bg p-3">
        {code ? (
          <pre className="m-0 font-mono text-xs leading-relaxed whitespace-pre text-fg">
            <code data-testid="build-code-source">{code}</code>
          </pre>
        ) : (
          <p className="text-xs text-muted">{t("app.buildCode.empty")}</p>
        )}
      </div>
    </section>
  );
}
