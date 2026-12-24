import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { NoticeCard } from "@/components/ui/notice-card";
import { ExportCode } from "@/components/ui/export-code";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { copyText } from "@/lib/copy-text";
import { errorMessageOr } from "@/lib/use-async-action";
import { asBlob, asText, downloadBlob, imageFileName, imageMime, videoFileName } from "./download";
import { currentSize, frameFileName, ImagePanel, type ImageState } from "./image-panel";
import { initialSpriteState, spriteFileNames, spriteFormatOf } from "./sprite";
import { VideoPanel, type VideoState } from "./video-panel";
import type { ExportCodeFile, ExportCodeFormat, ExportDialogProps, ExportImageFormat, ExportMode } from "./types";

const defaultModes: readonly ExportMode[] = ["image", "code"];
const defaultImageFormats: readonly ExportImageFormat[] = [{ value: "png", label: "PNG", transparent: true }];
const defaultCodeFormats: readonly ExportCodeFormat[] = [
  { value: "react", label: "React", extension: ".tsx" },
  { value: "html", label: "HTML", extension: ".html" },
];
const defaultScales: readonly number[] = [1, 2, 3, 4];

type Code = { status: "idle" | "loading" | "ready" | "error"; files: readonly ExportCodeFile[] };

const withDot = (extension: string) => (extension.startsWith(".") ? extension : `.${extension}`);
/** The extension the Download button names: the last one of the file (`home.component.html` downloads as `.html`). */
const lastExtension = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot) : "";
};
type Failure = { kind: "code" | "export"; reason: string } | { kind: "copy" };

