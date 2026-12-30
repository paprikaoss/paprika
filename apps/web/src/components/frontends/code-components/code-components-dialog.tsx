import { isValidCodePreviewUrl, type CodePropValue } from "@paprika/core";
import { Code2, FolderSearch, Globe } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { NoticeCard } from "@/components/ui/notice-card";
import { NumberField } from "@/components/ui/number-field";
import { Pill } from "@/components/ui/pill";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { errorMessageOr } from "@/lib/use-async-action";
import { cn, focusRing } from "@/lib/utils";
import type { CodeComponentEntry, CodeComponentsDialogProps } from "./types";

type SourceTab = "repo" | "url";

function parseScalarPropsJson(raw: string): Record<string, CodePropValue> | null {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const out: Record<string, CodePropValue> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean" || v === null) {
        out[k] = v;
      } else {
        return null;
      }
    }
    return out;
  } catch {
    return null;
  }
}

function isValidPreviewUrl(raw: string): boolean {
  return isValidCodePreviewUrl(raw);
}

export function CodeComponentsDialog({ open, onOpenChange, onScanRepo, onInsert }: CodeComponentsDialogProps) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<SourceTab>("repo");
  const [dirInput, setDirInput] = useState("");
  const [filter, setFilter] = useState("");
  const [scanning, setScanning] = useState(false);
  const [inserting, setInserting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [components, setComponents] = useState<readonly CodeComponentEntry[]>([]);
  const [hasScanned, setHasScanned] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [propValues, setPropValues] = useState<Record<string, CodePropValue>>({});
  const [previewBase, setPreviewBase] = useState("");

  // URL tab state
  const [urlSrc, setUrlSrc] = useState("");
  const [urlComponent, setUrlComponent] = useState("");
  const [urlModulePath, setUrlModulePath] = useState("");
  const [urlPropsJson, setUrlPropsJson] = useState("");

  // Dimensions
  const [width, setWidth] = useState(320);
  const [height, setHeight] = useState(140);

  useEffect(() => {
    if (open) return;
    setError(null);
    setScanning(false);
    setInserting(false);
  }, [open]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return components;
    return components.filter((c) => c.name.toLowerCase().includes(q) || c.modulePath.toLowerCase().includes(q));
  }, [components, filter]);

  const selected = useMemo(
    () => components.find((c) => `${c.modulePath}::${c.name}` === selectedKey) ?? null,
    [components, selectedKey],
  );

  const selectComponent = (comp: CodeComponentEntry) => {
    setSelectedKey(`${comp.modulePath}::${comp.name}`);
    const defaults: Record<string, CodePropValue> = {};
    for (const p of comp.props) {
      if (p.defaultValue !== undefined) defaults[p.name] = p.defaultValue;
      else if (p.type === "boolean") defaults[p.name] = false;
      else if (p.type === "number") defaults[p.name] = 0;
      else defaults[p.name] = "";
    }
    setPropValues(defaults);
  };

  const handleScan = async () => {
    setScanning(true);
    setError(null);
    try {
      const res = await onScanRepo(dirInput.trim());
      setComponents(res.components);
      setHasScanned(true);
      if (res.components[0]) {
        selectComponent(res.components[0]);
      } else {
        setSelectedKey(null);
        setPropValues({});
      }
    } catch (err) {
      setError(errorMessageOr(err, t("frontends.codeComponents.unknownError")));
    } finally {
      setScanning(false);
    }
  };

  const canInsert = tab === "repo" ? Boolean(selected && !scanning && !inserting) : Boolean(urlSrc.trim() && !inserting);

  const handleInsert = async () => {
    setError(null);
    if (tab === "repo") {
      if (!selected) return;
      const base = previewBase.trim();
      const src = base ? `${base}${encodeURIComponent(selected.name)}` : selected.previewUrl;
      if (!isValidPreviewUrl(src)) {
        setError(t("frontends.codeComponents.url.invalidUrl"));
        return;
      }
      const cleanedProps: Record<string, CodePropValue> = {};
      for (const [k, v] of Object.entries(propValues)) {
        if (v !== "" && v !== undefined) cleanedProps[k] = v;
      }
      setInserting(true);
      try {
        await onInsert({
          src,
          component: selected.name,
          modulePath: selected.modulePath,
          ...(Object.keys(cleanedProps).length > 0 ? { props: cleanedProps } : {}),
          width: Math.max(40, width),
          height: Math.max(32, height),
          title: selected.name,
        });
        onOpenChange(false);
      } catch (err) {
        setError(errorMessageOr(err, t("frontends.codeComponents.unknownError")));
      } finally {
        setInserting(false);
      }
      return;
    }

    const trimmedSrc = urlSrc.trim();
    if (!isValidPreviewUrl(trimmedSrc)) {
      setError(t("frontends.codeComponents.url.invalidUrl"));
      return;
    }
    const parsedProps = parseScalarPropsJson(urlPropsJson);
    if (parsedProps === null) {
      setError(t("frontends.codeComponents.url.invalidJson"));
      return;
    }
    setInserting(true);
    try {
      const compName = urlComponent.trim() || undefined;
      const modPath = urlModulePath.trim() || undefined;
      await onInsert({
        src: trimmedSrc,
        ...(compName ? { component: compName } : {}),
        ...(modPath ? { modulePath: modPath } : {}),
        ...(Object.keys(parsedProps).length > 0 ? { props: parsedProps } : {}),
        width: Math.max(40, width),
        height: Math.max(32, height),
        title: compName ?? trimmedSrc,
      });
      onOpenChange(false);
    } catch (err) {
      setError(errorMessageOr(err, t("frontends.codeComponents.unknownError")));
    } finally {
      setInserting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      pendingAnnouncement={t("common.working")}
      title={
        <span className="inline-flex items-center gap-2">
          <Code2 aria-hidden="true" className="size-4 text-select" />
          {t("frontends.codeComponents.title")}
        </span>
      }
      description={t("frontends.codeComponents.description")}
      closeLabel={t("frontends.codeComponents.close")}
      className="w-165 max-w-[92vw]"
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <span className="text-xs text-muted">{t("frontends.codeComponents.actions.exportNote")}</span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={inserting}>
              {t("frontends.codeComponents.actions.cancel")}
            </Button>
            <Button
              variant="primary"
              pendingAnnouncement={t("common.working")}
              disabled={!canInsert}
              onClick={() => void handleInsert()}
              data-testid="code-components-insert"
            >
              {inserting ? t("frontends.codeComponents.actions.inserting") : t("frontends.codeComponents.actions.insert")}
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex max-h-[68vh] flex-col gap-4 overflow-y-auto pe-1">
        <Tabs value={tab} onValueChange={(next) => next && setTab(next as SourceTab)}>
          <TabsList>
            <TabsTab value="repo">
              <FolderSearch aria-hidden="true" className="size-3.5" />
              {t("frontends.codeComponents.tabs.repo")}
            </TabsTab>
            <TabsTab value="url">
              <Globe aria-hidden="true" className="size-3.5" />
              {t("frontends.codeComponents.tabs.url")}
            </TabsTab>
          </TabsList>

          <TabsPanel value="repo" className="pt-2">
            <div className="flex items-end gap-2">
              <TextField
                fieldClassName="min-w-0 flex-1"
                label={t("frontends.codeComponents.repo.dirLabel")}
                placeholder={t("frontends.codeComponents.repo.dirPlaceholder")}
                value={dirInput}
                onChange={(e) => setDirInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !scanning) void handleScan();
                }}
                data-testid="code-components-dir-input"
              />
              <Button
                variant="primary"
                pendingAnnouncement={t("common.working")}
                disabled={scanning}
                onClick={() => void handleScan()}
                data-testid="code-components-scan"
              >
                {scanning ? t("frontends.codeComponents.repo.scanning") : t("frontends.codeComponents.repo.scan")}
              </Button>
            </div>

            {hasScanned ? (
              <section className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-3" data-testid="code-components-list">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-fg">{t("frontends.codeComponents.repo.discovered")}</h3>
                    <Pill tone={components.length > 0 ? "green" : "neutral"}>
                      {t("frontends.codeComponents.repo.foundCount", { count: components.length })}
                    </Pill>
                  </div>
                  {components.length > 0 ? (
                    <TextField
                      fieldClassName="w-48"
                      aria-label={t("frontends.codeComponents.repo.filterLabel")}
                      placeholder={t("frontends.codeComponents.repo.filterPlaceholder")}
                      value={filter}
                      onChange={(e) => setFilter(e.target.value)}
                      data-testid="code-components-filter"
                    />
                  ) : null}
                </div>

                {filtered.length === 0 ? (
                  <p className="text-xs text-muted">{t("frontends.codeComponents.repo.noMatches")}</p>
                ) : (
                  <div className="flex max-h-44 flex-col gap-1.5 overflow-y-auto">
                    {filtered.map((comp) => {
                      const key = `${comp.modulePath}::${comp.name}`;
                      const isSel = key === selectedKey;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => selectComponent(comp)}
                          data-selected={isSel ? "" : undefined}
                          className={cn(
                            "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-start transition-colors",
                            isSel ? "border-select bg-select-soft" : "border-line bg-panel hover:bg-surface",
                            focusRing,
                          )}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-mono text-xs font-semibold text-fg">{`<${comp.name} />`}</div>
                            <div className="truncate text-xs text-muted">{comp.modulePath}</div>
                          </div>
                          <Pill tone="neutral">{comp.framework}</Pill>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            ) : (
              <div className="flex flex-col gap-1 rounded-lg border border-line bg-surface p-4">
                <p className="text-sm font-semibold text-fg">{t("frontends.codeComponents.repo.emptyTitle")}</p>
                <p className="text-xs leading-relaxed text-muted">{t("frontends.codeComponents.repo.emptyBody")}</p>
              </div>
            )}

            {selected ? (
              <section className="flex flex-col gap-2.5 rounded-lg border border-line bg-panel p-3" data-testid="code-components-props">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-fg">
                    {t("frontends.codeComponents.repo.propsHeading", { name: selected.name })}
                  </h3>
                  <Pill tone="select">
                    {previewBase.trim()
                      ? t("frontends.codeComponents.repo.devServerBadge")
                      : t("frontends.codeComponents.repo.localPreviewBadge")}
                  </Pill>
                </div>

                {selected.props.length === 0 ? (
                  <p className="text-xs text-muted">{t("frontends.codeComponents.repo.noProps")}</p>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {selected.props.map((prop) =>
                      prop.type === "boolean" ? (
                        <Checkbox
                          key={prop.name}
                          label={prop.name}
                          checked={propValues[prop.name] === true}
                          onCheckedChange={(checked) =>
                            setPropValues((prev) => ({ ...prev, [prop.name]: checked === true }))
                          }
                        />
                      ) : (
                        <TextField
                          key={prop.name}
                          label={prop.name}
                          value={String(propValues[prop.name] ?? "")}
                          onChange={(e) => {
                            const raw = e.target.value;
                            const val: CodePropValue =
                              prop.type === "number" && raw.trim() !== "" && Number.isFinite(Number(raw)) ? Number(raw) : raw;
                            setPropValues((prev) => ({ ...prev, [prop.name]: val }));
                          }}
                        />
                      ),
                    )}
                  </div>
                )}

                <TextField
                  label={t("frontends.codeComponents.repo.previewBaseLabel")}
                  placeholder={t("frontends.codeComponents.repo.previewBasePlaceholder")}
                  value={previewBase}
                  onChange={(e) => setPreviewBase(e.target.value)}
                />
              </section>
            ) : null}
          </TabsPanel>

          <TabsPanel value="url" className="pt-2">
            <TextField
              label={t("frontends.codeComponents.url.srcLabel")}
              placeholder={t("frontends.codeComponents.url.srcPlaceholder")}
              value={urlSrc}
              onChange={(e) => setUrlSrc(e.target.value)}
              data-testid="code-components-url-src"
            />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <TextField
                label={t("frontends.codeComponents.url.componentLabel")}
                placeholder={t("frontends.codeComponents.url.componentPlaceholder")}
                value={urlComponent}
                onChange={(e) => setUrlComponent(e.target.value)}
                data-testid="code-components-url-component"
              />
              <TextField
                label={t("frontends.codeComponents.url.modulePathLabel")}
                placeholder={t("frontends.codeComponents.url.modulePathPlaceholder")}
                value={urlModulePath}
                onChange={(e) => setUrlModulePath(e.target.value)}
              />
            </div>
            <TextArea
              label={t("frontends.codeComponents.url.propsJsonLabel")}
              placeholder={t("frontends.codeComponents.url.propsJsonPlaceholder")}
              rows={3}
              value={urlPropsJson}
              onChange={(e) => setUrlPropsJson(e.target.value)}
              data-testid="code-components-url-props"
            />
          </TabsPanel>
        </Tabs>

        <div className="grid grid-cols-2 gap-2">
          <NumberField
            label={t("frontends.codeComponents.size.width")}
            incrementLabel={t("frontends.codeComponents.size.increase")}
            decrementLabel={t("frontends.codeComponents.size.decrease")}
            min={40}
            max={4000}
            value={width}
            onValueChange={(next) => typeof next === "number" && Number.isFinite(next) && setWidth(next)}
          />
          <NumberField
            label={t("frontends.codeComponents.size.height")}
            incrementLabel={t("frontends.codeComponents.size.increase")}
            decrementLabel={t("frontends.codeComponents.size.decrease")}
            min={32}
            max={4000}
            value={height}
            onValueChange={(next) => typeof next === "number" && Number.isFinite(next) && setHeight(next)}
          />
        </div>

        {error ? <NoticeCard status="danger" title={error} /> : null}
      </div>
    </Dialog>
  );
}
