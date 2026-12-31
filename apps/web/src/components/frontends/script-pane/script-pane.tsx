import { PAPRIKA_SCRIPT_PRESETS, type PaprikaScriptPreset } from "@paprika/core";
import { BookOpen, FolderCode, Play, Sparkles, Terminal, Trash2, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { FloatingPanelHandle } from "@/components/ui/floating-panel";
import { IconButton } from "@/components/ui/icon-button";
import { Kbd } from "@/components/ui/kbd";
import { NoticeCard } from "@/components/ui/notice-card";
import { Pill } from "@/components/ui/pill";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { errorMessageOr } from "@/lib/use-async-action";
import { cn } from "@/lib/utils";
import type { LocalPluginEntry, ScriptExecutionOutcome, ScriptPaneProps } from "./types";

type PaneTab = "editor" | "presets" | "plugins";

const DEFAULT_SCRIPT = PAPRIKA_SCRIPT_PRESETS[0]?.source ?? "";

export function ScriptPane({
  selectionCount,
  shortcut,
  onRunScript,
  onListPlugins,
  onReadPlugin,
  onClose,
  className,
}: ScriptPaneProps) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<PaneTab>("editor");
  const [source, setSource] = useState(DEFAULT_SCRIPT);
  const [activeTitle, setActiveTitle] = useState<string>(PAPRIKA_SCRIPT_PRESETS[0]?.name ?? "");
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<ScriptExecutionOutcome | null>(null);
  const [runError, setRunError] = useState<string | null>(null);

  // Local plugins tab state
  const [dirInput, setDirInput] = useState("");
  const [scanning, setScanning] = useState(false);
  const [hasScanned, setHasScanned] = useState(false);
  const [plugins, setPlugins] = useState<readonly LocalPluginEntry[]>([]);
  const [loadingPath, setLoadingPath] = useState<string | null>(null);
  const [pluginError, setPluginError] = useState<string | null>(null);

  const execute = async (code: string, mode: "dry-run" | "apply") => {
    setRunning(true);
    setRunError(null);
    try {
      const res = await onRunScript(code, mode);
      setOutcome(res);
    } catch (err) {
      setRunError(errorMessageOr(err, t("frontends.scriptPane.unknownError")));
    } finally {
      setRunning(false);
    }
  };

  const openPreset = (preset: PaprikaScriptPreset) => {
    setSource(preset.source);
    setActiveTitle(preset.name);
    setOutcome(null);
    setRunError(null);
    setTab("editor");
  };

  const runPreset = async (preset: PaprikaScriptPreset) => {
    setSource(preset.source);
    setActiveTitle(preset.name);
    setTab("editor");
    await execute(preset.source, "apply");
  };

  const handleScanPlugins = async () => {
    setScanning(true);
    setPluginError(null);
    try {
      const res = await onListPlugins(dirInput.trim());
      setPlugins(res.plugins);
      setHasScanned(true);
    } catch (err) {
      setPluginError(errorMessageOr(err, t("frontends.scriptPane.unknownError")));
    } finally {
      setScanning(false);
    }
  };

  const handleOpenPlugin = async (plugin: LocalPluginEntry) => {
    setLoadingPath(plugin.path);
    setPluginError(null);
    try {
      const loaded = await onReadPlugin(plugin.path, dirInput.trim());
      setSource(loaded.source);
      setActiveTitle(loaded.name || plugin.name);
      setOutcome(null);
      setRunError(null);
      setTab("editor");
    } catch (err) {
      setPluginError(errorMessageOr(err, t("frontends.scriptPane.unknownError")));
    } finally {
      setLoadingPath(null);
    }
  };

  return (
    <section
      role="region"
      aria-label={t("frontends.scriptPane.title")}
      data-testid="script-pane"
      className={cn(
        "flex flex-col gap-3 rounded-dialog border border-line bg-popover p-4 text-fg shadow-dialog",
        className,
      )}
    >
      <FloatingPanelHandle
        label={t("frontends.scriptPane.movePanel")}
        hint={t("frontends.scriptPane.moveHint")}
        className="-mx-1 -mt-1 flex items-center gap-2 rounded-md px-1 py-0.5"
      >
        <Terminal aria-hidden="true" className="size-4 shrink-0 text-select" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-sm font-bold text-fg">{t("frontends.scriptPane.title")}</h2>
            {shortcut && shortcut.length > 0 ? <Kbd>{shortcut.join(" ")}</Kbd> : null}
          </div>
          <p className="truncate text-xs text-muted">{activeTitle || t("frontends.scriptPane.subtitle")}</p>
        </div>
        <IconButton
          size="xs"
          aria-label={t("frontends.scriptPane.close")}
          onClick={onClose}
          data-testid="script-pane-close"
        >
          <X aria-hidden="true" />
        </IconButton>
      </FloatingPanelHandle>

      <Tabs value={tab} onValueChange={(next) => next && setTab(next as PaneTab)}>
        <TabsList>
          <TabsTab value="editor" data-testid="script-pane-tab-editor">
            <Terminal aria-hidden="true" className="size-3.5" />
            {t("frontends.scriptPane.tabs.editor")}
          </TabsTab>
          <TabsTab value="presets" data-testid="script-pane-tab-presets">
            <BookOpen aria-hidden="true" className="size-3.5" />
            {t("frontends.scriptPane.tabs.presets")}
          </TabsTab>
          <TabsTab value="plugins" data-testid="script-pane-tab-plugins">
            <FolderCode aria-hidden="true" className="size-3.5" />
            {t("frontends.scriptPane.tabs.plugins")}
          </TabsTab>
        </TabsList>

        <TabsPanel value="editor" className="pt-2">
          <TextArea
            label={t("frontends.scriptPane.editor.codeLabel")}
            placeholder={t("frontends.scriptPane.editor.codePlaceholder")}
            rows={9}
            spellCheck={false}
            value={source}
            onChange={(e) => setSource(e.target.value)}
            inputClassName="font-mono text-xs leading-relaxed"
            data-testid="script-pane-editor"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Pill tone={selectionCount > 0 ? "select" : "neutral"} data-testid="script-pane-selection-pill">
              {t("frontends.scriptPane.editor.selectionCount", { count: selectionCount })}
            </Pill>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                pendingAnnouncement={t("common.working")}
                disabled={running || source.trim().length === 0}
                onClick={() => void execute(source, "dry-run")}
                data-testid="script-pane-dry-run"
              >
                <Sparkles aria-hidden="true" className="size-3.5" />
                {t("frontends.scriptPane.editor.dryRun")}
              </Button>
              <Button
                variant="primary"
                size="sm"
                pendingAnnouncement={t("common.working")}
                disabled={running || source.trim().length === 0}
                onClick={() => void execute(source, "apply")}
                data-testid="script-pane-run"
              >
                <Play aria-hidden="true" className="size-3.5" />
                {running ? t("frontends.scriptPane.editor.running") : t("frontends.scriptPane.editor.runApply")}
              </Button>
            </div>
          </div>

          <p className="m-0 text-xs text-muted">{t("frontends.scriptPane.editor.apiHint")}</p>

          <div
            className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-3"
            data-testid="script-pane-output"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-fg">{t("frontends.scriptPane.output.heading")}</span>
                {outcome ? (
                  <Pill tone={!outcome.result.ok ? "red" : outcome.applied ? "green" : "select"}>
                    {!outcome.result.ok
                      ? t("frontends.scriptPane.output.statusError")
                      : outcome.applied
                        ? t("frontends.scriptPane.output.statusApplied")
                        : t("frontends.scriptPane.output.statusDryRun")}
                  </Pill>
                ) : null}
              </div>
              {outcome ? (
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs tabular-nums text-muted">
                    {t("frontends.scriptPane.output.stats", {
                      ops: outcome.result.ops.length,
                      steps: outcome.result.steps,
                      ms: outcome.result.durationMs,
                    })}
                  </span>
                  <IconButton
                    size="xs"
                    aria-label={t("frontends.scriptPane.editor.clearOutput")}
                    onClick={() => {
                      setOutcome(null);
                      setRunError(null);
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                  </IconButton>
                </div>
              ) : null}
            </div>

            {runError ? <NoticeCard status="danger" title={runError} /> : null}

            {outcome && !outcome.result.ok && outcome.result.error ? (
              <NoticeCard status="danger" title={outcome.result.error} />
            ) : null}

            {outcome ? (
              <>
                {outcome.result.ops.length > 0 ? (
                  <p className="m-0 font-mono text-xs text-muted">
                    {t("frontends.scriptPane.output.opBreakdown", {
                      created: outcome.result.summary.created,
                      updated: outcome.result.summary.updated,
                      deleted: outcome.result.summary.deleted,
                    })}
                  </p>
                ) : outcome.result.ok ? (
                  <p className="m-0 text-xs text-muted">{t("frontends.scriptPane.output.noOps")}</p>
                ) : null}

                {outcome.result.logs.length > 0 ? (
                  <ScrollArea style={{ maxHeight: 132 }} viewportClassName="max-h-[inherit]">
                    <ul className="m-0 flex list-none flex-col gap-1 p-0 font-mono text-xs">
                      {outcome.result.logs.map((entry, idx) => (
                        <li
                          key={`${idx}-${entry.level}`}
                          className={cn(
                            "rounded px-1.5 py-0.5 break-words",
                            entry.level === "warn" ? "bg-panel text-warn-ink" : "text-fg",
                          )}
                        >
                          <span className="pe-1.5 text-muted">{entry.level === "warn" ? "[warn]" : "[log]"}</span>
                          {entry.message}
                        </li>
                      ))}
                    </ul>
                  </ScrollArea>
                ) : null}
              </>
            ) : !runError ? (
              <p className="m-0 text-xs text-muted">{t("frontends.scriptPane.output.empty")}</p>
            ) : null}
          </div>
        </TabsPanel>

        <TabsPanel value="presets" className="pt-2">
          <ScrollArea style={{ maxHeight: 340 }} viewportClassName="max-h-[inherit]">
            <ul className="m-0 flex list-none flex-col gap-2 p-0" data-testid="script-pane-presets-list">
              {PAPRIKA_SCRIPT_PRESETS.map((preset) => (
                <li
                  key={preset.id}
                  className="flex items-start justify-between gap-3 rounded-lg border border-line bg-surface p-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-xs font-semibold text-fg">{preset.name}</span>
                      <Pill tone="neutral">{t(`frontends.scriptPane.presets.categories.${preset.category}`)}</Pill>
                    </div>
                    <p className="mt-1 mb-0 text-xs text-muted">{preset.description}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => openPreset(preset)}
                      data-testid={`script-preset-open-${preset.id}`}
                    >
                      {t("frontends.scriptPane.presets.openInEditor")}
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      pendingAnnouncement={t("common.working")}
                      disabled={running}
                      onClick={() => void runPreset(preset)}
                      data-testid={`script-preset-run-${preset.id}`}
                    >
                      {t("frontends.scriptPane.presets.runNow")}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </ScrollArea>
        </TabsPanel>

        <TabsPanel value="plugins" className="pt-2">
          <div className="flex items-end gap-2">
            <TextField
              fieldClassName="min-w-0 flex-1"
              label={t("frontends.scriptPane.plugins.dirLabel")}
              placeholder={t("frontends.scriptPane.plugins.dirPlaceholder")}
              value={dirInput}
              onChange={(e) => setDirInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !scanning) void handleScanPlugins();
              }}
              data-testid="script-pane-plugins-dir"
            />
            <Button
              variant="primary"
              pendingAnnouncement={t("common.working")}
              disabled={scanning}
              onClick={() => void handleScanPlugins()}
              data-testid="script-pane-plugins-scan"
            >
              {scanning ? t("frontends.scriptPane.plugins.scanning") : t("frontends.scriptPane.plugins.scan")}
            </Button>
          </div>

          {pluginError ? <NoticeCard status="danger" title={pluginError} /> : null}

          {hasScanned ? (
            <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-3" data-testid="script-pane-plugins-list">
              <div className="flex items-center justify-between gap-2">
                <Pill tone={plugins.length > 0 ? "green" : "neutral"}>
                  {t("frontends.scriptPane.plugins.foundCount", { count: plugins.length })}
                </Pill>
              </div>

              {plugins.length === 0 ? (
                <p className="m-0 text-xs text-muted">{t("frontends.scriptPane.plugins.noMatches")}</p>
              ) : (
                <ScrollArea style={{ maxHeight: 240 }} viewportClassName="max-h-[inherit]">
                  <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                    {plugins.map((plugin) => (
                      <li
                        key={plugin.path}
                        className="flex items-center justify-between gap-3 rounded-md border border-line bg-panel px-2.5 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-fg">{plugin.name}</div>
                          {plugin.description ? (
                            <div className="truncate text-xs text-muted">{plugin.description}</div>
                          ) : null}
                          <div className="truncate font-mono text-xs text-muted">{plugin.path}</div>
                        </div>
                        <Button
                          variant="secondary"
                          size="sm"
                          pendingAnnouncement={t("common.working")}
                          disabled={loadingPath === plugin.path}
                          onClick={() => void handleOpenPlugin(plugin)}
                          data-testid={`script-plugin-open-${plugin.path}`}
                        >
                          {loadingPath === plugin.path
                            ? t("frontends.scriptPane.plugins.loading")
                            : t("frontends.scriptPane.plugins.openInEditor")}
                        </Button>
                      </li>
                    ))}
                  </ul>
                </ScrollArea>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-1 rounded-lg border border-line bg-surface p-4">
              <p className="m-0 text-sm font-semibold text-fg">{t("frontends.scriptPane.plugins.emptyTitle")}</p>
              <p className="m-0 text-xs leading-relaxed text-muted">{t("frontends.scriptPane.plugins.emptyBody")}</p>
            </div>
          )}
        </TabsPanel>
      </Tabs>
    </section>
  );
}
