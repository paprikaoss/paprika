import { Check, Copy, Download, ExternalLink, Printer } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { InlineNotice } from "@/components/ui/inline-notice";
import { NoticeCard } from "@/components/ui/notice-card";
import { SecretField } from "@/components/ui/secret-field";
import { TextField } from "@/components/ui/text-field";
import { copyText } from "@/lib/copy-text";
import { codesFile, countdown, defaultSteps, isShownCode } from "./model";
import { AuthPage, ClaimLine, clock, failureText, Meter, RateLimit, Steps, useWait } from "./parts";
import type {
  AuthFailure,
  RecoveryScreenProps,
  SetupBusyScreenProps,
  SetupCodesScreenProps,
  SetupExpiredScreenProps,
  SetupProfileScreenProps,
  UnlockScreenProps,
} from "./types";

export function SetupProfileScreen({ minPassword, expiresAt, onSubmit, steps = defaultSteps, variant = "new" }: SetupProfileScreenProps) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<AuthFailure>();
  const long = [...password].length >= minPassword;
  const same = password === repeat;
  const ready = name.trim().length > 0 && long && same && !pending;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setPending(true);
    setFailure(undefined);
    const result = await onSubmit(name.trim(), password);
    setPending(false);
    setFailure(result);
  };
  const toggle = t("frontends.auth.fields.show");
  return (
    <AuthPage labelledBy={id} title={t(`frontends.auth.profile.title.${variant}`)} intro={t(`frontends.auth.profile.intro.${variant}`)} before={<Steps steps={steps} current="profile" />}>
      {expiresAt ? <ClaimLine>{t("frontends.auth.profile.claim", { time: clock(expiresAt, i18n.resolvedLanguage) })}</ClaimLine> : null}
      <form className="flex flex-col gap-4.5" onSubmit={submit} noValidate>
        <TextField label={t("frontends.auth.fields.name")} value={name} onValueChange={setName} autoComplete="name" maxLength={80} required />
        <div className="flex flex-col gap-1.5">
          <SecretField label={t("frontends.auth.fields.password")} toggleLabel={toggle} value={password} onValueChange={setPassword} autoComplete="new-password" required />
          <Meter password={password} min={minPassword} />
        </div>
        <SecretField
          label={t("frontends.auth.fields.repeat")}
          toggleLabel={toggle}
          value={repeat}
          onValueChange={setRepeat}
          autoComplete="new-password"
          error={repeat && !same ? t("frontends.auth.errors.mismatch") : undefined}
          invalid={repeat ? !same : undefined}
          required
        />
        {failureText(t, failure) ? <InlineNotice tone="error">{failureText(t, failure)}</InlineNotice> : null}
        <Button type="submit" disabled={!ready} data-pending={pending ? "" : undefined} pendingAnnouncement={t("common.working")} className="w-full">
          {t("frontends.auth.continue")}
        </Button>
      </form>
    </AuthPage>
  );
}

export function SetupCodesScreen({ codes, onConfirm, steps = defaultSteps }: SetupCodesScreenProps) {
  const { t } = useTranslation();
  const id = useId();
  const [typed, setTyped] = useState("");
  const [pending, setPending] = useState(false);
  const [copied, setCopied] = useState(false);
  const [failure, setFailure] = useState<AuthFailure>();
  const known = isShownCode(codes, typed);
  const text = codesFile(codes, t("frontends.auth.codes.fileTitle"));
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const link = Object.assign(document.createElement("a"), { href: url, download: "paprika-recovery-codes.txt" });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!known || pending) return;
    setPending(true);
    setFailure(undefined);
    const result = await onConfirm(typed);
    setPending(false);
    setFailure(result);
  };
  return (
    <AuthPage labelledBy={id} title={t("frontends.auth.codes.title")} intro={t("frontends.auth.codes.intro")} before={<Steps steps={steps} current="codes" />}>
      <ol aria-label={t("frontends.auth.codes.list")} className="flex flex-col gap-2 rounded-[10px] border border-line bg-surface p-3.5 print:border-0">
        {codes.map((code, i) => (
          <li key={code} className="flex items-baseline gap-2.5">
            <span aria-hidden="true" className="w-3 text-xs text-muted">
              {i + 1}
            </span>
            <code className="font-mono text-sm font-semibold tracking-[0.5px] text-fg">{code}</code>
          </li>
        ))}
      </ol>
      <div className="flex gap-2 print:hidden">
        <Button
          variant="secondary"
          className="flex-1 px-2"
          onClick={async () => {
            setCopied(await copyText(text));
          }}
        >
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? t("frontends.auth.codes.copied") : t("frontends.auth.codes.copy")}
        </Button>
        <Button variant="secondary" className="flex-1 px-2" onClick={download}>
          <Download aria-hidden="true" />
          {t("frontends.auth.codes.download")}
        </Button>
        <Button variant="secondary" className="flex-1 px-2" onClick={() => globalThis.print()}>
          <Printer aria-hidden="true" />
          {t("frontends.auth.codes.print")}
        </Button>
      </div>
      <NoticeCard variant="band" status="warning" title={t("frontends.auth.codes.warningTitle")} className="print:hidden">
        {t("frontends.auth.codes.warning")}
      </NoticeCard>
      <form className="flex flex-col gap-4.5 print:hidden" onSubmit={submit} noValidate>
        <TextField
          label={t("frontends.auth.codes.confirm")}
          description={t("frontends.auth.codes.hint")}
          value={typed}
          onValueChange={setTyped}
          autoComplete="off"
          spellCheck={false}
          className="font-mono"
          error={failureText(t, failure)}
        />
        <Button type="submit" disabled={!known || pending} data-pending={pending ? "" : undefined} pendingAnnouncement={t("common.working")} className="w-full">
          {t("frontends.auth.continue")}
        </Button>
      </form>
    </AuthPage>
  );
}

