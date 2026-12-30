import {
  LIVE_DATA_DEFAULT_MAX_REPEAT,
  LIVE_DATA_HARD_MAX_REPEAT,
  normalizeLiveDataUrl,
  parseLiveDataText,
  type LiveDataApplyMode,
  type LiveDataDataset,
} from "@paprika/core";
import { Database, FileSpreadsheet, Globe, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { NoticeCard } from "@/components/ui/notice-card";
import { NumberField } from "@/components/ui/number-field";
import { Pill } from "@/components/ui/pill";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { errorMessageOr } from "@/lib/use-async-action";
import type { LiveDataDialogProps, LiveDataSourceTab } from "./types";

const PREVIEW_ROWS = 4;
const PREVIEW_COLS = 5;

export function LiveDataDialog({
  open,
  onOpenChange,
  targetLabel,
  hasTarget,
  inspectBindings,
  onLoadUrl,
  onApply,
}: LiveDataDialogProps) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<LiveDataSourceTab>("url");
  const [urlInput, setUrlInput] = useState("");
  const [jsonPath, setJsonPath] = useState("");
  const [authHeader, setAuthHeader] = useState("");
  const [allowLocal, setAllowLocal] = useState(false);
  const [pasteInput, setPasteInput] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [rawSource, setRawSource] = useState<string | null>(null);
  const [dataset, setDataset] = useState<LiveDataDataset | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [startRow, setStartRow] = useState(1);
  const [mode, setMode] = useState<LiveDataApplyMode>("fill");
  const [maxRepeat, setMaxRepeat] = useState(LIVE_DATA_DEFAULT_MAX_REPEAT);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) return;
    setError(null);
    setLoading(false);
    setApplying(false);
  }, [open]);

  const parseRaw = (raw: string, pathOverride?: string) => {
    try {
      const parsed = parseLiveDataText(raw, {
        format: "auto",
        jsonPath: (pathOverride ?? jsonPath).trim() || undefined,
      });
      setRawSource(raw);
      setDataset(parsed);
      setStartRow(1);
      setMaxRepeat(Math.min(parsed.rows.length, LIVE_DATA_DEFAULT_MAX_REPEAT));
      setError(null);
    } catch (err) {
      setDataset(null);
      setError(errorMessageOr(err, t("frontends.liveData.unknownError")));
    }
  };

  const handleLoadUrl = async () => {
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    try {
      const result = await onLoadUrl({
        url: trimmed,
        allowLocal,
        authorization: authHeader.trim() || undefined,
      });
      parseRaw(result.body);
    } catch (err) {
      setDataset(null);
      setError(errorMessageOr(err, t("frontends.liveData.unknownError")));
    } finally {
      setLoading(false);
    }
  };

  const handleParsePaste = () => {
    parseRaw(pasteInput);
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      setFileName(file.name);
      parseRaw(text);
    } catch {
      setError(t("frontends.liveData.file.readFailed"));
    }
  };

  const clampedStartRow = dataset ? Math.max(1, Math.min(startRow, dataset.rows.length)) : 1;

  const inspection = useMemo(() => {
    if (!dataset || !hasTarget) return null;
    return inspectBindings(dataset, clampedStartRow - 1);
  }, [dataset, hasTarget, inspectBindings, clampedStartRow]);

  const effectiveMode: LiveDataApplyMode = inspection?.canRepeat ? mode : "fill";
  const matchedBindings = inspection ? inspection.bindings.filter((b) => b.matched) : [];
  const canApply = Boolean(dataset && hasTarget && matchedBindings.length > 0 && !loading && !applying);
  const isGoogleSheet = urlInput.trim().length > 0 && normalizeLiveDataUrl(urlInput.trim()) !== urlInput.trim();

  const handleApply = async () => {
    if (!dataset || !canApply) return;
    setApplying(true);
    setError(null);
    try {
      await onApply({
        dataset,
        mode: effectiveMode,
        startRow: clampedStartRow - 1,
        maxRepeat: Math.max(1, Math.min(maxRepeat, LIVE_DATA_HARD_MAX_REPEAT)),
      });
      onOpenChange(false);
    } catch (err) {
      setError(errorMessageOr(err, t("frontends.liveData.unknownError")));
    } finally {
      setApplying(false);
    }
  };

  const previewColumns = dataset ? dataset.columns.slice(0, PREVIEW_COLS) : [];
  const previewRows = dataset ? dataset.rows.slice(clampedStartRow - 1, clampedStartRow - 1 + PREVIEW_ROWS) : [];

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      pendingAnnouncement={t("common.working")}
      title={
        <span className="inline-flex items-center gap-2">
          <Database aria-hidden="true" className="size-4 text-select" />
          {t("frontends.liveData.title")}
        </span>
      }
      description={t("frontends.liveData.description")}
      closeLabel={t("frontends.liveData.close")}
      className="w-160 max-w-[92vw]"
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <span className="text-xs text-muted">{t("frontends.liveData.actions.atomicNote")}</span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={applying}>
              {t("frontends.liveData.actions.cancel")}
            </Button>
            <Button
              variant="primary"
              pendingAnnouncement={t("common.working")}
              disabled={!canApply}
              onClick={() => void handleApply()}
              data-testid="live-data-apply"
            >
              {applying ? t("frontends.liveData.actions.applying") : t("frontends.liveData.actions.apply")}
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex max-h-[68vh] flex-col gap-4 overflow-y-auto pe-1">
        <Tabs value={tab} onValueChange={(next) => next && setTab(next as LiveDataSourceTab)}>
          <TabsList>
            <TabsTab value="url">
              <Globe aria-hidden="true" className="size-3.5" />
              {t("frontends.liveData.tabs.url")}
            </TabsTab>
            <TabsTab value="paste">
              <FileSpreadsheet aria-hidden="true" className="size-3.5" />
              {t("frontends.liveData.tabs.paste")}
            </TabsTab>
            <TabsTab value="file">
              <Upload aria-hidden="true" className="size-3.5" />
              {t("frontends.liveData.tabs.file")}
            </TabsTab>
          </TabsList>

          <TabsPanel value="url" className="pt-2">
            <div className="flex items-end gap-2">
              <TextField
                fieldClassName="min-w-0 flex-1"
                label={t("frontends.liveData.url.label")}
                placeholder={t("frontends.liveData.url.placeholder")}
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !loading && urlInput.trim()) void handleLoadUrl();
                }}
                data-testid="live-data-url-input"
              />
              <Button
                variant="primary"
                pendingAnnouncement={t("common.working")}
                disabled={loading || !urlInput.trim()}
                onClick={() => void handleLoadUrl()}
                data-testid="live-data-load-url"
              >
                {loading ? t("frontends.liveData.url.loading") : t("frontends.liveData.url.load")}
              </Button>
            </div>
            {isGoogleSheet ? <p className="text-xs text-select">{t("frontends.liveData.url.sheetHint")}</p> : null}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <TextField
                label={t("frontends.liveData.url.jsonPathLabel")}
                placeholder={t("frontends.liveData.url.jsonPathPlaceholder")}
                value={jsonPath}
                onChange={(e) => {
                  const next = e.target.value;
                  setJsonPath(next);
                  if (rawSource !== null) parseRaw(rawSource, next);
                }}
                data-testid="live-data-json-path"
              />
              <TextField
                label={t("frontends.liveData.url.authLabel")}
                placeholder={t("frontends.liveData.url.authPlaceholder")}
                type="password"
                autoComplete="off"
                value={authHeader}
                onChange={(e) => setAuthHeader(e.target.value)}
                data-testid="live-data-auth-header"
              />
            </div>
            <Checkbox
              checked={allowLocal}
              onCheckedChange={(checked) => setAllowLocal(checked === true)}
              label={t("frontends.liveData.url.allowLocal")}
            />
          </TabsPanel>

          <TabsPanel value="paste" className="pt-2">
            <TextArea
              label={t("frontends.liveData.paste.label")}
              placeholder={t("frontends.liveData.paste.placeholder")}
              rows={5}
              value={pasteInput}
              onChange={(e) => setPasteInput(e.target.value)}
              data-testid="live-data-paste-input"
            />
            <div className="flex items-end justify-between gap-2">
              <TextField
                fieldClassName="min-w-0 flex-1"
                label={t("frontends.liveData.url.jsonPathLabel")}
                placeholder={t("frontends.liveData.url.jsonPathPlaceholder")}
                value={jsonPath}
                onChange={(e) => setJsonPath(e.target.value)}
              />
              <Button
                variant="secondary"
                disabled={!pasteInput.trim()}
                onClick={handleParsePaste}
                data-testid="live-data-parse-paste"
              >
                {t("frontends.liveData.paste.parse")}
              </Button>
            </div>
          </TabsPanel>

          <TabsPanel value="file" className="pt-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.csv,.tsv,application/json,text/csv,text/tab-separated-values"
              className="sr-only"
              aria-label={t("frontends.liveData.file.label")}
              onChange={(e) => void handleFileChange(e)}
              data-testid="live-data-file-input"
            />
            <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface p-3">
              <span className="truncate text-sm text-fg">
                {fileName ? t("frontends.liveData.file.selected", { name: fileName }) : t("frontends.liveData.file.empty")}
              </span>
              <Button variant="secondary" onClick={() => fileInputRef.current?.click()}>
                {t("frontends.liveData.file.choose")}
              </Button>
            </div>
          </TabsPanel>
        </Tabs>

        {error ? <NoticeCard status="danger" title={error} /> : null}

        {dataset ? (
          <section className="flex flex-col gap-2.5 rounded-lg border border-line bg-surface p-3" data-testid="live-data-preview">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-fg">{t("frontends.liveData.dataset.heading")}</h3>
                <Pill tone="neutral">
                  {t("frontends.liveData.dataset.summary", {
                    format: dataset.format.toUpperCase(),
                    rows: dataset.rows.length,
                    columns: dataset.columns.length,
                  })}
                </Pill>
                {dataset.detectedPath ? (
                  <Pill tone="select">{t("frontends.liveData.dataset.detectedPath", { path: dataset.detectedPath })}</Pill>
                ) : null}
              </div>
              <div className="w-36">
                <NumberField
                  label={t("frontends.liveData.dataset.startRow")}
                  incrementLabel={t("frontends.liveData.dataset.startRowIncrement")}
                  decrementLabel={t("frontends.liveData.dataset.startRowDecrement")}
                  min={1}
                  max={dataset.rows.length}
                  value={clampedStartRow}
                  onValueChange={(next) => {
                    if (typeof next === "number" && Number.isFinite(next)) setStartRow(next);
                  }}
                />
              </div>
            </div>
            {dataset.truncated ? (
              <p className="text-xs text-muted">
                {t("frontends.liveData.dataset.truncated", { shown: dataset.rows.length, total: dataset.totalRows })}
              </p>
            ) : null}
            <div className="overflow-x-auto rounded-md border border-line bg-panel">
              <table className="w-full border-collapse text-start text-xs">
                <thead>
                  <tr className="border-b border-line bg-surface">
                    {previewColumns.map((col) => (
                      <th key={col} className="px-2.5 py-1.5 font-semibold text-muted">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {previewRows.map((row, idx) => (
                    <tr key={idx} className="border-b border-line last:border-b-0">
                      {previewColumns.map((col) => (
                        <td key={col} className="max-w-40 truncate px-2.5 py-1.5 text-fg">
                          {row[col] ?? ""}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : (
          <div className="flex flex-col gap-1 rounded-lg border border-line bg-surface p-4">
            <p className="text-sm font-semibold text-fg">{t("frontends.liveData.dataset.emptyTitle")}</p>
            <p className="text-xs leading-relaxed text-muted">{t("frontends.liveData.dataset.emptyBody")}</p>
          </div>
        )}

        {dataset ? (
          <section className="flex flex-col gap-2.5 rounded-lg border border-line bg-panel p-3" data-testid="live-data-bindings">
            {!hasTarget ? (
              <p className="text-xs text-muted">{t("frontends.liveData.bindings.noTarget")}</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-fg">
                      {t("frontends.liveData.bindings.heading", { target: targetLabel ?? "" })}
                    </h3>
                    <Pill tone={matchedBindings.length > 0 ? "green" : "yellow"}>
                      {t("frontends.liveData.bindings.readyCount", { count: matchedBindings.length })}
                    </Pill>
                    {inspection?.containerMode === "list" ? (
                      <Pill tone="select">{t("frontends.liveData.bindings.listDetected", { count: inspection.itemCount })}</Pill>
                    ) : null}
                  </div>
                  {inspection?.canRepeat ? (
                    <SegmentedControl
                      size="sm"
                      aria-label={t("frontends.liveData.bindings.modeLabel")}
                      value={effectiveMode}
                      onValueChange={(next) => {
                        if (next === "fill" || next === "repeat") setMode(next);
                      }}
                    >
                      <SegmentedControlItem value="fill">{t("frontends.liveData.bindings.modeFill")}</SegmentedControlItem>
                      <SegmentedControlItem value="repeat">{t("frontends.liveData.bindings.modeRepeat")}</SegmentedControlItem>
                    </SegmentedControl>
                  ) : null}
                </div>

                {effectiveMode === "repeat" && inspection?.canRepeat ? (
                  <div className="w-44">
                    <NumberField
                      label={t("frontends.liveData.bindings.maxRepeatLabel")}
                      incrementLabel={t("frontends.liveData.bindings.maxRepeatIncrement")}
                      decrementLabel={t("frontends.liveData.bindings.maxRepeatDecrement")}
                      min={1}
                      max={Math.min(dataset.rows.length - clampedStartRow + 1, LIVE_DATA_HARD_MAX_REPEAT)}
                      value={Math.min(maxRepeat, dataset.rows.length - clampedStartRow + 1)}
                      onValueChange={(next) => {
                        if (typeof next === "number" && Number.isFinite(next)) setMaxRepeat(next);
                      }}
                    />
                  </div>
                ) : null}

                {inspection && inspection.bindings.length > 0 ? (
                  <ul className="flex flex-col gap-1 text-xs">
                    {inspection.bindings.slice(0, 12).map((b) => (
                      <li key={`${b.nodeId}:${b.property}`} className="flex items-center justify-between gap-2 rounded-sm bg-surface px-2.5 py-1.5">
                        <span className="truncate font-medium text-fg">
                          {b.nodeName} <span className="text-muted">({b.property})</span>
                        </span>
                        <span className="truncate text-muted">
                          {b.matched ? `${b.field} → ${b.sampleValue ?? ""}` : t("frontends.liveData.bindings.unmatched")}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted">
                    {t("frontends.liveData.bindings.noneFound", { sample: dataset.columns[0] ?? "title" })}
                  </p>
                )}
              </>
            )}
          </section>
        ) : null}
      </div>
    </Dialog>
  );
}
