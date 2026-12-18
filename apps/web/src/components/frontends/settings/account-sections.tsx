import { Check, Copy, Download, KeyRound, Laptop, Monitor, ShieldCheck, Smartphone, Ticket, User } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { InlineNotice } from "@/components/ui/inline-notice";
import { SecretField } from "@/components/ui/secret-field";
import { Tag } from "@/components/ui/tag";
import { TextField } from "@/components/ui/text-field";
import { copyText } from "@/lib/copy-text";
import { cn } from "@/lib/utils";
import { TwoFactorPairing } from "../_shared";
import { deviceLabel, initialsOf } from "./model";
import { Card, useFailureText, useWhen } from "./parts";
import type { ComputerSummary, EncryptionSummary, Outcome, SettingsFailure, SettingsProps } from "./types";

function SectionIcon({ tone = "neutral", children }: { tone?: "green" | "yellow" | "red" | "neutral"; children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-8.5 shrink-0 items-center justify-center rounded-lg border border-line [&_svg]:size-4",
        tone === "green"
          ? "bg-green-soft text-green-soft-ink"
          : tone === "yellow"
            ? "bg-yellow-soft text-yellow-soft-ink"
            : tone === "red"
              ? "bg-red-soft text-red-soft-ink"
              : "bg-surface text-muted",
      )}
    >
      {children}
    </span>
  );
}

type ProfileProps = Pick<SettingsProps, "profileName" | "onRenameProfile" | "deviceFingerprint">;

export function ProfileSection({ profileName, onRenameProfile, deviceFingerprint }: ProfileProps) {
  const { t } = useTranslation();
  const id = useId();
  const failureText = useFailureText();
  const [name, setName] = useState(profileName);
  const lastProfileName = useRef(profileName);
  useEffect(() => {
    if (profileName === lastProfileName.current) return;
    setName((current) => (current.trim() === lastProfileName.current ? profileName : current));
    lastProfileName.current = profileName;
  }, [profileName]);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<SettingsFailure>();
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const trimmed = name.trim();
  const changed = trimmed !== profileName;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!changed || !trimmed || pending) return;
    setPending(true);
    setFailure(undefined);
    const result = await onRenameProfile(trimmed);
    setPending(false);
    setSaved(result.ok);
    if (!result.ok) setFailure(result.failure);
  };
  return (
    <div className="flex flex-col gap-4">
      <Card
        labelledBy={`${id}-data`}
        leading={
          <SectionIcon>
            <User />
          </SectionIcon>
        }
        title={t("frontends.settings.profile.card")}
      >
        <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
          <div className="flex items-center gap-4">
            <Avatar initials={initialsOf(trimmed || profileName)} tone="select-pill" size="lg" />
            <TextField
              fieldClassName="min-w-0 flex-1"
              label={t("frontends.settings.profile.name")}
              value={name}
              onValueChange={(next) => {
                setName(next);
                setSaved(false);
              }}
              maxLength={80}
              autoComplete="name"
              error={failureText(failure)}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3.5">
            <div className="flex items-center gap-2">
              <Button type="submit" size="sm" disabled={!changed || !trimmed || pending} data-pending={pending ? "" : undefined} pendingAnnouncement={t("frontends.settings.working")}>
                {t("frontends.settings.profile.save")}
              </Button>
              <Button size="sm" variant="secondary" disabled={!changed || pending} onClick={() => setName(profileName)}>
                {t("frontends.settings.cancel")}
              </Button>
            </div>
            <span role="status" className="text-xs text-muted">
              {saved ? t("frontends.settings.profile.saved") : ""}
            </span>
          </div>
        </form>
      </Card>
      {deviceFingerprint ? (
        <Card
          labelledBy={`${id}-key`}
          leading={
            <SectionIcon>
              <KeyRound />
            </SectionIcon>
          }
          title={t("frontends.settings.profile.keyCard")}
          description={t("frontends.settings.profile.keyText")}
        >
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-bold tracking-wide text-muted uppercase">{t("frontends.settings.profile.key")}</span>
            <div className="flex h-10 items-center gap-2 rounded-lg border border-line bg-bg ps-3.5 pe-1.5">
              <code className="min-w-0 flex-1 truncate font-mono text-xs text-fg">{deviceFingerprint}</code>
              <Button size="sm" variant="ghost" className="px-2 text-select-ink" onClick={async () => setCopied(await copyText(deviceFingerprint))}>
                {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                {copied ? t("frontends.settings.copied") : t("frontends.settings.copy")}
              </Button>
            </div>
          </div>
        </Card>
      ) : null}
    </div>
  );
}