export function UnlockScreen({ variant, remember, onUnlock, onUseCode, now }: UnlockScreenProps) {
  const { t } = useTranslation();
  const id = useId();
  const [password, setPassword] = useState("");
  const [keep, setKeep] = useState(remember?.checked ?? false);
  const canRemember = remember !== undefined && remember.keychain !== "none";
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<AuthFailure>();
  const wait = useWait(now);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!password || pending || wait.left > 0) return;
    setPending(true);
    setFailure(undefined);
    const result = await (remember ? onUnlock(password, canRemember && keep) : onUnlock(password));
    setPending(false);
    setFailure(result);
    if (result?.retryAfter) wait.start(result.retryAfter);
    else wait.clear();
  };
  const error = failureText(t, failure);
  return (
    <AuthPage labelledBy={id} title={t(`frontends.auth.unlock.title.${variant}`)} intro={failure ? undefined : t(`frontends.auth.unlock.intro.${variant}`)}>
      <form className="flex flex-col gap-4.5" onSubmit={submit} noValidate>
        {remember?.failed ? (
          <NoticeCard variant="band" status="warning" title={t("frontends.auth.unlock.remember.failedTitle")}>
            {t("frontends.auth.unlock.remember.failed")}
          </NoticeCard>
        ) : null}
        <SecretField
          label={t("frontends.auth.fields.password")}
          toggleLabel={t("frontends.auth.fields.show")}
          value={password}
          onValueChange={setPassword}
          autoComplete="current-password"
          error={error}
          invalid={error ? true : undefined}
          required
        />
        {remember ? (
          <Checkbox
            label={t("frontends.auth.unlock.remember.label")}
            description={t(`frontends.auth.unlock.remember.hint.${remember.keychain}`)}
            checked={canRemember && keep}
            disabled={!canRemember}
            onCheckedChange={(next) => setKeep(next === true)}
          />
        ) : null}
        <RateLimit left={wait.left} />
        <Button type="submit" disabled={!password || pending || wait.left > 0} data-pending={pending ? "" : undefined} pendingAnnouncement={t("common.working")} className="w-full">
          {wait.left > 0 ? t("frontends.auth.unlock.waiting", { time: countdown(wait.left) }) : t("frontends.auth.unlock.submit")}
        </Button>
        <Button variant="ghost" onClick={onUseCode} className="w-full text-select-ink">
          {t("frontends.auth.unlock.useCode")}
        </Button>
      </form>
    </AuthPage>
  );
}

