import { parseTokenBundle, type TokenBundle } from "@paprika/core";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { InlineNotice } from "@/components/ui/inline-notice";
import { Select } from "@/components/ui/select";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { TextArea } from "@/components/ui/text-area";
import { useAsyncAction } from "@/lib/use-async-action";
import type { DsWorkspaceOption } from "./types";

type SourceTab = "workspace" | "json";

export type CopyTokensDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaces: readonly DsWorkspaceOption[];
  existingTokenNames: readonly string[];
  onLoadWorkspaceTokens?: (workspaceId: string) => Promise<TokenBundle>;
  onImportTokens: (bundle: TokenBundle, overwrite: boolean) => Promise<{ copied: number; skipped: number }>;
};

function summarizeBundle(bundle: TokenBundle, existing: ReadonlySet<string>, overwrite: boolean) {
  const names = new Set<string>(Object.keys(bundle.tokens));
  for (const m of Object.values(bundle.modes ?? {})) {
    for (const k of Object.keys(m)) names.add(k);
  }
  let conflicts = 0;
  for (const name of names) {
    if (existing.has(name)) conflicts++;
  }
  const total = names.size;
  const skipped = overwrite ? 0 : conflicts;
  const copied = total - skipped;
  const modes = Object.keys(bundle.modes ?? {}).length;
  return { total, copied, skipped, conflicts, modes };
}

