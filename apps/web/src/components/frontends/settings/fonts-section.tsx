import { useVirtualizer } from "@tanstack/react-virtual";
import { AlertTriangle, Check, Copy, Download, Eye, EyeOff, Trash2, Type, Upload } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { useTranslation } from "react-i18next";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { EmptyIllustration } from "@/components/ui/empty-illustration";
import { EmptyState } from "@/components/ui/empty-state";
import { IconButton } from "@/components/ui/icon-button";
import { InlineNotice } from "@/components/ui/inline-notice";
import { SearchField } from "@/components/ui/search-field";
import { StatusLine } from "@/components/ui/status-line";
import { Switch } from "@/components/ui/switch";
import { Tooltip } from "@/components/ui/tooltip";
import { cn, focusRing } from "@/lib/utils";
import { backupSize } from "./model";
import { Card, useFailureText } from "./parts";
import type { FontGlyphsData, FontMetrics, GlyphDetailData, GlyphSummary, Outcome, UserFontEntry, WebFontsSettings } from "./types";

type GlyphCategory = "all" | "latin" | "symbols" | "unmapped";

const GLYPH_COLS = 7;
const GLYPH_ROW_HEIGHT = 64;

export type FontsSectionProps = {
  webFonts?: WebFontsSettings;
  onWebFontsChange?: (enabled: boolean) => Promise<Outcome>;
  fonts?: readonly UserFontEntry[];
  fontsError?: string | null;
  onImportFont?: (file: File) => Promise<Outcome<UserFontEntry>>;
  onDeleteFont?: (id: string) => Promise<Outcome>;
  getFontExportUrl?: (id: string) => string;
  onLoadFontGlyphs?: (id: string) => Promise<Outcome<FontGlyphsData>>;
  onLoadGlyphDetail?: (fontId: string, gid: number) => Promise<Outcome<GlyphDetailData>>;
};

function formatCodepoint(cp: number): string {
  return `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
}

function glyphChar(codepoints?: readonly number[]): string {
  const first = codepoints?.[0];
  if (first === undefined) return "";
  try {
    return String.fromCodePoint(first);
  } catch {
    return "";
  }
}

function matchesCategory(glyph: GlyphSummary, category: GlyphCategory): boolean {
  if (category === "all") return true;
  const cp = glyph.codepoints?.[0];
  if (category === "unmapped") return cp === undefined;
  if (cp === undefined) return false;
  if (category === "latin") return (cp >= 0x0020 && cp <= 0x024f) || (cp >= 0x1e00 && cp <= 0x1eff);
  // symbols & punctuation
  return (cp >= 0x2000 && cp <= 0x2bff) || (cp >= 0x0021 && cp <= 0x002f) || (cp >= 0x003a && cp <= 0x0040) || (cp >= 0x005b && cp <= 0x0060) || (cp >= 0x007b && cp <= 0x007e);
}

function matchesGlyphQuery(glyph: GlyphSummary, rawQuery: string): boolean {
  const q = rawQuery.trim();
  if (!q) return true;
  const lower = q.toLowerCase();
  if (glyph.name && glyph.name.toLowerCase().includes(lower)) return true;
  if (String(glyph.gid) === q || `#${glyph.gid}` === lower || `gid${glyph.gid}` === lower) return true;
  if (glyph.codepoints?.length) {
    for (const cp of glyph.codepoints) {
      const hex = cp.toString(16).toLowerCase();
      const padded = hex.padStart(4, "0");
      if (q.length === 1 && cp === q.codePointAt(0)) return true;
      if (lower === `u+${padded}` || lower === `u+${hex}` || padded.includes(lower.replace(/^u\+/, ""))) return true;
    }
  }
  return false;
}

function defaultGlyphFor(glyphs: readonly GlyphSummary[]): number | null {
  if (glyphs.length === 0) return null;
  const capA = glyphs.find((g) => g.codepoints?.includes(0x0041));
  if (capA) return capA.gid;
  const mapped = glyphs.find((g) => g.codepoints && g.codepoints.length > 0 && g.hasOutline);
  return (mapped ?? glyphs[0])!.gid;
}