type SecurityProps = Pick<
  SettingsProps,
  | "minPassword"
  | "recoveryCodesLeft"
  | "recoveryCodesTotal"
  | "onChangePassword"
  | "onRegenerateCodes"
  | "sessions"
  | "sessionsError"
  | "onEndSession"
  | "onEndOtherSessions"
  | "onLockNow"
  | "twoFactor"
  | "onStartTwoFactor"
  | "onEnableTwoFactor"
  | "onDisableTwoFactor"
  | "encryption"
  | "onEncrypt"
  | "onDeletePlainCopy"
  | "computer"
  | "onRememberHere"
  | "onForgetHere"
> & { now: number };

export function SecuritySection(props: SecurityProps) {
  const id = useId();
  return (
    <div className="flex flex-col gap-4">
      {props.encryption ? <EncryptionCard id={`${id}-crypto`} encryption={props.encryption} onEncrypt={props.onEncrypt} onDeletePlainCopy={props.onDeletePlainCopy} /> : null}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <PasswordCard id={`${id}-password`} minPassword={props.minPassword} onChangePassword={props.onChangePassword} />
        <div className="flex flex-col gap-4">
          <CodesCard id={`${id}-codes`} left={props.recoveryCodesLeft} total={props.recoveryCodesTotal} onRegenerate={props.onRegenerateCodes} />
          <TwoFactorCard
            id={`${id}-2fa`}
            on={props.twoFactor}
            onStart={props.onStartTwoFactor}
            onEnable={props.onEnableTwoFactor}
            onDisable={props.onDisableTwoFactor}
          />
          {props.computer ? <ComputerCard id={`${id}-computer`} computer={props.computer} onRemember={props.onRememberHere} onForget={props.onForgetHere} /> : null}
        </div>
      </div>
      <SessionsCard id={`${id}-sessions`} {...props} />
    </div>
  );
}

