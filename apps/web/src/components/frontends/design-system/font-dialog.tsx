import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { ImportDropzone } from "@/components/ui/import-dropzone";
import { InlineNotice } from "@/components/ui/inline-notice";
import { SearchField } from "@/components/ui/search-field";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { Tag } from "@/components/ui/tag";
import { TextField } from "@/components/ui/text-field";
import { useAsyncAction } from "@/lib/use-async-action";
import { cn, focusRing } from "@/lib/utils";
import type { DsFontAddInput, DsFontAssetDraft, DsUserFontOption } from "./types";

type TabId = "library" | "upload" | "web";

function slugPart(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

function previewTokenName(role: string, family: string): string {
  const base = slugPart(role) || slugPart(family) || "primary";
  return `font-${base}`;
}

export type AddFontDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userFonts: readonly DsUserFontOption[];
  onAddFont: (input: DsFontAddInput) => Promise<void>;
  onInspectFontFile?: (file: File) => Promise<DsFontAssetDraft>;
  onLoadUserFontAsset?: (id: string) => Promise<DsFontAssetDraft>;
};

export function AddFontDialog({
  open,
  onOpenChange,
  userFonts,
  onAddFont,
  onInspectFontFile,
  onLoadUserFontAsset,
}: AddFontDialogProps) {
  const { t } = useTranslation();
  const initialTab: TabId = userFonts.length > 0 && onLoadUserFontAsset ? "library" : onInspectFontFile ? "upload" : "web";
  const [tab, setTab] = useState<TabId>(initialTab);
  const [query, setQuery] = useState("");
  const [selectedUserFontId, setSelectedUserFontId] = useState<string | null>(null);
  const [uploaded, setUploaded] = useState<DsFontAssetDraft | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [webFamily, setWebFamily] = useState("");
  const [role, setRole] = useState("");
  const [createToken, setCreateToken] = useState(true);
  const [validationError, setValidationError] = useState<string | null>(null);
  const submit = useAsyncAction();

  useEffect(() => {
    if (!open) return;
    setTab(userFonts.length > 0 && onLoadUserFontAsset ? "library" : onInspectFontFile ? "upload" : "web");
    setQuery("");
    setSelectedUserFontId(userFonts[0]?.id ?? null);
    setUploaded(null);
    setUploadError(null);
    setInspecting(false);
    setWebFamily("");
    setRole("");
    setCreateToken(true);
    setValidationError(null);
    submit.clearError();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const filteredUserFonts = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return userFonts;
    return userFonts.filter((f) => f.family.toLowerCase().includes(q) || f.fileName.toLowerCase().includes(q));
  }, [userFonts, query]);

  const selectedUserFont = useMemo(
    () => userFonts.find((f) => f.id === selectedUserFontId) ?? null,
    [userFonts, selectedUserFontId],
  );

  const activeFamily =
    tab === "library"
      ? (selectedUserFont?.family ?? "")
      : tab === "upload"
        ? (uploaded?.asset.family ?? "")
        : webFamily.trim();

  const tokenSlug = previewTokenName(role, activeFamily);

  const handleFiles = async (files: File[]) => {
    const file = files[0];
    if (!file || !onInspectFontFile) return;
    setUploadError(null);
    setValidationError(null);
    setInspecting(true);
    try {
      const draft = await onInspectFontFile(file);
      setUploaded(draft);
    } catch (err) {
      setUploaded(null);
      setUploadError(err instanceof Error && err.message ? err.message : t("frontends.designSystem.fonts.uploadError"));
    } finally {
      setInspecting(false);
    }
  };

  const handleSubmit = () => {
    setValidationError(null);
    const trimmedRole = role.trim() || undefined;
    if (tab === "library") {
      if (!selectedUserFont || !onLoadUserFontAsset) {
        setValidationError(t("frontends.designSystem.fonts.missingSelection"));
        return;
      }
      void submit
        .run(async () => {
          const draft = await onLoadUserFontAsset(selectedUserFont.id);
          await onAddFont({
            family: draft.asset.family,
            role: trimmedRole,
            provider: "workspace",
            createToken,
            asset: { key: draft.key, asset: draft.asset },
          });
        })
        .then((ok) => {
          if (ok) onOpenChange(false);
        });
      return;
    }
    if (tab === "upload") {
      if (!uploaded) {
        setValidationError(t("frontends.designSystem.fonts.missingSelection"));
        return;
      }
      void submit
        .run(async () => {
          await onAddFont({
            family: uploaded.asset.family,
            role: trimmedRole,
            provider: "workspace",
            createToken,
            asset: { key: uploaded.key, asset: uploaded.asset },
          });
        })
        .then((ok) => {
          if (ok) onOpenChange(false);
        });
      return;
    }
    const fam = webFamily.trim();
    if (!fam) {
      setValidationError(t("frontends.designSystem.fonts.missingSelection"));
      return;
    }
    void submit
      .run(async () => {
        await onAddFont({
          family: fam,
          role: trimmedRole,
          provider: "google",
          createToken,
        });
      })
      .then((ok) => {
        if (ok) onOpenChange(false);
      });
  };

  const rolePresets = [
    t("frontends.designSystem.fonts.rolePresetDisplay"),
    t("frontends.designSystem.fonts.rolePresetBody"),
    t("frontends.designSystem.fonts.rolePresetMono"),
  ];

  const warnings = tab === "library" ? (selectedUserFont?.warnings ?? []) : tab === "upload" ? (uploaded?.warnings ?? []) : [];

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("frontends.designSystem.fonts.dialogTitle")}
      description={t("frontends.designSystem.fonts.dialogDescription")}
      closeLabel={t("frontends.designSystem.fonts.close")}
      pendingAnnouncement={t("frontends.designSystem.fonts.dialogPending")}
      className="w-[min(520px,calc(100vw-32px))]"
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={() => onOpenChange(false)} disabled={submit.pending}>
            {t("frontends.designSystem.fonts.cancel")}
          </Button>
          <Button variant="primary" size="sm" onClick={handleSubmit} disabled={submit.pending || inspecting}>
            {t("frontends.designSystem.fonts.confirm")}
          </Button>
        </>
      }
    >
      <div data-testid="ds-font-dialog" className="flex flex-col gap-3">
        <Tabs value={tab} onValueChange={(next) => { setTab(next as TabId); setValidationError(null); }}>
          <TabsList>
            <TabsTab value="library">{t("frontends.designSystem.fonts.tabLibrary")}</TabsTab>
            <TabsTab value="upload">{t("frontends.designSystem.fonts.tabUpload")}</TabsTab>
            <TabsTab value="web">{t("frontends.designSystem.fonts.tabWeb")}</TabsTab>
          </TabsList>

          <TabsPanel value="library" className="mt-2">
            {userFonts.length === 0 ? (
              <p className="rounded-md border border-line bg-surface p-3 text-xs text-muted">
                {t("frontends.designSystem.fonts.libraryEmpty")}
              </p>
            ) : (
              <>
                <SearchField
                  aria-label={t("frontends.designSystem.fonts.searchLibrary")}
                  placeholder={t("frontends.designSystem.fonts.searchLibrary")}
                  value={query}
                  onValueChange={setQuery}
                />
                <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-md border border-line bg-surface p-1.5" role="listbox" aria-label={t("frontends.designSystem.fonts.tabLibrary")}>
                  {filteredUserFonts.map((f) => {
                    const selected = f.id === selectedUserFontId;
                    return (
                      <li key={f.id}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={selected}
                          onClick={() => {
                            setSelectedUserFontId(f.id);
                            setValidationError(null);
                          }}
                          className={cn(
                            "flex w-full cursor-pointer items-center justify-between gap-2 rounded-sm px-2.5 py-2 text-start transition-colors",
                            selected ? "bg-select-soft text-select-soft-ink" : "text-fg hover:bg-bg",
                            focusRing,
                          )}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-semibold">{f.family}</div>
                            <div className="truncate font-mono text-xs text-muted">
                              {f.fileName} · {f.weight}
                              {f.italic ? " italic" : ""} · {f.format.toUpperCase()}
                            </div>
                          </div>
                          <Tag tone={selected ? "select" : "neutral"} className="shrink-0">
                            {f.format.toUpperCase()}
                          </Tag>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </TabsPanel>

          <TabsPanel value="upload" className="mt-2">
            <ImportDropzone
              accept={[".ttf", ".otf", ".woff", ".woff2", "font/ttf", "font/otf", "font/woff", "font/woff2"]}
              multiple={false}
              disabled={!onInspectFontFile || inspecting}
              state={uploadError ? "error" : "idle"}
              prompt={inspecting ? t("frontends.designSystem.fonts.uploadInspecting") : t("frontends.designSystem.fonts.uploadPrompt")}
              draggingPrompt={t("frontends.designSystem.fonts.uploadDragging")}
              errorPrompt={uploadError ?? t("frontends.designSystem.fonts.uploadError")}
              formats={t("frontends.designSystem.fonts.uploadFormats")}
              browseLabel={t("frontends.designSystem.fonts.uploadBrowse")}
              announcement={(change) => (change.added.length > 0 ? t("frontends.designSystem.fonts.uploadInspecting") : "")}
              onValueChange={(_, details) => {
                if (details.added.length > 0) void handleFiles(details.added);
              }}
              className="w-full"
            />
            {uploaded ? (
              <InlineNotice tone="info">
                {t("frontends.designSystem.fonts.uploadReady", {
                  family: uploaded.asset.family,
                  weight: uploaded.asset.weight,
                  format: uploaded.asset.format.toUpperCase(),
                })}
              </InlineNotice>
            ) : null}
          </TabsPanel>

          <TabsPanel value="web" className="mt-2">
            <TextField
              label={t("frontends.designSystem.fonts.webFamilyLabel")}
              placeholder={t("frontends.designSystem.fonts.webFamilyPlaceholder")}
              value={webFamily}
              onChange={(e) => {
                setWebFamily(e.target.value);
                setValidationError(null);
              }}
            />
          </TabsPanel>
        </Tabs>

        <div className="flex flex-col gap-1.5">
          <TextField
            label={t("frontends.designSystem.fonts.roleLabel")}
            placeholder={t("frontends.designSystem.fonts.rolePlaceholder")}
            value={role}
            onChange={(e) => setRole(e.target.value)}
          />
          <div className="flex flex-wrap gap-1.5">
            {rolePresets.map((preset) => (
              <Button
                key={preset}
                type="button"
                variant={role.trim().toLowerCase() === preset.toLowerCase() ? "primary" : "secondary"}
                size="sm"
                onClick={() => setRole(preset)}
              >
                {preset}
              </Button>
            ))}
          </div>
        </div>

        <Checkbox
          checked={createToken}
          onCheckedChange={(checked) => setCreateToken(Boolean(checked))}
          label={t("frontends.designSystem.fonts.createToken", { token: tokenSlug })}
        />

        {warnings.length > 0 ? (
          <InlineNotice tone="warning">{warnings.join(" ")}</InlineNotice>
        ) : null}
        {validationError ? <InlineNotice tone="error">{validationError}</InlineNotice> : null}
        {submit.error !== null ? (
          <InlineNotice tone="error">{submit.errorText(t("frontends.designSystem.fonts.addFailed"))}</InlineNotice>
        ) : null}
      </div>
    </Dialog>
  );
}
