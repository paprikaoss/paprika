import { Upload } from "lucide-react";
import { useRef, useState, type DragEvent, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { NoticeCard } from "@/components/ui/notice-card";
import { Select } from "@/components/ui/select";
import { Tag } from "@/components/ui/tag";
import { TextField } from "@/components/ui/text-field";
import { errorMessageOr } from "@/lib/use-async-action";
import { cn } from "@/lib/utils";
import type { OverviewImportInput, ProjectEntry } from "./types";

const noProject = "__none__";

type ImportKind = "document" | "svg" | "html";

type PreparedImport = {
  kind: ImportKind;
  fileName: string;
  size: number;
  document?: unknown;
  text?: string;
};

function stemOf(fileName: string): string {
  return fileName
    .replace(/\.paprika\.json$/i, "")
    .replace(/\.(json|svg|html?)$/i, "")
    .trim();
}

function detectKind(fileName: string, content: string): ImportKind | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".paprika.json") || lower.endsWith(".json")) return "document";
  if (lower.endsWith(".svg")) return "svg";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "html";
  const trimmed = content.trimStart();
  if (trimmed.startsWith("<svg")) return "svg";
  if (trimmed.startsWith("<!") || /^<(html|head|body|div|section|main|article)\b/i.test(trimmed)) return "html";
  if (trimmed.startsWith("{")) return "document";
  return null;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export type OverviewImportDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: readonly ProjectEntry[];
  defaultProjectId?: string | null;
  onImport: (input: OverviewImportInput) => Promise<unknown> | void;
};

export function OverviewImportDialog({ open, onOpenChange, projects, defaultProjectId = null, onImport }: OverviewImportDialogProps) {
  const { t } = useTranslation();
  const fileInput = useRef<HTMLInputElement>(null);
  const [prepared, setPrepared] = useState<PreparedImport | null>(null);
  const [name, setName] = useState("");
  const [autoStem, setAutoStem] = useState("");
  const [projectId, setProjectId] = useState<string>(defaultProjectId ?? noProject);
  const [dragging, setDragging] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const showProjects = projects.length > 0;
  const projectOptions = showProjects
    ? [{ value: noProject, label: t("frontends.overview.card.noProject") }, ...projects.map((p) => ({ value: p.id, label: p.name }))]
    : [];

  const readFile = async (file: File) => {
    setError(null);
    const text = await file.text();
    if (!text.trim()) {
      setPrepared(null);
      setError(t("frontends.overview.import.emptyFile"));
      return;
    }
    const kind = detectKind(file.name, text);
    if (!kind) {
      setPrepared(null);
      setError(t("frontends.overview.import.unsupportedFile"));
      return;
    }
    let parsedDoc: unknown;
    if (kind === "document") {
      try {
        parsedDoc = JSON.parse(text);
      } catch {
        setPrepared(null);
        setError(t("frontends.overview.import.invalidJson"));
        return;
      }
      if (!parsedDoc || typeof parsedDoc !== "object" || Array.isArray(parsedDoc)) {
        setPrepared(null);
        setError(t("frontends.overview.import.invalidJson"));
        return;
      }
    }
    const stem = stemOf(file.name);
    setPrepared({
      kind,
      fileName: file.name,
      size: file.size || text.length,
      ...(kind === "document" ? { document: parsedDoc } : { text }),
    });
    if (name.trim() === "" || name === autoStem) {
      const docName =
        kind === "document" && typeof (parsedDoc as { name?: unknown }).name === "string"
          ? ((parsedDoc as { name: string }).name).trim()
          : "";
      const suggested = docName || stem;
      setName(suggested);
      setAutoStem(suggested);
    }
  };

  const onDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) void readFile(file);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!prepared || pending) return;
    setPending(true);
    setError(null);
    const finalName = name.trim() || stemOf(prepared.fileName) || undefined;
    const chosenProject = showProjects && projectId !== noProject ? projectId : null;
    const payload: OverviewImportInput =
      prepared.kind === "document"
        ? { kind: "document", document: prepared.document, ...(finalName ? { name: finalName } : {}), ...(chosenProject ? { projectId: chosenProject } : {}) }
        : prepared.kind === "svg"
          ? { kind: "svg", svg: prepared.text ?? "", ...(finalName ? { name: finalName } : {}), ...(chosenProject ? { projectId: chosenProject } : {}) }
          : { kind: "html", html: prepared.text ?? "", ...(finalName ? { name: finalName } : {}), ...(chosenProject ? { projectId: chosenProject } : {}) };
    try {
      await onImport(payload);
      onOpenChange(false);
    } catch (reason) {
      setError(t("frontends.overview.import.failed", { reason: errorMessageOr(reason, t("frontends.overview.unknownError")) }));
    } finally {
      setPending(false);
    }
  };

  const kindLabel =
    prepared?.kind === "document"
      ? t("frontends.overview.import.kindDocument")
      : prepared?.kind === "svg"
        ? t("frontends.overview.import.kindSvg")
        : t("frontends.overview.import.kindHtml");

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      pendingAnnouncement={t("common.working")}
      title={t("frontends.overview.import.title")}
      description={t("frontends.overview.import.description")}
      closeLabel={t("frontends.overview.import.close")}
      className="w-full max-w-lg"
    >
      <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
        <input
          ref={fileInput}
          type="file"
          accept=".paprika.json,.json,.svg,.html,.htm,application/json,image/svg+xml,text/html"
          hidden
          aria-label={t("frontends.overview.import.fileInput")}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void readFile(file);
          }}
        />
        <button
          type="button"
          onClick={() => fileInput.current?.click()}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
          }}
          onDrop={onDrop}
          className={cn(
            "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-5 py-6 text-center transition-colors motion-reduce:transition-none",
            dragging ? "border-select bg-select-soft" : "border-line bg-surface/60 hover:border-select hover:bg-surface",
          )}
        >
          <Upload aria-hidden="true" className="size-5 text-muted" />
          <span className="text-sm font-semibold text-fg">{t("frontends.overview.import.dropTitle")}</span>
          <span className="text-xs text-muted">{t("frontends.overview.import.dropHint")}</span>
          {prepared ? (
            <Tag tone="select" className="mt-1">
              {`${kindLabel} · ${prepared.fileName} (${formatSize(prepared.size)})`}
            </Tag>
          ) : null}
        </button>
        <TextField
          label={t("frontends.overview.import.nameLabel")}
          placeholder={t("frontends.overview.import.namePlaceholder")}
          value={name}
          onValueChange={setName}
          maxLength={120}
          autoComplete="off"
        />
        {showProjects ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold text-fg">{t("frontends.overview.import.projectLabel")}</span>
            <Select
              aria-label={t("frontends.overview.import.projectLabel")}
              options={projectOptions}
              value={projectId}
              onValueChange={(next) => {
                if (next) setProjectId(next);
              }}
              className="h-9 w-full"
            />
          </div>
        ) : null}
        {error ? <NoticeCard variant="band" status="danger" role="alert" title={error} /> : null}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)} disabled={pending}>
            {t("frontends.overview.import.cancel")}
          </Button>
          <Button type="submit" pendingAnnouncement={t("common.working")} data-pending={pending ? "" : undefined} disabled={!prepared || pending}>
            {t("frontends.overview.import.submit")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
