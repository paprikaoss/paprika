import type { FontAsset, FontEmbedding, FontFormat } from "@paprika/core";
import { formatFileSize } from "@ui-sdk/react/file-input";
import { Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyIllustration } from "@/components/ui/empty-illustration";
import { EmptyState } from "@/components/ui/empty-state";
import { IconButton } from "@/components/ui/icon-button";
import { ImportDropzone } from "@/components/ui/import-dropzone";
import { NoticeCard } from "@/components/ui/notice-card";
import { Select, type SelectOption } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Tag, type TagProps } from "@/components/ui/tag";
import { TextField } from "@/components/ui/text-field";
import { errorMessageOr } from "@/lib/use-async-action";
import { cn } from "@/lib/utils";
import { fontAssetSlug } from "./slug";
import { FONT_ACCEPT, MAX_FONT_BYTES, type FontImportDialogProps, type InspectedFontResult } from "./types";

type StagedFont = {
  id: string;
  inspected: InspectedFontResult;
  family: string;
  weight: number;
  italic: boolean;
};

const WEIGHT_KEYS = [
  [100, "frontends.fontImport.weights.w100"],
  [200, "frontends.fontImport.weights.w200"],
  [300, "frontends.fontImport.weights.w300"],
  [400, "frontends.fontImport.weights.w400"],
  [500, "frontends.fontImport.weights.w500"],
  [600, "frontends.fontImport.weights.w600"],
  [700, "frontends.fontImport.weights.w700"],
  [800, "frontends.fontImport.weights.w800"],
  [900, "frontends.fontImport.weights.w900"],
] as const;

type BadgeSpec =
  | { kind: "woff2"; tone: TagProps["tone"] }
  | { kind: "restricted"; code?: string; tone: TagProps["tone"] }
  | { kind: "bitmap"; code?: string; tone: TagProps["tone"] }
  | { kind: "installable" | "editable" | "previewPrint"; tone: TagProps["tone"] };

function licenseBadgeSpec(
  format: FontFormat,
  embedding: FontEmbedding | undefined,
  fsType: number | undefined,
  detailed: boolean,
): BadgeSpec | null {
  if (format === "woff2") return { kind: "woff2", tone: "yellow" };
  const code = detailed && fsType !== undefined ? `0x${fsType.toString(16).padStart(4, "0")}` : undefined;
  switch (embedding) {
    case "restricted":
      return { kind: "restricted", code, tone: "yellow" };
    case "bitmap-only":
      return { kind: "bitmap", code, tone: "yellow" };
    case "installable":
      return { kind: "installable", tone: "green" };
    case "editable":
      return { kind: "editable", tone: "neutral" };
    case "preview-print":
      return { kind: "previewPrint", tone: "neutral" };
    default:
      return null;
  }
}

