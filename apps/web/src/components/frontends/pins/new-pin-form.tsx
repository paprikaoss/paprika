import { Crosshair, Image as ImageIcon, Link2, Paperclip, X } from "lucide-react";
import { useId, useRef, useState, type ClipboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { AttachedReference } from "@/components/ui/attached-reference";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FloatingPanelHandle } from "@/components/ui/floating-panel";
import { IconButton } from "@/components/ui/icon-button";
import { Kbd } from "@/components/ui/kbd";
import { PinBadge, PinBubble } from "@/components/ui/pin-bubble";
import { Pill } from "@/components/ui/pill";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { errorOrFallback, useAsyncAction } from "@/lib/use-async-action";
import { targetLabel } from "./pin-target";
import { RecipientSelect } from "./recipient-select";
import type { NewPinFormProps } from "./types";
import { usePinHotkeys } from "./use-pin-hotkeys";

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && Boolean(parsed.host);
  } catch {
    return false;
  }
}

export function NewPinForm({
  number,
  target,
  recipients = [],
  defaultRecipient = "",
  references = [],
  maxReferences = 6,
  onSubmit,
  onCancel,
  onAttachReference,
  onAttachImage,
  onAddLink,
  onRemoveReference,
  referenceError,
  submitShortcut,
  maxLength = 500,
  defaultAttachRegion = true,
  showAttachRegion = true,
  showChangeHint = true,
  className,
}: NewPinFormProps) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [recipient, setRecipient] = useState(defaultRecipient);
  const [attachRegion, setAttachRegion] = useState(defaultAttachRegion);
  const [linkFormOpen, setLinkFormOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [linkLabel, setLinkLabel] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const action = useAsyncAction();
  const upload = useAsyncAction();
  const scope = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const imageBtn = useRef<HTMLButtonElement>(null);
  const linkBtn = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const atLimit = references.length >= maxReferences;
  const hasRichRefs = Boolean(onAttachImage || onAddLink);
  const showRefsSection = hasRichRefs || Boolean(onAttachReference) || references.length > 0;

  const submit = () => {
    const body = text.trim();
    if (!body || action.pending || upload.pending) return undefined;
    return action.run(() => onSubmit({ text: body, recipient, attachRegion }));
  };

  const closeLinkForm = () => {
    setLinkFormOpen(false);
    setLinkUrl("");
    setLinkLabel("");
    setLinkError(null);
    linkBtn.current?.focus();
  };

  usePinHotkeys(scope, {
    submit: () => void submit(),
    cancel: linkFormOpen ? closeLinkForm : onCancel,
  });

  const handleImageFile = (file: File | undefined) => {
    if (!file || !onAttachImage || atLimit || upload.pending) return;
    setLinkError(null);
    void upload.run(() => onAttachImage(file));
  };

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!onAttachImage || atLimit || upload.pending) return;
    const items = event.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          event.preventDefault();
          handleImageFile(file);
          return;
        }
      }
    }
  };

  const submitLink = () => {
    if (!onAddLink) return;
    if (atLimit) {
      setLinkError(t("frontends.pins.referenceLimitReached", { max: maxReferences }));
      return;
    }
    const url = linkUrl.trim();
    if (!isValidHttpUrl(url)) {
      setLinkError(t("frontends.pins.linkInvalid"));
      return;
    }
    const label = linkLabel.trim();
    onAddLink(label ? { url, label } : { url });
    closeLinkForm();
  };

  const removeReference = (id: string, index: number) => {
    if (!onRemoveReference) return;
    onRemoveReference(id);
    const list = scope.current?.querySelectorAll<HTMLButtonElement>("[data-ref-remove]");
    if (list && list.length > 1) {
      const next = list[index + 1] ?? list[index - 1];
      next?.focus();
    } else {
      (imageBtn.current ?? linkBtn.current ?? scope.current?.querySelector<HTMLElement>("textarea"))?.focus();
    }
  };

  const refFailure = linkError ?? referenceError ?? (upload.error !== null ? errorOrFallback(upload.error, t("frontends.pins.unknownError")) : null);

  return (
    <PinBubble role="group" aria-labelledby={titleId} className={className ?? "w-90"} data-testid="new-pin-form">
      <div ref={scope} className="flex flex-col gap-3">
        <FloatingPanelHandle
          label={t("frontends.pins.moveComposer")}
          hint={t("frontends.pins.moveHint")}
          className="-mx-1 -mt-0.5 flex items-center gap-2 rounded-md px-1 py-0.5"
        >
          <PinBadge number={number} />
          <h2 id={titleId} className="min-w-0 flex-1 text-sm font-bold text-fg">
            {t("frontends.pins.newTitle")}
          </h2>
          <IconButton size="xs" aria-label={t("frontends.pins.close")} onClick={onCancel}>
            <X aria-hidden="true" />
          </IconButton>
        </FloatingPanelHandle>
        <div className="flex items-center gap-2">
          <Pill icon={<Crosshair />} className="min-w-0 max-w-full">
            <span className="truncate">{t("frontends.pins.target", { target: targetLabel(t, target) })}</span>
          </Pill>
          {showChangeHint ? <span className="text-xs text-muted">{t("frontends.pins.changeTarget")}</span> : null}
        </div>
        <TextArea
          autoFocus
          aria-label={t("frontends.pins.placeholder")}
          placeholder={t("frontends.pins.placeholder")}
          value={text}
          maxLength={maxLength}
          counter={`${text.length}/${maxLength}`}
          resizable={{
            minHeight: 88,
            maxHeight: 280,
            defaultHeight: 96,
            label: t("frontends.pins.resizeLabel"),
            hint: t("frontends.pins.resizeHint"),
          }}
          readOnly={action.pending}
          aria-busy={action.pending || undefined}
          onPaste={handlePaste}
          onChange={(event) => {
            setText(event.target.value);
            action.clearError();
          }}
        />
        {showAttachRegion ? <Checkbox checked={attachRegion} onCheckedChange={(next) => setAttachRegion(next === true)} label={t("frontends.pins.attachRegion")} /> : null}
        {showRefsSection ? (
          <div className="flex flex-col gap-1.5" data-testid="pin-references-composer">
            <div className="flex items-center gap-1.5">
              <span className="flex-1 text-sm font-semibold text-muted">
                {hasRichRefs && references.length > 0 ? t("frontends.pins.referencesCount", { count: references.length, max: maxReferences }) : t("frontends.pins.references")}
              </span>
              {onAttachImage ? (
                <>
                  <input
                    ref={fileInput}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    data-testid="pin-ref-file-input"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      handleImageFile(file);
                    }}
                  />
                  <Button
                    ref={imageBtn}
                    variant="secondary"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    disabled={atLimit || upload.pending || action.pending}
                    aria-busy={upload.pending || undefined}
                    pendingAnnouncement={t("frontends.pins.uploadingReference")}
                    onClick={() => fileInput.current?.click()}
                  >
                    <ImageIcon aria-hidden="true" />
                    {t("frontends.pins.attachImage")}
                  </Button>
                </>
              ) : null}
              {onAddLink ? (
                <Button
                  ref={linkBtn}
                  variant="secondary"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  disabled={atLimit || action.pending}
                  aria-expanded={linkFormOpen}
                  onClick={() => {
                    if (linkFormOpen) {
                      closeLinkForm();
                    } else {
                      setLinkFormOpen(true);
                      setLinkError(null);
                    }
                  }}
                >
                  <Link2 aria-hidden="true" />
                  {t("frontends.pins.attachLink")}
                </Button>
              ) : null}
              {!hasRichRefs && onAttachReference ? (
                <Button variant="secondary" size="sm" className="h-7 px-2.5 text-sm" onClick={onAttachReference}>
                  <Paperclip aria-hidden="true" />
                  {t("frontends.pins.attach")}
                </Button>
              ) : null}
            </div>
            {linkFormOpen ? (
              <div className="flex flex-col gap-1.5 rounded-lg border border-select bg-surface p-2" data-testid="pin-ref-link-form">
                <TextField
                  autoFocus
                  aria-label={t("frontends.pins.linkUrlLabel")}
                  placeholder={t("frontends.pins.linkUrlPlaceholder")}
                  value={linkUrl}
                  className="h-7.5 text-xs"
                  onChange={(event) => {
                    setLinkUrl(event.target.value);
                    setLinkError(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
                      event.preventDefault();
                      submitLink();
                    }
                  }}
                />
                <div className="flex items-center gap-1.5">
                  <TextField
                    aria-label={t("frontends.pins.linkLabelLabel")}
                    placeholder={t("frontends.pins.linkLabelPlaceholder")}
                    value={linkLabel}
                    maxLength={160}
                    className="h-7.5 flex-1 text-xs"
                    onChange={(event) => setLinkLabel(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
                        event.preventDefault();
                        submitLink();
                      }
                    }}
                  />
                  <Button size="sm" className="h-7.5 px-2.5 text-xs" onClick={submitLink}>
                    {t("frontends.pins.addLink")}
                  </Button>
                </div>
              </div>
            ) : null}
            {refFailure ? (
              <p role="alert" className="m-0 text-xs font-medium text-red-ink">
                {refFailure}
              </p>
            ) : null}
            {references.map((reference, index) => (
              <AttachedReference
                key={reference.id}
                thumbnailSrc={reference.kind === "image" ? reference.thumbnailSrc : undefined}
                thumbnailAlt={reference.name}
                icon={reference.kind === "image" ? <ImageIcon aria-hidden="true" /> : <Link2 aria-hidden="true" />}
                name={reference.name}
                detail={reference.detail}
                removeLabel={t("frontends.pins.removeReference", { name: reference.name })}
                onRemove={onRemoveReference ? () => removeReference(reference.id, index) : undefined}
                data-ref-item={reference.kind}
              />
            ))}
          </div>
        ) : null}
        {recipients.length > 0 ? (
          <div className="flex items-center gap-2">
            <span className="flex-1 text-sm font-semibold text-muted">{t("frontends.pins.to")}</span>
            <RecipientSelect label={t("frontends.pins.to")} groups={recipients} value={recipient} onChange={setRecipient} />
          </div>
        ) : null}
        <div className="flex items-center gap-1.5 border-t border-line pt-3">
          {submitShortcut?.map((key) => (
            <Kbd key={key}>{key}</Kbd>
          ))}
          <span className="flex-1" />
          <Button variant="secondary" size="sm" className="h-7.5" onClick={onCancel}>
            {t("frontends.pins.cancel")}
          </Button>
          <Button size="sm" className="h-7.5" disabled={!text.trim() || upload.pending} aria-busy={action.pending || undefined} pendingAnnouncement={t("common.working")} onClick={submit}>
            {t("frontends.pins.send")}
          </Button>
        </div>
        {action.error !== null ? (
          <p role="alert" className="m-0 text-sm font-medium text-red-ink">
            {t("frontends.pins.failed", { message: errorOrFallback(action.error, t("frontends.pins.unknownError")) })}
          </p>
        ) : null}
      </div>
    </PinBubble>
  );
}
