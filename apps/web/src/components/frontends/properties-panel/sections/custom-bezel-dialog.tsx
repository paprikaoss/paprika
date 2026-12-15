import type { DeviceFrameInset, DeviceFrameSpec, Document, FrameNode, Op } from "@paprika/core";
import { Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { InlineNotice } from "@/components/ui/inline-notice";
import { PropertyRow } from "@/components/ui/property-row";
import { TextField } from "@/components/ui/text-field";
import { cn } from "@/lib/utils";
import type { ApplyResult } from "../types";

const MAX_BEZEL_FILE_BYTES = 3_500_000;
const ASSET_NAME_RE = /^[\w.-]{1,100}$/;
const ALLOWED_MIME = new Set(["image/png", "image/svg+xml", "image/webp"]);
const ALLOWED_EXT = /\.(png|svg|webp)$/i;

export type WorkspaceBezelAsset = {
  readonly key: string;
  readonly assetId: string;
  readonly src: string;
  readonly isBezelNamed: boolean;
};

/** Lists image assets saved in `doc.assets`, prioritizing `bezel_*` assets first for quick reuse. */
export function listWorkspaceBezelAssets(doc: Document): WorkspaceBezelAsset[] {
  const entries = Object.entries(doc.assets ?? {});
  const out: WorkspaceBezelAsset[] = [];
  for (const [key, src] of entries) {
    if (typeof src !== "string" || (!src.startsWith("data:image/") && !src.startsWith("https://"))) continue;
    out.push({
      key,
      assetId: `$${key}`,
      src,
      isBezelNamed: key.toLowerCase().startsWith("bezel"),
    });
  }
  out.sort((a, b) => {
    if (a.isBezelNamed !== b.isBezelNamed) return a.isBezelNamed ? -1 : 1;
    return a.key.localeCompare(b.key);
  });
  return out;
}

/** Resolves a custom bezel `assetId` to its preview URL/data URI. */
export function resolveCustomBezelSrc(doc: Document, assetId: string | undefined): string | null {
  const trimmed = assetId?.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("$")) {
    return doc.assets?.[trimmed.slice(1)] ?? null;
  }
  if (trimmed.startsWith("data:image/") || trimmed.startsWith("https://")) return trimmed;
  return null;
}

/** Normalizes a filename or user label into a valid `bezel_<slug>` asset key. */
export function sanitizeBezelAssetName(raw: string): string {
  const withoutExt = raw.replace(/\.[a-z0-9]+$/i, "");
  const slug = withoutExt
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const base = slug || "custom";
  const prefixed = base.startsWith("bezel_") ? base : `bezel_${base}`;
  return prefixed.slice(0, 100);
}

const DEFAULT_INSET: DeviceFrameInset = { top: 24, right: 16, bottom: 24, left: 16 };

function clampInset(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(1000, Math.max(0, Math.round(v)));
}

export type CustomBezelDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  doc: Document;
  node: FrameNode;
  onApply: (ops: Op[], label: string) => ApplyResult;
};