export function CopyTokensDialog({
  open,
  onOpenChange,
  workspaces,
  existingTokenNames,
  onLoadWorkspaceTokens,
  onImportTokens,
}: CopyTokensDialogProps) {
  const { t } = useTranslation();
  const canPickWorkspace = workspaces.length > 0 && Boolean(onLoadWorkspaceTokens);
  const [tab, setTab] = useState<SourceTab>(canPickWorkspace ? "workspace" : "json");
  const [selectedWs, setSelectedWs] = useState<string>(workspaces[0]?.id ?? "");
  const [wsBundle, setWsBundle] = useState<TokenBundle | null>(null);
  const [wsLoading, setWsLoading] = useState(false);
  const [wsError, setWsError] = useState<string | null>(null);
  const [jsonText, setJsonText] = useState("");
  const [overwrite, setOverwrite] = useState(false);
  const submit = useAsyncAction();

  useEffect(() => {
    if (!open) return;
    const nextTab: SourceTab = workspaces.length > 0 && onLoadWorkspaceTokens ? "workspace" : "json";
    setTab(nextTab);
    setSelectedWs(workspaces[0]?.id ?? "");
    setWsBundle(null);
    setWsError(null);
    setJsonText("");
    setOverwrite(false);
    submit.clearError();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open || tab !== "workspace" || !selectedWs || !onLoadWorkspaceTokens) return;
    let active = true;
    setWsLoading(true);
    setWsError(null);
    setWsBundle(null);
    void onLoadWorkspaceTokens(selectedWs)
      .then((bundle) => {
        if (!active) return;
        setWsBundle(bundle);
      })
      .catch((err) => {
        if (!active) return;
        setWsError(err instanceof Error && err.message ? err.message : t("frontends.designSystem.tokens.loadFailed"));
      })
      .finally(() => {
        if (active) setWsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, tab, selectedWs, onLoadWorkspaceTokens, t]);

  const parsedJson = useMemo(() => {
    if (tab !== "json") return null;
    const trimmed = jsonText.trim();
    if (!trimmed) return null;
    return parseTokenBundle(trimmed);
  }, [tab, jsonText]);

  const activeBundle: TokenBundle | null =
    tab === "workspace" ? wsBundle : parsedJson && "bundle" in parsedJson ? parsedJson.bundle : null;

  const existingSet = useMemo(() => new Set(existingTokenNames), [existingTokenNames]);
  const stats = useMemo(
    () => (activeBundle ? summarizeBundle(activeBundle, existingSet, overwrite) : null),
    [activeBundle, existingSet, overwrite],
  );

  const handleConfirm = async () => {
    if (!activeBundle || !stats || stats.copied === 0) return;
    await submit.run(async () => {
      await onImportTokens(activeBundle, overwrite);
      onOpenChange(false);
    });
  };

  const selectOptions = useMemo(
    () => workspaces.map((w) => ({ value: w.id, label: w.name })),
    [workspaces],
  );

  const summaryText = stats
    ? t("frontends.designSystem.tokens.summaryNew", { copied: stats.copied, skipped: stats.skipped }) +
      (stats.modes > 0 ? t("frontends.designSystem.tokens.summaryModes", { count: stats.modes }) : "")
    : null;

  const overwriteLabel =
    stats && stats.conflicts > 0
      ? t("frontends.designSystem.tokens.overwriteWithCount", { count: stats.conflicts })
      : t("frontends.designSystem.tokens.overwrite");

  const confirmLabel = submit.pending
    ? t("frontends.designSystem.tokens.importing")
    : stats && stats.copied > 0
      ? t("frontends.designSystem.tokens.confirm", { count: stats.copied })
      : t("frontends.designSystem.tokens.confirmEmpty");

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("frontends.designSystem.tokens.dialogTitle")}
      description={t("frontends.designSystem.tokens.dialogDescription")}
      closeLabel={t("frontends.designSystem.tokens.close")}
      pendingAnnouncement={t("frontends.designSystem.tokens.importing")}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={submit.pending}>
            {t("frontends.designSystem.tokens.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={submit.pending || wsLoading || !stats || stats.copied === 0}
            onClick={() => void handleConfirm()}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Tabs value={tab} onValueChange={(v) => setTab(v as SourceTab)}>
          <TabsList>
            <TabsTab value="workspace">{t("frontends.designSystem.tokens.tabWorkspace")}</TabsTab>
            <TabsTab value="json">{t("frontends.designSystem.tokens.tabJson")}</TabsTab>
          </TabsList>
          <TabsPanel value="workspace" className="pt-3">
            {canPickWorkspace ? (
              <div className="flex flex-col gap-2">
                <Select
                  label={t("frontends.designSystem.tokens.workspaceLabel")}
                  options={selectOptions}
                  value={selectedWs}
                  onValueChange={(v) => {
                    if (v) setSelectedWs(v);
                  }}
                />
                {wsLoading ? <p className="text-xs text-muted">{t("frontends.designSystem.tokens.loadingWorkspace")}</p> : null}
                {wsError ? <InlineNotice tone="error">{wsError}</InlineNotice> : null}
              </div>
            ) : (
              <p className="text-sm text-muted">{t("frontends.designSystem.tokens.workspaceEmpty")}</p>
            )}
          </TabsPanel>
          <TabsPanel value="json" className="pt-3">
            <div className="flex flex-col gap-2">
              <TextArea
                label={t("frontends.designSystem.tokens.jsonLabel")}
                value={jsonText}
                onChange={(e) => setJsonText(e.target.value)}
                placeholder={t("frontends.designSystem.tokens.jsonPlaceholder")}
                rows={6}
                inputClassName="font-mono text-xs"
              />
              {parsedJson && "error" in parsedJson ? <InlineNotice tone="error">{parsedJson.error}</InlineNotice> : null}
            </div>
          </TabsPanel>
        </Tabs>

        {stats ? (
          stats.total === 0 ? (
            <InlineNotice tone="info">{t("frontends.designSystem.tokens.emptyBundle")}</InlineNotice>
          ) : (
            <div className="flex flex-col gap-2.5">
              <InlineNotice tone={stats.copied > 0 ? "info" : "warning"}>
                {stats.copied > 0 ? summaryText : t("frontends.designSystem.tokens.nothingToImport")}
              </InlineNotice>
              <Checkbox
                checked={overwrite}
                onCheckedChange={(checked) => setOverwrite(checked === true)}
                label={overwriteLabel}
              />
            </div>
          )
        ) : null}

        {submit.error !== null ? (
          <InlineNotice tone="error">{submit.errorText(t("frontends.designSystem.tokens.importFailed"))}</InlineNotice>
        ) : null}
      </div>
    </Dialog>
  );
}