export function RecoveryScreen({ minPassword, onSubmit, onBack, now }: RecoveryScreenProps) {
  const { t } = useTranslation();
  const id = useId();
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<AuthFailure>();
  const wait = useWait(now);
  const same = password === repeat;
  const ready = code.trim().length > 0 && [...password].length >= minPassword && same && !pending && wait.left === 0;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setPending(true);
    setFailure(undefined);
    const result = await onSubmit(code, password);
    setPending(false);
    setFailure(result);
    if (result?.retryAfter) wait.start(result.retryAfter);
    else wait.clear();
  };
  const error = failureText(t, failure);
  const toggle = t("frontends.auth.fields.show");
  return (
    <AuthPage labelledBy={id} title={t("frontends.auth.recovery.title")} intro={t("frontends.auth.recovery.intro")}>
      <form className="flex flex-col gap-4.5" onSubmit={submit} noValidate>
        <TextField
          label={t("frontends.auth.recovery.code")}
          value={code}
          onValueChange={setCode}
          autoComplete="off"
          spellCheck={false}
          className="font-mono"
          error={failure?.kind === "wrong-code" ? error : undefined}
          required
        />
        <div className="flex flex-col gap-1.5">
          <SecretField label={t("frontends.auth.recovery.newPassword")} toggleLabel={toggle} value={password} onValueChange={setPassword} autoComplete="new-password" required />
          <Meter password={password} min={minPassword} />
        </div>
        <SecretField
          label={t("frontends.auth.recovery.repeat")}
          toggleLabel={toggle}
          value={repeat}
          onValueChange={setRepeat}
          autoComplete="new-password"
          error={repeat && !same ? t("frontends.auth.errors.mismatch") : undefined}
          invalid={repeat ? !same : undefined}
          required
        />
        {error && failure?.kind !== "wrong-code" ? <InlineNotice tone="error">{error}</InlineNotice> : null}
        <RateLimit left={wait.left} />
        <Button type="submit" disabled={!ready} data-pending={pending ? "" : undefined} pendingAnnouncement={t("common.working")} className="w-full">
          {wait.left > 0 ? t("frontends.auth.unlock.waiting", { time: countdown(wait.left) }) : t("frontends.auth.recovery.submit")}
        </Button>
        <Button variant="ghost" onClick={onBack} className="w-full text-select-ink">
          {t("frontends.auth.recovery.back")}
        </Button>
      </form>
    </AuthPage>
  );
}

export const dockerSetupCommand = "docker compose exec paprika /app/paprika setup-link";
export const localSetupCommand = "paprika setup-link";

function SetupCommand({ label, command }: { label: string; command: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-semibold text-fg">{label}</span>
        <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg border border-line bg-surface p-3 font-mono text-[11px] leading-normal text-fg">{command}</pre>
      </div>
      <Button variant="secondary" className="w-full" onClick={async () => setCopied(await copyText(command))}>
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        {copied ? t("frontends.auth.codes.copied") : t("frontends.auth.busy.copy")}
      </Button>
    </div>
  );
}

export function SetupBusyScreen({ from, startedAt, expiresAt, docker, localUrl }: SetupBusyScreenProps) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const language = i18n.resolvedLanguage;
  if (!from && docker) {
    return (
      <AuthPage labelledBy={id} title={t("frontends.auth.busy.dockerTitle")} intro={t("frontends.auth.busy.dockerIntro")}>
        <SetupCommand label={t("frontends.auth.busy.dockerCommand")} command={dockerSetupCommand} />
        <p className="text-sm leading-[1.45] text-muted">{t("frontends.auth.busy.linkNote")}</p>
      </AuthPage>
    );
  }
  return (
    <AuthPage
      labelledBy={id}
      title={t(from ? "frontends.auth.busy.title" : "frontends.auth.busy.localTitle")}
      intro={from ? t("frontends.auth.busy.intro", { time: clock(startedAt, language), from }) : t("frontends.auth.busy.localIntro")}
    >
      {from && expiresAt ? <ClaimLine>{t("frontends.auth.busy.deadline", { time: clock(expiresAt, language) })}</ClaimLine> : null}
      {!from && localUrl ? (
        <div className="flex flex-col gap-1.5 border-b border-line pb-4">
          <Button render={<a href={localUrl} target="_blank" rel="noopener noreferrer" />} className="w-full">
            {t("frontends.auth.busy.openLocal")}
            <ExternalLink aria-hidden="true" />
          </Button>
          <span className="truncate text-center font-mono text-xs text-muted">{localUrl}</span>
        </div>
      ) : null}
      {from ? null : <SetupCommand label={t("frontends.auth.busy.localCommand")} command={localSetupCommand} />}
      <p className="text-sm leading-[1.45] text-muted">{t("frontends.auth.restartHelp")}</p>
    </AuthPage>
  );
}

export function SetupExpiredScreen({ onReload }: SetupExpiredScreenProps) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <AuthPage labelledBy={id} title={t("frontends.auth.expired.title")} intro={t("frontends.auth.expired.intro")}>
      <p className="text-sm leading-[1.45] text-muted">{t("frontends.auth.restartHelp")}</p>
      <Button variant="secondary" onClick={onReload} className="w-full">
        {t("frontends.auth.expired.reload")}
      </Button>
    </AuthPage>
  );
}