function PasswordCard({ id, minPassword, onChangePassword }: { id: string } & Pick<SettingsProps, "minPassword" | "onChangePassword">) {
  const { t } = useTranslation();
  const failureText = useFailureText();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<SettingsFailure>();
  const [done, setDone] = useState(false);
  const length = [...next].length;
  const same = next === repeat;
  const ready = current.length > 0 && length >= minPassword && same && !pending;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setPending(true);
    setFailure(undefined);
    setDone(false);
    const result = await onChangePassword(current, next);
    setPending(false);
    if (result.ok) {
      setCurrent("");
      setNext("");
      setRepeat("");
      setDone(true);
    } else setFailure(result.failure);
  };
  const show = t("frontends.settings.security.show");
  const wrong = failure?.kind === "wrong-password";
  return (
    <Card
      labelledBy={id}
      className="h-full"
      leading={
        <SectionIcon>
          <KeyRound />
        </SectionIcon>
      }
      title={t("frontends.settings.security.password")}
    >
      <form className="flex flex-1 flex-col gap-3.5" onSubmit={submit} noValidate>
        <SecretField
          label={t("frontends.settings.security.current")}
          toggleLabel={show}
          value={current}
          onValueChange={setCurrent}
          autoComplete="current-password"
          error={wrong ? failureText(failure) : undefined}
          invalid={wrong ? true : undefined}
        />
        <SecretField
          label={t("frontends.settings.security.next")}
          toggleLabel={show}
          value={next}
          onValueChange={setNext}
          autoComplete="new-password"
          description={t("frontends.settings.security.length", { count: length, min: minPassword })}
        />
        <SecretField
          label={t("frontends.settings.security.repeat")}
          toggleLabel={show}
          value={repeat}
          onValueChange={setRepeat}
          autoComplete="new-password"
          error={repeat && !same ? t("frontends.settings.errors.mismatch") : undefined}
          invalid={repeat ? !same : undefined}
        />
        {failure && !wrong ? <InlineNotice tone="error">{failureText(failure)}</InlineNotice> : null}
        {done ? (
          <InlineNotice tone="info">
            {t("frontends.settings.security.changed")}
          </InlineNotice>
        ) : null}
        <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-line pt-3.5">
          <Button type="submit" size="sm" disabled={!ready} data-pending={pending ? "" : undefined} pendingAnnouncement={t("frontends.settings.working")}>
            {t("frontends.settings.security.change")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function CodesCard({ id, left, total, onRegenerate }: { id: string; left: number; total: number; onRegenerate: SettingsProps["onRegenerateCodes"] }) {
  const { t } = useTranslation();
  const failureText = useFailureText();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<SettingsFailure>();
  const [codes, setCodes] = useState<string[]>();
  const [copied, setCopied] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    setPassword("");
    setFailure(undefined);
    setCodes(undefined);
    setCopied(false);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!password || pending) return;
    setPending(true);
    setFailure(undefined);
    const result = await onRegenerate(password);
    setPending(false);
    setPassword("");
    if (result.ok) setCodes(result.value);
    else setFailure(result.failure);
  };
  const fileText = codes ? `${t("frontends.settings.security.fileTitle")}\n\n${codes.map((code, i) => `${i + 1}. ${code}`).join("\n")}\n` : "";
  const download = () => {
    const url = URL.createObjectURL(new Blob([fileText], { type: "text/plain;charset=utf-8" }));
    const link = Object.assign(document.createElement("a"), { href: url, download: "paprika-recovery-codes.txt" });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  return (
    <Card
      labelledBy={id}
      leading={
        <SectionIcon tone={left <= 2 ? "red" : "neutral"}>
          <Ticket />
        </SectionIcon>
      }
      title={t("frontends.settings.security.codes")}
      description={t("frontends.settings.security.codesText")}
      aside={<Tag tone={left <= 2 ? "red" : "yellow"}>{t("frontends.settings.security.codesLeft", { left, total })}</Tag>}
    >
      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3.5">
        <Button ref={trigger} variant="secondary" size="sm" onClick={() => setOpen(true)}>
          {t("frontends.settings.security.regenerate")}
        </Button>
      </div>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) close();
        }}
        title={codes ? t("frontends.settings.security.newCodesTitle") : t("frontends.settings.security.regenerateTitle")}
        description={codes ? t("frontends.settings.security.newCodesText") : t("frontends.settings.security.regenerateText", { left })}
        closeLabel={t("frontends.settings.close")}
        pendingAnnouncement={t("frontends.settings.working")}
        contentProps={{ finalFocus: () => trigger.current }}
        className="w-110"
      >
        {codes ? (
          <div className="flex flex-col gap-3.5">
            <ol aria-label={t("frontends.settings.security.codes")} className="flex flex-col gap-2 rounded-[10px] border border-line bg-surface p-3.5">
              {codes.map((code, i) => (
                <li key={code} className="flex items-baseline gap-2.5">
                  <span aria-hidden="true" className="w-3 text-xs text-muted">
                    {i + 1}
                  </span>
                  <code className="font-mono text-sm font-semibold tracking-[0.5px] text-fg">{code}</code>
                </li>
              ))}
            </ol>
            <div className="flex gap-2">
              <Button variant="secondary" className="flex-1" onClick={async () => setCopied(await copyText(fileText))}>
                {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                {copied ? t("frontends.settings.copied") : t("frontends.settings.copy")}
              </Button>
              <Button variant="secondary" className="flex-1" onClick={download}>
                <Download aria-hidden="true" />
                {t("frontends.settings.security.download")}
              </Button>
            </div>
            <Button onClick={close}>{t("frontends.settings.security.done")}</Button>
          </div>
        ) : (
          <form className="flex flex-col gap-3.5" onSubmit={submit} noValidate>
            <SecretField
              label={t("frontends.settings.security.password")}
              toggleLabel={t("frontends.settings.security.show")}
              value={password}
              onValueChange={setPassword}
              autoComplete="current-password"
              error={failureText(failure)}
              invalid={failure ? true : undefined}
              autoFocus
            />
            <div className="flex gap-2">
              <Button variant="secondary" className="flex-1" onClick={close}>
                {t("frontends.settings.cancel")}
              </Button>
              <Button type="submit" className="flex-1" disabled={!password || pending} data-pending={pending ? "" : undefined} pendingAnnouncement={t("frontends.settings.working")}>
                {t("frontends.settings.security.regenerateSubmit")}
              </Button>
            </div>
          </form>
        )}
      </Dialog>
    </Card>
  );
}