export function ExportDialog({
  open,
  onOpenChange,
  onRequestExport,
  fileName,
  mode: controlledMode,
  defaultMode = "image",
  onModeChange,
  modes = defaultModes,
  imageFormats = defaultImageFormats,
  defaultImageFormat,
  scales = defaultScales,
  scopes = [],
  frames,
  videoFrames = [],
  defaultVideoFrameId,
  sprite,
  size,
  codeFormats = defaultCodeFormats,
  defaultCodeFormat,
}: ExportDialogProps) {
  const { t } = useTranslation();
  const [innerMode, setInnerMode] = useState<ExportMode>(defaultMode);
  const mode = controlledMode ?? innerMode;
  const [image, setImage] = useState<ImageState>(() => ({
    format: defaultImageFormat ?? imageFormats[0]?.value ?? "png",
    scale: scales[0] ?? 1,
    custom: null,
    keepRatio: true,
    transparent: false,
    scope: null,
    frame: null,
    sprite: initialSpriteState,
  }));
  const [video, setVideo] = useState<VideoState>(() => {
    const initial = videoFrames.find((item) => item.id === defaultVideoFrameId) ?? videoFrames[0];
    return {
      frameId: initial?.id ?? "",
      format: "mp4",
      fps: 24,
      scale: 1,
      loop: initial?.loop ?? true,
    };
  });
  const [codeFormat, setCodeFormat] = useState(() => defaultCodeFormat ?? codeFormats[0]?.value ?? "react");
  const [tokens, setTokens] = useState(true);
  const [code, setCode] = useState<Code>({ status: "idle", files: [] });
  const [codeFile, setCodeFile] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [copied, setCopied] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(0);
  const request = useRef(onRequestExport);
  const requested = useRef<string | null>(null);
  const openRef = useRef(open);

  useEffect(() => {
    request.current = onRequestExport;
    openRef.current = open;
  });

  useEffect(() => {
    if (!open || mode !== "code") return;
    const key = `${codeFormat}|${tokens}|${attempt}`;
    if (requested.current === key) return;
    requested.current = key;
    const ticket = ++latest.current;
    setCode({ status: "loading", files: [] });
    setCopied(false);
    const single = `${fileName}${withDot(codeFormats.find((option) => option.value === codeFormat)?.extension ?? ".txt")}`;
    request.current({ kind: "code", format: codeFormat, tokens })
      .then(async (out): Promise<readonly ExportCodeFile[]> => (Array.isArray(out) ? out : [{ name: single, text: await asText(out as Blob | string) }]))
      .then((files) => {
        if (ticket !== latest.current) return;
        setCode({ status: "ready", files });
        setCodeFile((current) => (current && files.some((f) => f.name === current) ? current : (files[0]?.name ?? null)));
      })
      .catch((reason: unknown) => {
        if (ticket !== latest.current) return;
        setCode({ status: "error", files: [] });
        setFailure({ kind: "code", reason: errorMessageOr(reason, t("frontends.exportDialog.unknownError")) });
      });
  }, [open, mode, codeFormat, tokens, attempt, t, fileName, codeFormats]);

  useEffect(() => {
    if (open) return;
    latest.current += 1;
    requested.current = null;
    setFailure(null);
    setCopied(false);
    setCode({ status: "idle", files: [] });
    setCodeFile(null);
  }, [open]);

  const changeMode = (next: ExportMode | null) => {
    if (!next) return;
    if (controlledMode === undefined) setInnerMode(next);
    if (next !== mode) onModeChange?.(next);
    setFailure(null);
  };

  const exportSprite = async (format: Parameters<typeof spriteFileNames>[1]) => {
    const { tag, layout, padding, scale, json, loop, playOrder, onion, showRig } = image.sprite;
    const names = spriteFileNames(fileName, format, json);
    try {
      const parts = format === "sheet" ? (["image", "json"] as const) : (["image"] as const);
      const filmstripOpts = format === "filmstrip" ? { playOrder, onion, showRig } : {};
      const blobs = await Promise.all(
        parts.map((part) => onRequestExport({ kind: "sprite", format, part, name: fileName, tag, layout, padding, scale, json, once: !loop, ...filmstripOpts })),
      );
      if (!openRef.current) return;
      blobs.forEach((out, i) => {
        if (Array.isArray(out)) throw new Error(t("frontends.exportDialog.unknownError"));
        downloadBlob(asBlob(out as Blob | string, "application/octet-stream"), names[i]!);
      });
      setFailure(null);
    } catch (reason) {
      if (openRef.current) setFailure({ kind: "export", reason: errorMessageOr(reason, t("frontends.exportDialog.unknownError")) });
    }
  };

  const exportImage = async () => {
    const spriteFormat = spriteFormatOf(image.format);
    if (sprite && spriteFormat) return exportSprite(spriteFormat);
    const format = imageFormats.find((option) => option.value === image.format);
    const vector = format?.vector === true;
    const shown = vector ? null : currentSize(image, size);
    const scale = image.custom && size ? image.custom.width / size.width : image.scale;
    try {
      const out = await onRequestExport({
        kind: "image",
        format: image.format,
        scale: vector ? 1 : scale,
        scope: image.scope ?? scopes[0]?.value ?? null,
        width: shown?.width ?? null,
        height: shown?.height ?? null,
        transparent: format?.transparent === true && image.transparent,
        frame: Number(image.frame ?? frames?.[0]?.value ?? 0),
      });
      if (!openRef.current) return;
      if (Array.isArray(out)) throw new Error(t("frontends.exportDialog.unknownError"));
      downloadBlob(asBlob(out as Blob | string, imageMime(image.format)), imageFileName(frameFileName(fileName, frames ?? [], image.frame), image.format, image.scale, !vector && !image.custom));
      setFailure(null);
    } catch (reason) {
      if (openRef.current) setFailure({ kind: "export", reason: errorMessageOr(reason, t("frontends.exportDialog.unknownError")) });
    }
  };

  const exportVideo = async () => {
    const target = videoFrames.find((item) => item.id === video.frameId) ?? videoFrames[0];
    if (!target) return;
    try {
      const out = await onRequestExport({
        kind: "video",
        frameId: target.id,
        format: video.format,
        fps: video.fps,
        scale: video.scale,
        loop: video.loop,
        name: target.name || fileName,
      });
      if (!openRef.current) return;
      if (Array.isArray(out)) throw new Error(t("frontends.exportDialog.unknownError"));
      downloadBlob(asBlob(out as Blob | string, imageMime(video.format)), videoFileName(target.name || fileName, video.format));
      setFailure(null);
    } catch (reason) {
      if (openRef.current) setFailure({ kind: "export", reason: errorMessageOr(reason, t("frontends.exportDialog.unknownError")) });
    }
  };

  const shownFile = code.files.find((f) => f.name === codeFile) ?? code.files[0];
  const extension = shownFile ? lastExtension(shownFile.name) : withDot(codeFormats.find((option) => option.value === codeFormat)?.extension ?? ".txt");

  const copyCode = async () => {
    if (code.status !== "ready" || !shownFile) return;
    if (await copyText(shownFile.text)) {
      setCopied(true);
      setFailure(null);
    } else {
      setFailure({ kind: "copy" });
    }
  };

  const downloadCode = () => {
    if (code.status !== "ready" || !shownFile) return;
    downloadBlob(new Blob([shownFile.text], { type: "text/plain" }), shownFile.name);
  };

  const imagePanel = (
    <ImagePanel
      state={image}
      formats={imageFormats}
      scales={scales}
      scopes={scopes}
      frames={frames}
      sprite={sprite}
      size={size}
      fileName={fileName}
      onChange={(patch) => setImage((current) => ({ ...current, ...patch }))}
      onExport={exportImage}
    />
  );
  const codePanel = (
    <ExportCode
      className="w-full"
      formats={codeFormats}
      format={codeFormat}
      onFormatChange={setCodeFormat}
      tokens={tokens}
      onTokensChange={setTokens}
      code={code.status === "loading" ? t("frontends.exportDialog.code.generating") : (shownFile?.text ?? "")}
      files={code.files.length > 1 ? code.files.map((f) => ({ value: f.name, label: f.name })) : undefined}
      file={shownFile?.name}
      onFileChange={(next) => {
        setCodeFile(next);
        setCopied(false);
      }}
      onCopy={copyCode}
      onDownload={downloadCode}
      labels={{
        format: t("frontends.exportDialog.code.format"),
        file: t("frontends.exportDialog.code.file"),
        tokens: t("frontends.exportDialog.code.tokens"),
        code: t("frontends.exportDialog.code.code"),
        copy: t("frontends.exportDialog.code.copy"),
        download: t("frontends.exportDialog.code.download", { extension }),
        pendingAnnouncement: t("frontends.exportDialog.pending"),
      }}
    />
  );

  const videoPanel = (
    <VideoPanel
      frames={videoFrames}
      state={video}
      onChange={(patch) => setVideo((current) => ({ ...current, ...patch }))}
      onExport={exportVideo}
    />
  );

  const available = modes.filter((value) => value === "image" || value === "video" || value === "code");
  const panelFor = (value: ExportMode) => (value === "image" ? imagePanel : value === "video" ? videoPanel : codePanel);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      pendingAnnouncement={t("common.working")}
      title={t("frontends.exportDialog.title")}
      closeLabel={t("frontends.exportDialog.close")}
    >
      {available.length > 1 ? (
        <Tabs value={mode} onValueChange={changeMode}>
          <TabsList aria-label={t("frontends.exportDialog.modeList")}>
            {available.map((value) => (
              <TabsTab key={value} value={value}>
                {t(`frontends.exportDialog.modes.${value}`)}
              </TabsTab>
            ))}
          </TabsList>
          {available.map((value) => (
            <TabsPanel key={value} value={value} className="mt-3">
              {panelFor(value)}
            </TabsPanel>
          ))}
        </Tabs>
      ) : (
        panelFor(available[0] ?? "image")
      )}
      {failure ? (
        <NoticeCard
          variant="band"
          status="danger"
          role="alert"
          title={failure.kind === "copy" ? t("frontends.exportDialog.failures.copy") : t(`frontends.exportDialog.failures.${failure.kind}`, { reason: failure.reason })}
          actions={mode === "code" && code.status === "error" ? <Button size="sm" variant="secondary" onClick={() => { setFailure(null); setAttempt((n) => n + 1); }}>{t("frontends.exportDialog.code.retry")}</Button> : undefined}
        />
      ) : null}
      {copied ? (
        <p role="status" className="sr-only">
          {t("frontends.exportDialog.code.copied")}
        </p>
      ) : null}
    </Dialog>
  );
}