export function CustomBezelDialog({ open, onOpenChange, doc, node, onApply }: CustomBezelDialogProps) {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const savedAssets = useMemo(() => listWorkspaceBezelAssets(doc), [doc]);

  const frameW = typeof node.width === "number" && node.width > 0 ? node.width : 390;
  const frameH = typeof node.height === "number" && node.height > 0 ? node.height : 844;

  const currentSpec = node.deviceFrame?.kind === "custom" ? node.deviceFrame : undefined;

  const [assetKey, setAssetKey] = useState<string>(() => {
    const id = currentSpec?.assetId;
    if (id?.startsWith("$")) return id.slice(1);
    return savedAssets[0]?.key ?? "bezel_custom";
  });
  const [imageSrc, setImageSrc] = useState<string | null>(() => {
    const existing = resolveCustomBezelSrc(doc, currentSpec?.assetId);
    if (existing) return existing;
    return savedAssets[0]?.src ?? null;
  });
  const [isNewUpload, setIsNewUpload] = useState(false);
  const [inset, setInset] = useState<DeviceFrameInset>(() => ({
    top: currentSpec?.inset?.top ?? DEFAULT_INSET.top,
    right: currentSpec?.inset?.right ?? DEFAULT_INSET.right,
    bottom: currentSpec?.inset?.bottom ?? DEFAULT_INSET.bottom,
    left: currentSpec?.inset?.left ?? DEFAULT_INSET.left,
  }));
  const [error, setError] = useState<string | null>(null);

  // Sync draft state whenever dialog opens for a frame
  useEffect(() => {
    if (!open) return;
    const spec = node.deviceFrame?.kind === "custom" ? node.deviceFrame : undefined;
    const existingSrc = resolveCustomBezelSrc(doc, spec?.assetId);
    const fallback = savedAssets[0];
    setAssetKey(spec?.assetId?.startsWith("$") ? spec.assetId.slice(1) : fallback?.key ?? "bezel_custom");
    setImageSrc(existingSrc ?? fallback?.src ?? null);
    setIsNewUpload(false);
    setInset({
      top: spec?.inset?.top ?? DEFAULT_INSET.top,
      right: spec?.inset?.right ?? DEFAULT_INSET.right,
      bottom: spec?.inset?.bottom ?? DEFAULT_INSET.bottom,
      left: spec?.inset?.left ?? DEFAULT_INSET.left,
    });
    setError(null);
  }, [open, node.id, node.deviceFrame, doc, savedAssets]);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const typeOk = ALLOWED_MIME.has(file.type) || ALLOWED_EXT.test(file.name);
    if (!typeOk) {
      setError(t("frontends.propertiesPanel.device.custom.errorInvalidType"));
      return;
    }
    if (file.size > MAX_BEZEL_FILE_BYTES) {
      setError(t("frontends.propertiesPanel.device.custom.errorTooLarge"));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string" || !reader.result.startsWith("data:image/")) {
        setError(t("frontends.propertiesPanel.device.custom.errorInvalidType"));
        return;
      }
      setError(null);
      setImageSrc(reader.result);
      setAssetKey(sanitizeBezelAssetName(file.name));
      setIsNewUpload(true);
    };
    reader.readAsDataURL(file);
  };

  const selectSavedAsset = (asset: WorkspaceBezelAsset) => {
    setError(null);
    setAssetKey(asset.key);
    setImageSrc(asset.src);
    setIsNewUpload(false);
  };

  const applyAutoInset = () => {
    const hPad = clampInset(Math.round(frameW * 0.06));
    const vPad = clampInset(Math.round(frameH * 0.05));
    setInset({ top: vPad, right: hPad, bottom: vPad, left: hPad });
  };

  const resetInset = () => {
    setInset({ top: 0, right: 0, bottom: 0, left: 0 });
  };

  const updateSide = (side: keyof DeviceFrameInset, raw: string) => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;
    setInset((prev) => ({ ...prev, [side]: clampInset(parsed) }));
  };

  const handleApply = () => {
    const cleanKey = assetKey.trim().replace(/^\$+/, "");
    if (!imageSrc) {
      setError(t("frontends.propertiesPanel.device.custom.errorMissingImage"));
      return;
    }
    if (!ASSET_NAME_RE.test(cleanKey) || cleanKey === "__proto__") {
      setError(t("frontends.propertiesPanel.device.custom.errorInvalidName"));
      return;
    }
    const ops: Op[] = [];
    const existing = doc.assets?.[cleanKey];
    if (isNewUpload || existing !== imageSrc) {
      ops.push({ op: "set_assets", assets: { [cleanKey]: imageSrc } });
    }
    const nextSpec: DeviceFrameSpec = {
      kind: "custom",
      assetId: `$${cleanKey}`,
      inset,
      ...(node.deviceFrame?.safeArea ? { safeArea: true } : {}),
    };
    ops.push({ op: "update", id: node.id, props: { deviceFrame: nextSpec } });
    void onApply(ops, t("frontends.propertiesPanel.ops.deviceFrame"));
    onOpenChange(false);
  };

  // Scale outer bezel + inner screen proportionally to fit preview canvas (max 280×220)
  const outerW = Math.max(1, frameW + inset.left + inset.right);
  const outerH = Math.max(1, frameH + inset.top + inset.bottom);
  const previewScale = Math.min(260 / outerW, 200 / outerH);
  const dispOuterW = Math.max(40, Math.round(outerW * previewScale));
  const dispOuterH = Math.max(40, Math.round(outerH * previewScale));
  const dispLeft = Math.round(inset.left * previewScale);
  const dispTop = Math.round(inset.top * previewScale);
  const dispScreenW = Math.max(12, Math.round(frameW * previewScale));
  const dispScreenH = Math.max(12, Math.round(frameH * previewScale));

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("frontends.propertiesPanel.device.custom.dialogTitle")}
      description={t("frontends.propertiesPanel.device.custom.dialogDescription")}
      pendingAnnouncement={t("frontends.propertiesPanel.device.custom.pendingAnnouncement")}
      closeLabel={t("frontends.propertiesPanel.device.custom.close")}
      className="w-[min(92vw,760px)] max-w-none"
      contentProps={{ "data-custom-bezel-dialog": "" } as never}
      footer={
        <>
          <Button type="button" variant="secondary" size="sm" onClick={() => onOpenChange(false)}>
            {t("frontends.propertiesPanel.device.custom.cancel")}
          </Button>
          <Button type="button" variant="primary" size="sm" data-custom-bezel-apply="" onClick={handleApply}>
            {t("frontends.propertiesPanel.device.custom.apply")}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[296px_1fr]">
        {/* Left: Live inset calibrator preview */}
        <div className="flex flex-col gap-2 rounded-lg border border-line bg-canvas p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-fg">
              {t("frontends.propertiesPanel.device.custom.previewTitle", { w: Math.round(frameW), h: Math.round(frameH) })}
            </span>
            <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted" data-custom-bezel-preview-inset="">
              {inset.top}·{inset.right}·{inset.bottom}·{inset.left}
            </span>
          </div>

          <div className="relative flex min-h-[224px] items-center justify-center overflow-hidden rounded-md bg-bg/60 p-3">
            {imageSrc ? (
              <div
                data-custom-bezel-preview=""
                style={{ width: dispOuterW, height: dispOuterH }}
                className="relative shrink-0"
              >
                {/* Simulated screen viewport positioned at inset */}
                <div
                  style={{
                    insetInlineStart: dispLeft,
                    top: dispTop,
                    width: dispScreenW,
                    height: dispScreenH,
                  }}
                  className="absolute flex flex-col gap-1.5 overflow-hidden rounded-xs border border-dashed border-danger bg-panel p-1.5"
                >
                  <div className="h-2.5 w-3/4 rounded-xs bg-surface" />
                  <div className="flex-1 rounded-xs bg-select-soft" />
                  <div className="h-3 w-full rounded-xs bg-accent/80" />
                </div>
                {/* Custom bezel image overlay */}
                <img
                  src={imageSrc}
                  alt=""
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 size-full object-fill"
                />
                {/* Crisp inset guide frame above bezel */}
                <div
                  aria-hidden="true"
                  style={{
                    insetInlineStart: dispLeft,
                    top: dispTop,
                    width: dispScreenW,
                    height: dispScreenH,
                  }}
                  className="pointer-events-none absolute border border-dashed border-danger"
                />
              </div>
            ) : (
              <p className="max-w-52 text-center text-xs text-muted">
                {t("frontends.propertiesPanel.device.custom.previewEmpty")}
              </p>
            )}
          </div>
        </div>

        {/* Right: Upload, workspace library, asset name, 4 inset inputs */}
        <div className="flex min-w-0 flex-col gap-3">
          {/* Upload zone */}
          <div className="flex items-center gap-3 rounded-lg border border-select/60 bg-surface p-2.5">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-select-soft text-select">
              <Upload aria-hidden="true" className="size-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-fg">
                {t("frontends.propertiesPanel.device.custom.uploadTitle")}
              </div>
              <div className="text-[11px] text-muted">
                {t("frontends.propertiesPanel.device.custom.uploadHint")}
              </div>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/svg+xml,image/webp,.png,.svg,.webp"
              data-custom-bezel-file-input=""
              onChange={handleFileChange}
              className="hidden"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-custom-bezel-upload=""
              onClick={() => fileInputRef.current?.click()}
            >
              {t("frontends.propertiesPanel.device.custom.chooseFile")}
            </Button>
          </div>

          {error ? (
            <InlineNotice data-custom-bezel-error="" className="border-danger text-danger">
              {error}
            </InlineNotice>
          ) : null}

          {/* Workspace saved bezels */}
          {savedAssets.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted">
                {t("frontends.propertiesPanel.device.custom.savedHeading")}
              </span>
              <div className="flex flex-wrap gap-1.5" data-custom-bezel-saved-list="">
                {savedAssets.map((asset) => {
                  const selected = assetKey === asset.key && imageSrc === asset.src;
                  return (
                    <button
                      key={asset.key}
                      type="button"
                      data-custom-bezel-saved={asset.key}
                      onClick={() => selectSavedAsset(asset)}
                      className={cn(
                        "rounded-md border px-2 py-1 text-xs font-medium transition-colors",
                        selected
                          ? "border-select bg-select-soft text-select-soft-ink"
                          : "border-line bg-field text-fg hover:bg-surface",
                      )}
                    >
                      {asset.key}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* Asset name + inset quick presets */}
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <PropertyRow title={t("frontends.propertiesPanel.device.custom.assetNameLabel")} columns={1}>
                <TextField
                  aria-label={t("frontends.propertiesPanel.device.custom.assetNameLabel")}
                  data-custom-bezel-name=""
                  value={assetKey}
                  placeholder={t("frontends.propertiesPanel.device.custom.assetNamePlaceholder")}
                  onChange={(event) => {
                    setError(null);
                    setAssetKey(event.target.value);
                  }}
                  className="h-7.5 text-sm"
                />
              </PropertyRow>
            </div>
            <Button type="button" variant="secondary" size="sm" data-custom-bezel-auto="" onClick={applyAutoInset}>
              {t("frontends.propertiesPanel.device.custom.presetAuto")}
            </Button>
            <Button type="button" variant="ghost" size="sm" data-custom-bezel-zero="" onClick={resetInset}>
              {t("frontends.propertiesPanel.device.custom.presetZero")}
            </Button>
          </div>

          {/* 4 Inset fields */}
          <div className="grid grid-cols-4 gap-2">
            {(
              [
                ["top", "insetTop"],
                ["right", "insetRight"],
                ["bottom", "insetBottom"],
                ["left", "insetLeft"],
              ] as const
            ).map(([side, labelKey]) => (
              <PropertyRow key={side} title={t(`frontends.propertiesPanel.device.custom.${labelKey}`)} columns={1}>
                <TextField
                  type="number"
                  min={0}
                  max={1000}
                  step={1}
                  aria-label={t(`frontends.propertiesPanel.device.custom.${labelKey}`)}
                  data-custom-bezel-inset={side}
                  value={String(inset[side])}
                  onChange={(event) => updateSide(side, event.target.value)}
                  className="h-7.5 text-xs"
                />
              </PropertyRow>
            ))}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