function TwoFactorCard({
  id,
  on,
  onStart,
  onEnable,
  onDisable,
}: {
  id: string;
  on?: boolean;
  onStart: SettingsProps["onStartTwoFactor"];
  onEnable: SettingsProps["onEnableTwoFactor"];
  onDisable: SettingsProps["onDisableTwoFactor"];
}) {
  const { t } = useTranslation();
  const failureText = useFailureText();
  const [pairing, setPairing] = useState<{ secret: string; uri: string }>();
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<SettingsFailure>();
  const run = async (step: () => Promise<Outcome<unknown>>, after?: () => void) => {
    setPending(true);
    setFailure(undefined);
    const result = await step();
    setPending(false);
    if (result.ok) after?.();
    else setFailure(result.failure);
    return result;
  };
  const cancel = () => {
    setPairing(undefined);
    setCode("");
    setFailure(undefined);
  };
  const start = () =>
    run(async () => {
      const result = await onStart();
      if (result.ok) setPairing(result.value);
      return result;
    });
  const enable = (event: FormEvent) => {
    event.preventDefault();
    if (code.length === 6 && !pending) void run(() => onEnable(code), cancel);
  };
  const disable = (event: FormEvent) => {
    event.preventDefault();
    if (password && !pending) void run(() => onDisable(password), () => setPassword(""));
  };
  const busy = { "data-pending": pending ? "" : undefined, pendingAnnouncement: t("frontends.settings.working") };
  if (pairing)
    return (
      <Card
        labelledBy={id}
        leading={
          <SectionIcon>
            <Smartphone />
          </SectionIcon>
        }
        title={t("frontends.settings.security.twoFactorSetup")}
      >
        <form className="flex flex-col gap-3.5" onSubmit={enable} noValidate>
          <TwoFactorPairing
            secret={pairing.secret}
            uri={pairing.uri}
            code={code}
            onCodeChange={setCode}
            error={failureText(failure)}
            labels={{
              qr: t("frontends.settings.security.twoFactorQr"),
              scan: t("frontends.settings.security.twoFactorScan"),
              byHand: t("frontends.settings.security.twoFactorByHand"),
              copy: t("frontends.settings.security.twoFactorCopy"),
              copied: t("frontends.settings.copied"),
              code: t("frontends.settings.security.twoFactorCode"),
              codeHint: t("frontends.settings.security.twoFactorCodeHint"),
            }}
          />
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3.5">
            <Button size="sm" variant="secondary" onClick={cancel}>
              {t("frontends.settings.cancel")}
            </Button>
            <Button size="sm" type="submit" disabled={code.length !== 6 || pending} {...busy}>
              {t("frontends.settings.security.twoFactorEnable")}
            </Button>
          </div>
        </form>
      </Card>
    );
  const state = on ? <Tag tone="green">{t("frontends.settings.security.twoFactorOn")}</Tag> : <Tag>{t("frontends.settings.security.twoFactorOff")}</Tag>;
  return (
    <Card
      labelledBy={id}
      leading={
        <SectionIcon tone={on ? "green" : "neutral"}>
          <Smartphone />
        </SectionIcon>
      }
      title={t("frontends.settings.security.twoFactor")}
      description={on ? t("frontends.settings.security.twoFactorOnText") : t("frontends.settings.security.twoFactorText")}
      aside={on === undefined ? null : state}
    >
      {on ? (
        <form className="flex flex-col gap-3.5" onSubmit={disable} noValidate>
          <SecretField
            label={t("frontends.settings.security.twoFactorPassword")}
            toggleLabel={t("frontends.settings.security.show")}
            value={password}
            onValueChange={setPassword}
            autoComplete="current-password"
            error={failureText(failure)}
          />
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3.5">
            <Button type="submit" size="sm" variant="destructive" disabled={!password || pending} {...busy}>
              {t("frontends.settings.security.twoFactorDisable")}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-col gap-3">
          {failure ? <InlineNotice tone="error">{failureText(failure)}</InlineNotice> : null}
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3.5">
            <Button size="sm" variant="secondary" disabled={pending || on === undefined} onClick={() => void start()} {...busy}>
              {t("frontends.settings.security.twoFactorStart")}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function EncryptionCard({
  id,
  encryption,
  onEncrypt,
  onDeletePlainCopy,
}: {
  id: string;
  encryption: EncryptionSummary;
  onEncrypt: SettingsProps["onEncrypt"];
  onDeletePlainCopy: SettingsProps["onDeletePlainCopy"];
}) {
  const { t } = useTranslation();
  const failureText = useFailureText();
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<SettingsFailure>();
  const run = async (step: () => Promise<Outcome>) => {
    setPending(true);
    setFailure(undefined);
    const result = await step();
    setPending(false);
    if (result.ok) setPassword("");
    else setFailure(result.failure);
  };
  const encrypt = (event: FormEvent) => {
    event.preventDefault();
    if (password && !pending) void run(() => onEncrypt(password));
  };
  const plain = encryption.state === "plain";
  const migrating = encryption.state === "migrating" || (pending && plain);
  let text = t("frontends.settings.security.cryptoOk");
  if (plain) text = t("frontends.settings.security.cryptoPlain");
  else if (encryption.plainCopy) text = t("frontends.settings.security.cryptoCopy", { file: encryption.plainCopy });
  if (migrating) text = t("frontends.settings.security.cryptoRunning");
  const busy = { "data-pending": pending ? "" : undefined, pendingAnnouncement: t("frontends.settings.working") };
  return (
    <Card
      labelledBy={id}
      leading={
        <SectionIcon tone={plain ? "yellow" : "green"}>
          <ShieldCheck />
        </SectionIcon>
      }
      title={t("frontends.settings.security.crypto")}
      description={text}
      aside={<Tag tone={plain ? "yellow" : "green"}>{plain ? t("frontends.settings.security.cryptoPlainTag") : t("frontends.settings.security.cryptoOkTag")}</Tag>}
    >
      {plain && encryption.canEncrypt ? (
        <form className="flex flex-col gap-3 border-t border-line pt-3.5 sm:flex-row sm:items-end" onSubmit={encrypt} noValidate>
          <SecretField
            label={t("frontends.settings.security.cryptoPassword")}
            toggleLabel={t("frontends.settings.security.show")}
            value={password}
            onValueChange={setPassword}
            autoComplete="current-password"
            error={failureText(failure)}
            fieldClassName="min-w-0 flex-1"
          />
          <Button type="submit" disabled={!password || pending} {...busy}>
            {t("frontends.settings.security.cryptoEncrypt")}
          </Button>
        </form>
      ) : null}
      {!plain && encryption.plainCopy ? (
        <div className="flex flex-col gap-3 border-t border-line pt-3.5">
          {failure ? <InlineNotice tone="error">{failureText(failure)}</InlineNotice> : null}
          <div>
            <Button size="sm" variant="destructive" disabled={pending} onClick={() => void run(onDeletePlainCopy)} {...busy}>
              {t("frontends.settings.security.cryptoDelete")}
            </Button>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

function ComputerCard({
  id,
  computer,
  onRemember,
  onForget,
}: {
  id: string;
  computer: ComputerSummary;
  onRemember: SettingsProps["onRememberHere"];
  onForget: SettingsProps["onForgetHere"];
}) {
  const { t } = useTranslation();
  const failureText = useFailureText();
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<SettingsFailure>();
  const run = async (step: () => Promise<Outcome>) => {
    setPending(true);
    setFailure(undefined);
    const result = await step();
    setPending(false);
    if (result.ok) setPassword("");
    else setFailure(result.failure);
  };
  const remember = (event: FormEvent) => {
    event.preventDefault();
    if (password && !pending) void run(() => onRemember(password));
  };
  const kind = computer.keychain;
  const none = kind === "none";
  const keychain = kind === "none" ? "" : t(`frontends.settings.security.keychain.${kind}`);
  let text = t("frontends.settings.security.computerOff", { keychain });
  let tag = <Tag>{t("frontends.settings.security.computerOffTag")}</Tag>;
  if (none) {
    text = t("frontends.settings.security.computerNone");
    tag = <Tag tone="yellow">{t("frontends.settings.security.computerNoneTag")}</Tag>;
  } else if (computer.remembered) {
    text = t("frontends.settings.security.computerOn", { keychain });
    tag = <Tag tone="green">{t("frontends.settings.security.computerOnTag")}</Tag>;
  }
  const busy = { "data-pending": pending ? "" : undefined, pendingAnnouncement: t("frontends.settings.working") };
  const computerIcon = (
    <SectionIcon tone={none ? "yellow" : computer.remembered ? "green" : "neutral"}>
      <Laptop />
    </SectionIcon>
  );
  if (none || computer.remembered)
    return (
      <Card labelledBy={id} leading={computerIcon} title={t("frontends.settings.security.computer")} description={text} aside={tag}>
        <div className="flex flex-col gap-3">
          {failure ? <InlineNotice tone="error">{failureText(failure)}</InlineNotice> : null}
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3.5">
            {none ? (
              <Button size="sm" variant="secondary" disabled>
                {t("frontends.settings.security.computerRemember")}
              </Button>
            ) : (
              <Button size="sm" variant="destructive" disabled={pending} onClick={() => void run(onForget)} {...busy}>
                {t("frontends.settings.security.computerForget")}
              </Button>
            )}
          </div>
        </div>
      </Card>
    );
  return (
    <Card labelledBy={id} leading={computerIcon} title={t("frontends.settings.security.computer")} description={text} aside={tag}>
      <form className="flex flex-col gap-3.5" onSubmit={remember} noValidate>
        <SecretField
          label={t("frontends.settings.security.computerPassword")}
          toggleLabel={t("frontends.settings.security.show")}
          value={password}
          onValueChange={setPassword}
          autoComplete="current-password"
          error={failureText(failure)}
        />
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3.5">
          <Button type="submit" size="sm" variant="secondary" disabled={!password || pending} {...busy}>
            {t("frontends.settings.security.computerRemember")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function SessionsCard({ id, sessions, sessionsError, onEndSession, onEndOtherSessions, onLockNow, now }: { id: string } & SecurityProps) {
  const { t } = useTranslation();
  const failureText = useFailureText();
  const when = useWhen(now);
  const [failure, setFailure] = useState<SettingsFailure>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState<string | null>(null);
  const [lockOpen, setLockOpen] = useState(false);
  const endOthersButton = useRef<HTMLButtonElement>(null);
  const lockButton = useRef<HTMLButtonElement>(null);
  const others = (sessions ?? []).filter((session) => !session.current).length;
  const run = async (key: string, action: () => Promise<{ ok: boolean; failure?: SettingsFailure }>, done?: string) => {
    setBusy(key);
    setFailure(undefined);
    setNotice(undefined);
    const result = await action();
    setBusy(null);
    if (!result.ok) setFailure(result.failure);
    else if (done) setNotice(done);
    return result.ok;
  };
  const sessionList = sessions ?? [];
  return (
    <Card
      labelledBy={id}
      leading={
        <SectionIcon>
          <Monitor />
        </SectionIcon>
      }
      title={t("frontends.settings.security.sessions")}
    >
      {sessionsError ? <InlineNotice tone="error">{sessionsError}</InlineNotice> : null}
      {sessionList.length > 0 ? (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-bg">
          {sessionList.map((session) => (
            <li key={session.id} className="flex items-center gap-3 px-3.5 py-2.5">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-sm font-semibold text-fg">{deviceLabel(session.agent) || session.from}</span>
                <span className="truncate text-xs text-muted">{t("frontends.settings.security.seen", { from: session.from, when: when.ago(session.lastSeenAt) })}</span>
              </div>
              {session.current ? (
                <Tag tone="green">{t("frontends.settings.security.you")}</Tag>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy !== null}
                  data-pending={busy === session.id ? "" : undefined}
                  pendingAnnouncement={t("frontends.settings.working")}
                  onClick={async () => {
                    if (await run(session.id, () => onEndSession(session.id))) requestAnimationFrame(() => (others > 1 ? endOthersButton : lockButton).current?.focus());
                  }}
                >
                  {t("frontends.settings.security.end")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {failure ? <InlineNotice tone="error">{failureText(failure)}</InlineNotice> : null}
      {notice ? (
        <InlineNotice tone="info">
          {notice}
        </InlineNotice>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3.5">
        <div className="flex flex-wrap gap-2">
          <Button
            ref={endOthersButton}
            size="sm"
            variant="secondary"
            disabled={others === 0 || busy !== null}
            data-pending={busy === "others" ? "" : undefined}
            pendingAnnouncement={t("frontends.settings.working")}
            onClick={() => void run("others", onEndOtherSessions, t("frontends.settings.security.endedOthers"))}
          >
            {t("frontends.settings.security.endOthers")}
          </Button>
          <Button ref={lockButton} size="sm" variant="destructive" disabled={busy !== null} onClick={() => setLockOpen(true)}>
            {t("frontends.settings.security.lock")}
          </Button>
        </div>
        {sessions && others === 0 ? <p className="text-xs text-muted">{t("frontends.settings.security.sessionsEmpty")}</p> : null}
      </div>
      <AlertDialog
        open={lockOpen}
        onOpenChange={setLockOpen}
        title={t("frontends.settings.security.lockTitle")}
        description={t("frontends.settings.security.lockText")}
        confirmLabel={t("frontends.settings.security.lockConfirm")}
        cancelLabel={t("frontends.settings.cancel")}
        pendingAnnouncement={t("frontends.settings.working")}
        contentProps={{ finalFocus: () => lockButton.current }}
        onConfirm={() => run("lock", onLockNow)}
      />
    </Card>
  );
}