export function FontImportDialog({
  open,
  onOpenChange,
  fonts,
  onInspectFile,
  onImportFonts,
  onRemoveFont,
  maxFileSize = MAX_FONT_BYTES,
}: FontImportDialogProps) {
  const { t, i18n } = useTranslation();
  const [staged, setStaged] = useState<StagedFont[]>([]);
  const [inspectingCount, setInspectingCount] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [removingKey, setRemovingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const counter = useRef(0);
  const sessionRef = useRef(0);
  const installedRemoveRefs = useRef(new Map<string, HTMLButtonElement | null>());
  const stagedRemoveRefs = useRef(new Map<string, HTMLButtonElement | null>());
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) return;
    sessionRef.current += 1;
    setStaged([]);
    setInspectingCount(0);
    setSubmitting(false);
    setRemovingKey(null);
    setError(null);
  }, [open]);

  const weightOptions: SelectOption[] = useMemo(
    () => WEIGHT_KEYS.map(([w, key]) => ({ value: String(w), label: t(key) })),
    [t],
  );
  const styleOptions: SelectOption[] = useMemo(
    () => [
      { value: "normal", label: t("frontends.fontImport.styles.normal") },
      { value: "italic", label: t("frontends.fontImport.styles.italic") },
    ],
    [t],
  );

  const focusFallback = () => {
    const focusable = bodyRef.current?.querySelector<HTMLElement>('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])');
    focusable?.focus();
  };

  const handleAddFiles = async (files: File[]) => {
    if (files.length === 0) return;
    const session = sessionRef.current;
    setError(null);
    setInspectingCount((n) => n + files.length);
    const next: StagedFont[] = [];
    const errors: string[] = [];
    for (const file of files) {
      try {
        const inspected = await onInspectFile(file);
        if (sessionRef.current !== session) return;
        next.push({
          id: `sf-${counter.current++}`,
          inspected,
          family: inspected.family,
          weight: inspected.weight,
          italic: inspected.italic,
        });
      } catch (reason) {
        if (sessionRef.current !== session) return;
        errors.push(`${file.name}: ${errorMessageOr(reason, t("frontends.fontImport.errors.invalid"))}`);
      }
    }
    if (sessionRef.current !== session) return;
    setInspectingCount((n) => Math.max(0, n - files.length));
    if (next.length > 0) setStaged((current) => [...current, ...next]);
    if (errors.length > 0) setError(errors.join(" · "));
  };

  const handleReject = (rejected: { file: File; reasons: string[] }[]) => {
    if (rejected.length === 0) return;
    const maxLabel = formatFileSize(maxFileSize, i18n.language);
    const messages = rejected.map(({ file, reasons }) => {
      if (reasons.includes("file-too-large")) {
        return t("frontends.fontImport.errors.tooLarge", { name: file.name, size: maxLabel });
      }
      return t("frontends.fontImport.errors.unsupported", { name: file.name, size: maxLabel });
    });
    setError(messages.join(" · "));
  };

  const updateStaged = (id: string, patch: Partial<Pick<StagedFont, "family" | "weight" | "italic">>) => {
    setStaged((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const removeStaged = (id: string) => {
    const idx = staged.findIndex((item) => item.id === id);
    const remaining = staged.filter((item) => item.id !== id);
    setStaged(remaining);
    queueMicrotask(() => {
      const nextItem = remaining[idx] ?? remaining[idx - 1];
      if (nextItem) stagedRemoveRefs.current.get(nextItem.id)?.focus();
      else focusFallback();
    });
  };

  const handleRemoveInstalled = async (key: string, family: string) => {
    const idx = fonts.findIndex((item) => item.key === key);
    const neighbor = fonts[idx + 1] ?? fonts[idx - 1];
    setRemovingKey(key);
    setError(null);
    try {
      await onRemoveFont(key, family);
      queueMicrotask(() => {
        if (neighbor) installedRemoveRefs.current.get(neighbor.key)?.focus();
        else focusFallback();
      });
    } catch (reason) {
      setError(errorMessageOr(reason, t("frontends.fontImport.errors.removeFailed")));
    } finally {
      setRemovingKey(null);
    }
  };

  const handleImport = async () => {
    if (staged.length === 0 || submitting || inspectingCount > 0) return;
    const payload: Record<string, FontAsset> = {};
    const families = new Set<string>();
    for (const item of staged) {
      const family = item.family.trim();
      if (!family) return;
      families.add(family);
      const baseSlug = fontAssetSlug(family, item.weight, item.italic);
      let key = baseSlug;
      let suffix = 2;
      while (Object.hasOwn(payload, key)) {
        key = `${baseSlug.slice(0, 96)}-${suffix++}`;
      }
      const asset: FontAsset = {
        family,
        weight: item.weight,
        italic: item.italic,
        format: item.inspected.format,
        src: item.inspected.src,
        fileName: item.inspected.fileName,
      };
      if (item.inspected.fsType !== undefined) asset.fsType = item.inspected.fsType;
      if (item.inspected.embedding !== undefined) asset.embedding = item.inspected.embedding;
      if (item.inspected.noSubsetting !== undefined) asset.noSubsetting = item.inspected.noSubsetting;
      payload[key] = asset;
    }

    setSubmitting(true);
    setError(null);
    try {
      await onImportFonts(payload, [...families]);
      setStaged([]);
      onOpenChange(false);
    } catch (reason) {
      setError(errorMessageOr(reason, t("frontends.fontImport.errors.importFailed")));
    } finally {
      setSubmitting(false);
    }
  };

  const badgeLabel = (spec: BadgeSpec): string => {
    switch (spec.kind) {
      case "woff2":
        return t("frontends.fontImport.badges.woff2Only");
      case "restricted":
        return spec.code ? t("frontends.fontImport.badges.restrictedCode", { code: spec.code }) : t("frontends.fontImport.badges.restricted");
      case "bitmap":
        return spec.code ? t("frontends.fontImport.badges.bitmapCode", { code: spec.code }) : t("frontends.fontImport.badges.bitmapOnly");
      case "installable":
        return t("frontends.fontImport.badges.installable");
      case "editable":
        return t("frontends.fontImport.badges.editable");
      case "previewPrint":
        return t("frontends.fontImport.badges.previewPrint");
    }
  };

  const reviewMode = staged.length > 0;
  const allWarnings = useMemo(
    () => staged.flatMap((item) => item.inspected.warnings.map((text) => ({ fileName: item.inspected.fileName, text }))),
    [staged],
  );
  const canImport = reviewMode && !submitting && inspectingCount === 0 && staged.every((item) => item.family.trim().length > 0);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      pendingAnnouncement={t("frontends.fontImport.pending")}
      title={reviewMode ? t("frontends.fontImport.reviewTitle") : t("frontends.fontImport.title")}
      description={reviewMode ? t("frontends.fontImport.reviewDescription") : t("frontends.fontImport.description", { size: formatFileSize(maxFileSize, i18n.language) })}
      closeLabel={t("frontends.fontImport.close")}
      className="w-full max-w-[600px]"
      footer={
        reviewMode ? (
          <>
            <Button type="button" variant="secondary" disabled={submitting} onClick={() => setStaged([])}>
              {t("frontends.fontImport.actions.cancel")}
            </Button>
            <Button type="button" variant="primary" disabled={!canImport} onClick={() => void handleImport()}>
              {submitting ? t("frontends.fontImport.actions.importing") : t("frontends.fontImport.actions.importCount", { count: staged.length })}
            </Button>
          </>
        ) : (
          <div className="flex w-full items-center justify-between gap-3">
            <p className="text-xs text-muted">{t("frontends.fontImport.undoHint")}</p>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              {t("frontends.fontImport.actions.done")}
            </Button>
          </div>
        )
      }
    >
      <div ref={bodyRef} className="flex flex-col gap-3">
        {!reviewMode ? (
          <ImportDropzone
            multiple
            accept={[...FONT_ACCEPT]}
            maxSize={maxFileSize}
            onValueChange={(_, details) => {
              if (details.added.length > 0) void handleAddFiles(details.added);
            }}
            onReject={handleReject}
            announcement={(change) =>
              [
                change.added.length > 0 ? t("frontends.fontImport.dropzone.announcementAdded", { count: change.added.length }) : "",
                change.rejected.length > 0 ? t("frontends.fontImport.dropzone.announcementRejected", { count: change.rejected.length }) : "",
              ]
                .filter(Boolean)
                .join(" ") || null
            }
            prompt={t("frontends.fontImport.dropzone.prompt")}
            draggingPrompt={t("frontends.fontImport.dropzone.dragging")}
            errorPrompt={t("frontends.fontImport.dropzone.rejected")}
            formats={t("frontends.fontImport.dropzone.formats")}
            browseLabel={t("frontends.fontImport.dropzone.browse")}
            className="w-full"
          />
        ) : null}

        {inspectingCount > 0 ? (
          <div role="status" className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-muted">
            <Spinner className="size-4" />
            <span>{t("frontends.fontImport.inspecting", { count: inspectingCount })}</span>
          </div>
        ) : null}

        {error ? (
          <NoticeCard
            variant="band"
            status="danger"
            role="alert"
            title={t("frontends.fontImport.errors.title")}
            closeLabel={t("frontends.fontImport.errors.dismiss")}
            onClose={() => setError(null)}
          >
            {error}
          </NoticeCard>
        ) : null}

        {reviewMode ? (
          <>
            <ul aria-label={t("frontends.fontImport.reviewList")} className="flex max-h-72 flex-col gap-2.5 overflow-y-auto pe-1">
              {staged.map((item) => {
                const badge = licenseBadgeSpec(item.inspected.format, item.inspected.embedding, item.inspected.fsType, true);
                const hasWarn = item.inspected.warnings.length > 0;
                const size = formatFileSize(item.inspected.bytes, i18n.language);
                return (
                  <li
                    key={item.id}
                    className={cn(
                      "flex flex-col gap-2.5 rounded-lg border bg-surface p-3",
                      hasWarn ? "border-yellow-ink" : "border-line",
                    )}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 truncate text-sm font-semibold text-fg">{item.inspected.fileName}</span>
                      <span className="text-xs text-muted">
                        {item.inspected.format.toUpperCase()} · {size}
                      </span>
                      <div className="ms-auto flex items-center gap-1.5">
                        {badge ? <Tag tone={badge.tone}>{badgeLabel(badge)}</Tag> : null}
                        <IconButton
                          ref={(el) => {
                            if (el) stagedRemoveRefs.current.set(item.id, el);
                            else stagedRemoveRefs.current.delete(item.id);
                          }}
                          size="xs"
                          aria-label={t("frontends.fontImport.removeStaged", { name: item.inspected.fileName })}
                          onClick={() => removeStaged(item.id)}
                        >
                          <X aria-hidden="true" />
                        </IconButton>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_132px_116px]">
                      <TextField
                        label={t("frontends.fontImport.fields.family")}
                        value={item.family}
                        onValueChange={(value) => updateStaged(item.id, { family: value })}
                        className="h-9 text-sm"
                      />
                      <Select
                        label={t("frontends.fontImport.fields.weight")}
                        value={String(item.weight)}
                        onValueChange={(value) => {
                          const parsed = Number(value);
                          if (Number.isFinite(parsed)) updateStaged(item.id, { weight: parsed });
                        }}
                        options={weightOptions}
                      />
                      <Select
                        label={t("frontends.fontImport.fields.style")}
                        value={item.italic ? "italic" : "normal"}
                        onValueChange={(value) => updateStaged(item.id, { italic: value === "italic" })}
                        options={styleOptions}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>

            {allWarnings.length > 0 ? (
              <NoticeCard
                variant="band"
                status="warning"
                role="status"
                title={t("frontends.fontImport.warningsTitle", { count: allWarnings.length })}
              >
                <ul className="flex list-disc flex-col gap-1 ps-4">
                  {allWarnings.map((warning, index) => (
                    <li key={`${warning.fileName}-${index}`}>
                      <span className="font-semibold">{warning.fileName}:</span> {warning.text}
                    </li>
                  ))}
                </ul>
              </NoticeCard>
            ) : null}
          </>
        ) : fonts.length === 0 ? (
          <EmptyState
            size="sm"
            illustration={<EmptyIllustration kind="first-use" scale={0.6} />}
            title={t("frontends.fontImport.empty.title")}
            description={t("frontends.fontImport.empty.body")}
          />
        ) : (
          <div className="flex flex-col gap-2">
            <h3 className="text-xs font-bold tracking-[0.8px] text-muted uppercase">
              {t("frontends.fontImport.installedHeading", { count: fonts.length })}
            </h3>
            <ul aria-label={t("frontends.fontImport.installedList")} className="flex max-h-72 flex-col gap-2 overflow-y-auto pe-1">
              {fonts.map((item) => {
                const badge = licenseBadgeSpec(item.format, item.embedding, item.fsType, false);
                const styleLabel = item.italic ? t("frontends.fontImport.styles.italic") : t("frontends.fontImport.styles.normal");
                const size = item.bytes > 0 ? formatFileSize(item.bytes, i18n.language) : null;
                const detail = [
                  String(item.weight),
                  styleLabel,
                  item.format.toUpperCase(),
                  size,
                  item.fileName,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <li
                    key={item.key}
                    className="flex items-center gap-3 rounded-lg border border-line bg-surface px-3 py-2.5"
                  >
                    <div
                      aria-hidden="true"
                      className="flex size-10 shrink-0 items-center justify-center rounded-md border border-line bg-panel text-base text-fg"
                      style={{
                        fontFamily: `"${item.family}", sans-serif`,
                        fontWeight: item.weight,
                        fontStyle: item.italic ? "italic" : "normal",
                      }}
                    >
                      Aa
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-fg">{item.family}</span>
                        {badge ? <Tag tone={badge.tone}>{badgeLabel(badge)}</Tag> : null}
                        {item.noSubsetting ? <Tag tone="yellow">{t("frontends.fontImport.badges.noSubsetting")}</Tag> : null}
                      </div>
                      <p className="truncate text-xs text-muted">{detail}</p>
                    </div>
                    <IconButton
                      ref={(el) => {
                        if (el) installedRemoveRefs.current.set(item.key, el);
                        else installedRemoveRefs.current.delete(item.key);
                      }}
                      size="sm"
                      disabled={removingKey === item.key}
                      aria-label={t("frontends.fontImport.removeInstalled", { name: `${item.family} ${item.weight}` })}
                      onClick={() => void handleRemoveInstalled(item.key, item.family)}
                    >
                      <Trash2 aria-hidden="true" />
                    </IconButton>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </Dialog>
  );
}