function fmtNum(v: number): string {
  const rounded = Math.round(v * 100) / 100;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

export function FontsSection({ webFonts, onWebFontsChange, fonts, fontsError, onImportFont, onDeleteFont, getFontExportUrl, onLoadFontGlyphs, onLoadGlyphDetail }: FontsSectionProps) {
  const { t } = useTranslation();
  const failureText = useFailureText();
  const webFontsHeading = useId();
  const libraryHeading = useId();
  const inspectorHeading = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [webFontsPending, setWebFontsPending] = useState(false);
  const [webFontsError, setWebFontsError] = useState<string | null>(null);

  const [fontFilter, setFontFilter] = useState("");
  const [selectedFontId, setSelectedFontId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [deleting, setDeleting] = useState<UserFontEntry | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [glyphsState, setGlyphsState] = useState<{ fontId: string; loading: boolean; error: string | null; data: FontGlyphsData | null }>({
    fontId: "",
    loading: false,
    error: null,
    data: null,
  });
  const [selectedGid, setSelectedGid] = useState<number | null>(null);
  const [glyphDetailState, setGlyphDetailState] = useState<{ key: string; loading: boolean; error: string | null; data: GlyphDetailData | null }>({
    key: "",
    loading: false,
    error: null,
    data: null,
  });
  const [glyphQuery, setGlyphQuery] = useState("");
  const [glyphCategory, setGlyphCategory] = useState<GlyphCategory>("all");
  const [showGuides, setShowGuides] = useState(true);
  const [copiedChar, setCopiedChar] = useState(false);

  const list = fonts ?? [];
  const activeFont = useMemo(() => {
    if (list.length === 0) return null;
    if (selectedFontId) {
      const match = list.find((f) => f.id === selectedFontId);
      if (match) return match;
    }
    return list[0] ?? null;
  }, [list, selectedFontId]);

  const filteredFonts = useMemo(() => {
    const q = fontFilter.trim().toLowerCase();
    if (!q) return list;
    return list.filter((f) => f.family.toLowerCase().includes(q) || f.fileName.toLowerCase().includes(q) || f.format.toLowerCase().includes(q));
  }, [list, fontFilter]);

  useEffect(() => {
    if (!activeFont || !onLoadFontGlyphs) {
      setGlyphsState({ fontId: "", loading: false, error: null, data: null });
      setSelectedGid(null);
      return;
    }
    let cancelled = false;
    setGlyphsState({ fontId: activeFont.id, loading: true, error: null, data: null });
    setSelectedGid(null);
    setGlyphQuery("");
    setGlyphCategory("all");
    void onLoadFontGlyphs(activeFont.id).then((res) => {
      if (cancelled) return;
      if (res.ok) {
        setGlyphsState({ fontId: activeFont.id, loading: false, error: null, data: res.value });
        setSelectedGid(defaultGlyphFor(res.value.glyphs));
      } else {
        setGlyphsState({ fontId: activeFont.id, loading: false, error: failureText(res.failure) ?? t("frontends.settings.fonts.loadError"), data: null });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeFont?.id, onLoadFontGlyphs]);

  useEffect(() => {
    if (!activeFont || selectedGid === null || !onLoadGlyphDetail || !glyphsState.data?.glyphInspectionSupported) {
      setGlyphDetailState({ key: "", loading: false, error: null, data: null });
      return;
    }
    const key = `${activeFont.id}:${selectedGid}`;
    let cancelled = false;
    setGlyphDetailState((prev) => ({ key, loading: true, error: null, data: prev.key === key ? prev.data : null }));
    void onLoadGlyphDetail(activeFont.id, selectedGid).then((res) => {
      if (cancelled) return;
      if (res.ok) {
        setGlyphDetailState({ key, loading: false, error: null, data: res.value });
      } else {
        setGlyphDetailState({ key, loading: false, error: failureText(res.failure) ?? t("frontends.settings.fonts.glyphLoadError"), data: null });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeFont?.id, selectedGid, onLoadGlyphDetail, glyphsState.data?.glyphInspectionSupported]);

  const filteredGlyphs = useMemo(() => {
    const all = glyphsState.data?.glyphs ?? [];
    if (glyphCategory === "all" && !glyphQuery.trim()) return all;
    return all.filter((g) => matchesCategory(g, glyphCategory) && matchesGlyphQuery(g, glyphQuery));
  }, [glyphsState.data?.glyphs, glyphCategory, glyphQuery]);

  const [gridViewport, setGridViewport] = useState<HTMLDivElement | null>(null);
  const rowCount = Math.ceil(filteredGlyphs.length / GLYPH_COLS);
  const virtualized = rowCount > 24;
  const virtual = useVirtualizer({
    count: virtualized ? rowCount : 0,
    getScrollElement: () => gridViewport,
    estimateSize: () => GLYPH_ROW_HEIGHT,
    overscan: 4,
    initialRect: { width: 420, height: GLYPH_ROW_HEIGHT * 5 },
  });
  const rowsToRender = virtualized
    ? virtual.getVirtualItems().map((vRow) => ({ index: vRow.index, start: vRow.start, key: String(vRow.key) }))
    : Array.from({ length: rowCount }, (_, index) => ({ index, start: index * GLYPH_ROW_HEIGHT, key: String(index) }));

  const handleImportFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || !onImportFont) return;
    setImporting(true);
    setImportError(null);
    let lastImported: UserFontEntry | null = null;
    try {
      for (const file of Array.from(files)) {
        const res = await onImportFont(file);
        if (res.ok) {
          lastImported = res.value;
        } else {
          setImportError(res.failure.kind === "conflict" ? t("frontends.settings.fonts.duplicate") : (failureText(res.failure) ?? t("frontends.settings.fonts.importError")));
        }
      }
      if (lastImported) setSelectedFontId(lastImported.id);
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    void handleImportFiles(event.target.files);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    void handleImportFiles(event.dataTransfer.files);
  };

  const confirmDelete = async () => {
    if (!deleting || !onDeleteFont) return;
    setDeleteError(null);
    const id = deleting.id;
    const res = await onDeleteFont(id);
    if (res.ok) {
      setDeleting(null);
      if (selectedFontId === id) setSelectedFontId(null);
    } else {
      setDeleteError(failureText(res.failure) ?? t("frontends.settings.fonts.deleteError"));
    }
  };

  const copySelectedChar = () => {
    const ch = glyphChar(glyphDetailState.data?.codepoints);
    if (!ch || typeof navigator === "undefined" || !navigator.clipboard?.writeText) return;
    void navigator.clipboard.writeText(ch).then(() => {
      setCopiedChar(true);
      setTimeout(() => setCopiedChar(false), 1400);
    });
  };

  const toggleWebFonts = async (enabled: boolean) => {
    if (!onWebFontsChange) return;
    setWebFontsPending(true);
    setWebFontsError(null);
    const res = await onWebFontsChange(enabled);
    setWebFontsPending(false);
    if (!res.ok) setWebFontsError(failureText(res.failure) ?? t("frontends.settings.fonts.webFontsError"));
  };

  return (
    <>
      {webFonts ? (
        <Card
          labelledBy={webFontsHeading}
          title={t("frontends.settings.fonts.webFontsTitle")}
          description={t("frontends.settings.fonts.webFontsDescription")}
          aside={
            <Switch
              aria-label={t("frontends.settings.fonts.webFontsToggle")}
              checked={webFonts.enabled}
              disabled={!webFonts.canChange || !onWebFontsChange || webFontsPending}
              onCheckedChange={(checked) => void toggleWebFonts(checked === true)}
            />
          }
        >
          <div className={cn("rounded-lg border px-3.5 py-2.5", webFonts.enabled ? "border-line bg-green-soft/60" : "border-line bg-bg")}>
            <StatusLine
              on={webFonts.enabled}
              text={webFonts.enabled ? t("frontends.settings.fonts.webFontsOnStatus") : t("frontends.settings.fonts.webFontsOffStatus")}
              className="font-medium"
            />
          </div>
          {webFontsError ? <InlineNotice tone="error">{webFontsError}</InlineNotice> : null}
        </Card>
      ) : null}
      <div
        onDragOver={(e) => {
          if (!onImportFont) return;
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
      >
        <Card
          labelledBy={libraryHeading}
          title={
            <span className="inline-flex items-center gap-2">
              {t("frontends.settings.fonts.libraryTitle")}
              <span className="rounded-full bg-surface px-2 py-0.5 text-xs font-semibold text-muted">
                {t("frontends.settings.fonts.count", { count: list.length })}
              </span>
            </span>
          }
          description={t("frontends.settings.fonts.libraryDescription")}
          className={cn(dragOver && "border-select bg-select-soft/30")}
          aside={
            onImportFont ? (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
                  multiple
                  className="sr-only"
                  aria-label={t("frontends.settings.fonts.importInput")}
                  onChange={onFileChange}
                />
                <Button variant="primary" size="sm" disabled={importing} onClick={() => fileInputRef.current?.click()}>
                  <Upload aria-hidden="true" className="size-3.5" />
                  {importing ? t("frontends.settings.working") : t("frontends.settings.fonts.import")}
                </Button>
              </>
            ) : null
          }
        >
          {fontsError ? <InlineNotice tone="error">{fontsError}</InlineNotice> : null}
          {importError ? <InlineNotice tone="error">{importError}</InlineNotice> : null}

          {list.length >= 2 ? (
            <SearchField
              value={fontFilter}
              onValueChange={setFontFilter}
              placeholder={t("frontends.settings.fonts.searchFonts")}
              aria-label={t("frontends.settings.fonts.searchFonts")}
              clearLabel={t("frontends.settings.close")}
            />
          ) : null}

          {fonts === undefined ? (
            <p className="text-sm text-muted">{t("frontends.settings.fonts.loading")}</p>
          ) : list.length === 0 ? (
            <EmptyState
              illustration={<EmptyIllustration kind="first-use" />}
              title={t("frontends.settings.fonts.emptyTitle")}
              description={t("frontends.settings.fonts.emptyBody")}
              action={
                onImportFont ? (
                  <Button variant="secondary" size="sm" disabled={importing} onClick={() => fileInputRef.current?.click()}>
                    <Upload aria-hidden="true" className="size-3.5" />
                    {t("frontends.settings.fonts.import")}
                  </Button>
                ) : undefined
              }
            />
          ) : filteredFonts.length === 0 ? (
            <EmptyState
              size="sm"
              illustration={<EmptyIllustration kind="no-results" scale={0.65} />}
              title={t("frontends.settings.fonts.noMatch")}
            />
          ) : (
            <ul role="list" aria-label={t("frontends.settings.fonts.listLabel")} className="flex flex-col gap-2">
              {filteredFonts.map((font) => {
                const selected = activeFont?.id === font.id;
                const exportUrl = getFontExportUrl?.(font.id);
                const licenseWarn = font.embedding === "restricted" || font.embedding === "bitmap-only" || font.noSubsetting;
                return (
                  <li
                    key={font.id}
                    data-font-id={font.id}
                    data-selected={selected ? "" : undefined}
                    className={cn(
                      "flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2.5 transition-colors",
                      selected ? "border-select bg-select-soft/50" : "border-line bg-bg hover:bg-surface/60",
                    )}
                  >
                    <div
                      aria-hidden="true"
                      className="flex size-10 shrink-0 items-center justify-center rounded-md border border-line bg-panel text-base font-bold text-fg"
                    >
                      Aa
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-bold text-fg">{font.family}</span>
                        <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-semibold uppercase text-muted">{font.format}</span>
                        {licenseWarn ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-yellow-soft px-2 py-0.5 text-[11px] font-semibold text-yellow-soft-ink">
                            <AlertTriangle aria-hidden="true" className="size-3" />
                            {font.embedding === "restricted"
                              ? t("frontends.settings.fonts.restricted")
                              : font.noSubsetting
                                ? t("frontends.settings.fonts.noSubsetting")
                                : t("frontends.settings.fonts.bitmapOnly")}
                          </span>
                        ) : null}
                      </div>
                      <p className="truncate text-xs text-muted">
                        {t("frontends.settings.fonts.rowMeta", {
                          weight: font.weight,
                          style: font.italic ? t("frontends.settings.fonts.italic") : t("frontends.settings.fonts.regular"),
                          glyphs: font.glyphCount,
                          size: backupSize(font.bytes),
                        })}
                        {font.upem > 0 ? ` · UPEM ${font.upem}` : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        size="sm"
                        variant={selected ? "primary" : "secondary"}
                        aria-pressed={selected}
                        onClick={() => setSelectedFontId(font.id)}
                        className="px-2.5 text-xs"
                      >
                        {t("frontends.settings.fonts.glyphsButton")}
                      </Button>
                      {exportUrl ? (
                        <Tooltip content={t("frontends.settings.fonts.export")} side="bottom">
                          <a
                            href={exportUrl}
                            download={font.fileName}
                            aria-label={t("frontends.settings.fonts.exportFont", { name: font.family })}
                            className={cn(
                              "inline-flex size-7 items-center justify-center rounded-md border border-line bg-panel text-fg transition-colors hover:bg-surface",
                              focusRing,
                            )}
                          >
                            <Download aria-hidden="true" className="size-3.5" />
                          </a>
                        </Tooltip>
                      ) : null}
                      {onDeleteFont ? (
                        <Tooltip content={t("frontends.settings.fonts.remove")} side="bottom">
                          <IconButton
                            size="sm"
                            aria-label={t("frontends.settings.fonts.removeFont", { name: font.family })}
                            onClick={() => {
                              setDeleteError(null);
                              setDeleting(font);
                            }}
                            className="text-red-ink hover:bg-red-soft"
                          >
                            <Trash2 aria-hidden="true" className="size-3.5" />
                          </IconButton>
                        </Tooltip>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      {activeFont ? (
        <Card
          labelledBy={inspectorHeading}
          leading={<Type aria-hidden="true" className="size-4 text-select-ink" />}
          title={t("frontends.settings.fonts.inspectorTitle", { name: activeFont.family })}
          aside={
            glyphsState.data && glyphsState.data.features.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1" aria-label={t("frontends.settings.fonts.features")}>
                {glyphsState.data.features.slice(0, 8).map((tag) => (
                  <span key={tag} className="rounded-full bg-select-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-select-ink">
                    {tag}
                  </span>
                ))}
                {glyphsState.data.features.length > 8 ? (
                  <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-semibold text-muted">
                    +{glyphsState.data.features.length - 8}
                  </span>
                ) : null}
              </div>
            ) : null
          }
        >
          {activeFont.warnings.length > 0 ? (
            <div className="flex flex-col gap-1">
              {activeFont.warnings.map((w, idx) => (
                <InlineNotice key={idx} tone="warning">
                  {w}
                </InlineNotice>
              ))}
            </div>
          ) : null}

          {glyphsState.loading ? (
            <p className="text-sm text-muted">{t("frontends.settings.fonts.loadingGlyphs")}</p>
          ) : glyphsState.error ? (
            <InlineNotice tone="error">{glyphsState.error}</InlineNotice>
          ) : glyphsState.data && !glyphsState.data.glyphInspectionSupported ? (
            <EmptyState
              size="sm"
              illustration={<EmptyIllustration kind="empty" scale={0.6} />}
              title={t("frontends.settings.fonts.unsupportedGlyphs")}
            />
          ) : glyphsState.data ? (
            <>
              <FontMetricsStrip metrics={glyphsState.data.metrics} axes={glyphsState.data.axes} />

              <div className="grid grid-cols-1 gap-4 border-t border-line pt-3.5 lg:grid-cols-[minmax(0,1fr)_320px]">
                <div className="flex min-w-0 flex-col gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="min-w-44 flex-1">
                      <SearchField
                        value={glyphQuery}
                        onValueChange={setGlyphQuery}
                        placeholder={t("frontends.settings.fonts.searchGlyphs")}
                        aria-label={t("frontends.settings.fonts.searchGlyphs")}
                        clearLabel={t("frontends.settings.close")}
                      />
                    </div>
                    <div role="group" aria-label={t("frontends.settings.fonts.categoryLabel")} className="flex flex-wrap items-center gap-1">
                      {(["all", "latin", "symbols", "unmapped"] as const).map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          aria-pressed={glyphCategory === cat}
                          onClick={() => setGlyphCategory(cat)}
                          className={cn(
                            "cursor-pointer rounded-md border px-2 py-1 text-xs font-medium transition-colors",
                            focusRing,
                            glyphCategory === cat ? "border-select bg-select-soft text-select-ink" : "border-line bg-bg text-muted hover:text-fg",
                          )}
                        >
                          {t(`frontends.settings.fonts.categories.${cat}`)}
                        </button>
                      ))}
                    </div>
                  </div>

                  <p className="text-xs text-muted">
                    {t("frontends.settings.fonts.glyphCountShown", { shown: filteredGlyphs.length, total: glyphsState.data.glyphs.length })}
                  </p>

                  {filteredGlyphs.length === 0 ? (
                    <EmptyState
                      size="sm"
                      illustration={<EmptyIllustration kind="no-results" scale={0.65} />}
                      title={t("frontends.settings.fonts.noGlyphMatch")}
                    />
                  ) : (
                    <div
                      ref={setGridViewport}
                      role="listbox"
                      aria-label={t("frontends.settings.fonts.glyphGrid")}
                      className="h-[312px] overflow-auto rounded-lg border border-line bg-bg p-2"
                    >
                      <div style={{ height: `${virtualized ? virtual.getTotalSize() : rowCount * GLYPH_ROW_HEIGHT}px`, position: "relative" }}>
                        {rowsToRender.map((vRow) => {
                          const start = vRow.index * GLYPH_COLS;
                          const slice = filteredGlyphs.slice(start, start + GLYPH_COLS);
                          return (
                            <div
                              key={vRow.key}
                              style={{
                                position: "absolute",
                                top: 0,
                                left: 0,
                                width: "100%",
                                height: `${GLYPH_ROW_HEIGHT}px`,
                                transform: `translateY(${vRow.start}px)`,
                              }}
                              className="grid grid-cols-7 gap-1.5 pb-1.5"
                            >
                              {slice.map((g) => {
                                const ch = glyphChar(g.codepoints);
                                const primaryCp = g.codepoints?.[0];
                                const isSelected = selectedGid === g.gid;
                                const label = primaryCp !== undefined ? `${ch || formatCodepoint(primaryCp)} (${formatCodepoint(primaryCp)}, GID ${g.gid})` : `${g.name || `#${g.gid}`} (GID ${g.gid})`;
                                return (
                                  <button
                                    key={g.gid}
                                    type="button"
                                    role="option"
                                    aria-selected={isSelected}
                                    aria-label={label}
                                    data-gid={g.gid}
                                    onClick={() => setSelectedGid(g.gid)}
                                    className={cn(
                                      "flex cursor-pointer flex-col items-center justify-center rounded-md border px-1 py-1 transition-colors",
                                      focusRing,
                                      isSelected ? "border-select bg-select-soft text-fg" : "border-line bg-panel text-fg hover:bg-surface",
                                    )}
                                  >
                                    <span className="truncate text-lg leading-none font-medium">{ch || (g.name ? g.name.slice(0, 3) : `#${g.gid}`)}</span>
                                    <span className={cn("mt-1 font-mono text-[10px]", isSelected ? "text-select-ink" : "text-muted")}>
                                      {primaryCp !== undefined ? primaryCp.toString(16).toUpperCase().padStart(4, "0") : `#${g.gid}`}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex min-w-0 flex-col gap-3">
                  <GlyphStage
                    metrics={glyphsState.data.metrics}
                    glyph={glyphDetailState.data}
                    loading={glyphDetailState.loading}
                    error={glyphDetailState.error}
                    showGuides={showGuides}
                    onToggleGuides={() => setShowGuides((v) => !v)}
                  />
                  {glyphDetailState.data ? (
                    <GlyphParametersTable
                      glyph={glyphDetailState.data}
                      copiedChar={copiedChar}
                      onCopyChar={copySelectedChar}
                    />
                  ) : null}
                </div>
              </div>
            </>
          ) : null}
        </Card>
      ) : null}

      {deleting ? (
        <AlertDialog
          open
          onOpenChange={(next) => {
            if (!next) setDeleting(null);
          }}
          pendingAnnouncement={t("frontends.settings.working")}
          title={t("frontends.settings.fonts.deleteTitle", { name: deleting.family })}
          description={deleteError ?? t("frontends.settings.fonts.deleteDescription")}
          confirmLabel={t("frontends.settings.fonts.deleteConfirm")}
          cancelLabel={t("frontends.settings.cancel")}
          onConfirm={() => void confirmDelete()}
        />
      ) : null}
    </>
  );
}

function FontMetricsStrip({ metrics, axes }: { metrics: FontMetrics; axes: readonly { tag: string; min: number; default: number; max: number }[] }) {
  const { t } = useTranslation();
  const pills = [
    `UPEM ${metrics.upem}`,
    `${t("frontends.settings.fonts.metrics.ascender")} ${fmtNum(metrics.ascender)}`,
    `${t("frontends.settings.fonts.metrics.descender")} ${fmtNum(metrics.descender)}`,
    ...(metrics.capHeight ? [`${t("frontends.settings.fonts.metrics.capHeight")} ${fmtNum(metrics.capHeight)}`] : []),
    ...(metrics.xHeight ? [`${t("frontends.settings.fonts.metrics.xHeight")} ${fmtNum(metrics.xHeight)}`] : []),
    `${t("frontends.settings.fonts.metrics.lineGap")} ${fmtNum(metrics.lineGap)}`,
    ...(metrics.isMonospace ? [t("frontends.settings.fonts.metrics.monospace")] : []),
  ];
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5" aria-label={t("frontends.settings.fonts.metricsLabel")}>
        {pills.map((label) => (
          <span key={label} className="rounded-full bg-surface px-2.5 py-0.5 font-mono text-xs font-medium text-fg">
            {label}
          </span>
        ))}
      </div>
      {axes.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5" aria-label={t("frontends.settings.fonts.axesLabel")}>
          <span className="text-xs font-medium text-muted">{t("frontends.settings.fonts.variableAxes")}:</span>
          {axes.map((axis) => (
            <span key={axis.tag} className="rounded-full bg-select-soft px-2.5 py-0.5 font-mono text-xs font-semibold text-select-ink">
              {axis.tag} {fmtNum(axis.min)}–{fmtNum(axis.max)} ({fmtNum(axis.default)})
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function GlyphStage({
  metrics,
  glyph,
  loading,
  error,
  showGuides,
  onToggleGuides,
}: {
  metrics: FontMetrics;
  glyph: GlyphDetailData | null;
  loading: boolean;
  error: string | null;
  showGuides: boolean;
  onToggleGuides: () => void;
}) {
  const { t } = useTranslation();
  const upem = Math.max(metrics.upem || 1000, 1);
  const asc = metrics.ascender > 0 ? metrics.ascender : upem * 0.8;
  const desc = metrics.descender < 0 ? metrics.descender : -upem * 0.2;
  const adv = glyph?.advance ?? upem * 0.6;
  const minX = Math.min(0, glyph?.xMin ?? 0) - upem * 0.18;
  const maxX = Math.max(adv, glyph?.xMax ?? adv, upem * 0.5) + upem * 0.18;
  const topY = -Math.max(asc, glyph?.yMax ?? asc) - upem * 0.14;
  const botY = -Math.min(desc, glyph?.yMin ?? desc) + upem * 0.14;
  const vbWidth = Math.max(maxX - minX, 1);
  const vbHeight = Math.max(botY - topY, 1);
  const stroke = Math.max(vbHeight / 210, 1);

  return (
    <div className="relative flex h-[212px] items-center justify-center overflow-hidden rounded-lg border border-line bg-bg">
      <div className="absolute end-2 top-2 z-10">
        <Tooltip content={showGuides ? t("frontends.settings.fonts.hideGuides") : t("frontends.settings.fonts.showGuides")} side="bottom">
          <IconButton size="xs" aria-label={showGuides ? t("frontends.settings.fonts.hideGuides") : t("frontends.settings.fonts.showGuides")} onClick={onToggleGuides}>
            {showGuides ? <Eye aria-hidden="true" className="size-3.5" /> : <EyeOff aria-hidden="true" className="size-3.5" />}
          </IconButton>
        </Tooltip>
      </div>
      {error ? (
        <p role="alert" className="px-4 text-center text-xs text-red-ink">
          {error}
        </p>
      ) : loading && !glyph ? (
        <p className="text-xs text-muted">{t("frontends.settings.fonts.loadingGlyph")}</p>
      ) : glyph ? (
        <svg
          role="img"
          aria-label={t("frontends.settings.fonts.glyphPreview", { gid: glyph.gid })}
          viewBox={`${minX} ${topY} ${vbWidth} ${vbHeight}`}
          className="h-full w-full text-fg"
          preserveAspectRatio="xMidYMid meet"
        >
          {showGuides ? (
            <g className="text-muted">
              {glyph.hasOutline && glyph.lsb > 0 ? (
                <rect x={0} y={-asc} width={glyph.lsb} height={asc - desc} className="fill-select/12" />
              ) : null}
              {glyph.hasOutline && glyph.rsb > 0 ? (
                <rect x={glyph.xMax} y={-asc} width={glyph.rsb} height={asc - desc} className="fill-select/12" />
              ) : null}
              <line x1={minX} y1={-asc} x2={maxX} y2={-asc} stroke="currentColor" strokeOpacity={0.3} strokeWidth={stroke} strokeDasharray={`${stroke * 4} ${stroke * 3}`} />
              {metrics.capHeight > 0 ? (
                <line x1={minX} y1={-metrics.capHeight} x2={maxX} y2={-metrics.capHeight} className="stroke-select" strokeOpacity={0.55} strokeWidth={stroke} />
              ) : null}
              {metrics.xHeight > 0 ? (
                <line x1={minX} y1={-metrics.xHeight} x2={maxX} y2={-metrics.xHeight} stroke="currentColor" strokeOpacity={0.28} strokeWidth={stroke} strokeDasharray={`${stroke * 3} ${stroke * 3}`} />
              ) : null}
              <line x1={minX} y1={0} x2={maxX} y2={0} className="stroke-select" strokeOpacity={0.85} strokeWidth={stroke * 1.4} />
              <line x1={minX} y1={-desc} x2={maxX} y2={-desc} stroke="currentColor" strokeOpacity={0.3} strokeWidth={stroke} strokeDasharray={`${stroke * 4} ${stroke * 3}`} />
              <line x1={0} y1={topY} x2={0} y2={botY} stroke="currentColor" strokeOpacity={0.35} strokeWidth={stroke} />
              <line x1={adv} y1={topY} x2={adv} y2={botY} stroke="currentColor" strokeOpacity={0.35} strokeWidth={stroke} />
              {glyph.hasOutline ? (
                <rect
                  x={glyph.xMin}
                  y={-glyph.yMax}
                  width={Math.max(glyph.width, 0)}
                  height={Math.max(glyph.height, 0)}
                  fill="none"
                  className="stroke-select"
                  strokeOpacity={0.45}
                  strokeWidth={stroke}
                  strokeDasharray={`${stroke * 3} ${stroke * 2}`}
                />
              ) : null}
            </g>
          ) : null}
          {glyph.path ? <path d={glyph.path} fill="currentColor" /> : null}
        </svg>
      ) : (
        <p className="text-xs text-muted">{t("frontends.settings.fonts.selectGlyph")}</p>
      )}
    </div>
  );
}

function GlyphParametersTable({ glyph, copiedChar, onCopyChar }: { glyph: GlyphDetailData; copiedChar: boolean; onCopyChar: () => void }) {
  const { t } = useTranslation();
  const ch = glyphChar(glyph.codepoints);
  const codepointsText = glyph.codepoints?.length ? glyph.codepoints.map(formatCodepoint).join(", ") : t("frontends.settings.fonts.unmapped");

  return (
    <dl aria-label={t("frontends.settings.fonts.paramsLabel")} className="flex flex-col gap-1.5 rounded-lg border border-line bg-bg px-3 py-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <dt className="text-muted">{t("frontends.settings.fonts.params.unicode")}</dt>
        <dd className="inline-flex items-center gap-1.5 font-mono font-semibold text-fg">
          {ch ? <span className="text-sm">{ch}</span> : null}
          <span>{codepointsText}</span>
          {ch ? (
            <IconButton size="xs" aria-label={t("frontends.settings.fonts.copyChar")} onClick={onCopyChar}>
              {copiedChar ? <Check aria-hidden="true" className="size-3 text-select-ink" /> : <Copy aria-hidden="true" className="size-3" />}
            </IconButton>
          ) : null}
        </dd>
      </div>
      <div className="flex items-center justify-between gap-2">
        <dt className="text-muted">{t("frontends.settings.fonts.params.gidName")}</dt>
        <dd className="truncate font-mono font-semibold text-fg">
          #{glyph.gid}
          {glyph.name ? ` · ${glyph.name}` : ""}
        </dd>
      </div>
      <div className="flex items-center justify-between gap-2">
        <dt className="text-muted">{t("frontends.settings.fonts.params.advance")}</dt>
        <dd className="font-mono font-semibold text-fg">{fmtNum(glyph.advance)} u</dd>
      </div>
      <div className="flex items-center justify-between gap-2">
        <dt className="text-muted">{t("frontends.settings.fonts.params.bearings")}</dt>
        <dd className="font-mono font-semibold text-fg">
          {glyph.hasOutline ? `${fmtNum(glyph.lsb)} u / ${fmtNum(glyph.rsb)} u` : "—"}
        </dd>
      </div>
      <div className="flex items-center justify-between gap-2">
        <dt className="text-muted">{t("frontends.settings.fonts.params.dimensions")}</dt>
        <dd className="font-mono font-semibold text-fg">
          {glyph.hasOutline ? `${fmtNum(glyph.width)} × ${fmtNum(glyph.height)} u` : "—"}
        </dd>
      </div>
      <div className="flex items-center justify-between gap-2">
        <dt className="text-muted">{t("frontends.settings.fonts.params.bbox")}</dt>
        <dd className="font-mono font-semibold text-fg">
          {glyph.hasOutline ? `${fmtNum(glyph.xMin)}, ${fmtNum(glyph.yMin)}, ${fmtNum(glyph.xMax)}, ${fmtNum(glyph.yMax)}` : "—"}
        </dd>
      </div>
    </dl>
  );
}
