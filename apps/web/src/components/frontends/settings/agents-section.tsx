import { Check, Copy, Plus } from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyIllustration } from "@/components/ui/empty-illustration";
import { EmptyState } from "@/components/ui/empty-state";
import { InlineNotice } from "@/components/ui/inline-notice";
import { NoticeCard } from "@/components/ui/notice-card";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Tag } from "@/components/ui/tag";
import { TextField } from "@/components/ui/text-field";
import { copyText } from "@/lib/copy-text";
import { expiryChoices, httpConfig, scopeTones, stdioConfig, validAgentName } from "./model";
import { useFailureText, useWhen } from "./parts";
import type { AgentScope, AgentTokenEntry, SettingsFailure, SettingsProps } from "./types";

type AgentsProps = Pick<SettingsProps, "agents" | "agentsError" | "onCreateAgent" | "onRevokeAgent" | "mcpUrl"> & { now: number };

const scopes: readonly AgentScope[] = ["viewer", "commenter", "editor"];

export function AgentsSection({ agents, agentsError, onCreateAgent, onRevokeAgent, mcpUrl, now }: AgentsProps) {
  const { t } = useTranslation();
  const id = useId();
  const when = useWhen(now);
  const failureText = useFailureText();
  const createButton = useRef<HTMLButtonElement>(null);
  const [creating, setCreating] = useState(false);
  const [dialogKey, setDialogKey] = useState(0);
  const [created, setCreated] = useState<{ token: string; agent: AgentTokenEntry }>();
  const [revoking, setRevoking] = useState<AgentTokenEntry>();
  const [revokeFailure, setRevokeFailure] = useState<SettingsFailure>();
  const active = (agents ?? []).filter((agent) => agent.active).length;
  const status = (agent: AgentTokenEntry) => {
    if (agent.revokedAt) return t("frontends.settings.agents.revoked");
    if (!agent.active) return t("frontends.settings.agents.expired");
    return null;
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <h3 id={`${id}-count`} className="text-sm font-semibold text-fg">
          {t("frontends.settings.agents.active", { count: active })}
        </h3>
        <Button
          ref={createButton}
          size="sm"
          onClick={() => {
            setDialogKey((key) => key + 1);
            setCreating(true);
          }}
        >
          <Plus aria-hidden="true" />
          {t("frontends.settings.agents.create")}
        </Button>
      </div>
      {agentsError ? <InlineNotice tone="error">{agentsError}</InlineNotice> : null}
      {revokeFailure ? <InlineNotice tone="error">{failureText(revokeFailure)}</InlineNotice> : null}
      {agents && agents.length === 0 ? (
        <EmptyState illustration={<EmptyIllustration kind="first-use" />} title={t("frontends.settings.agents.empty")} />
      ) : null}
      {agents && agents.length > 0 ? (
        <div className="overflow-x-auto rounded-xl border border-line bg-panel">
          <table aria-label={t("frontends.settings.agents.table")} className="w-full min-w-[640px] border-collapse text-sm">
            <thead>
              <tr className="text-start text-[11px] font-semibold tracking-wide text-muted uppercase">
                <th scope="col" className="px-4 py-2.5 text-start">
                  {t("frontends.settings.agents.columns.name")}
                </th>
                <th scope="col" className="px-3 py-2.5 text-start">
                  {t("frontends.settings.agents.columns.scope")}
                </th>
                <th scope="col" className="px-3 py-2.5 text-start">
                  {t("frontends.settings.agents.columns.created")}
                </th>
                <th scope="col" className="px-3 py-2.5 text-start">
                  {t("frontends.settings.agents.columns.used")}
                </th>
                <th scope="col" className="px-3 py-2.5 text-start">
                  {t("frontends.settings.agents.columns.expires")}
                </th>
                <th scope="col" className="px-4 py-2.5">
                  <span className="sr-only">{t("frontends.settings.agents.revoke")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {agents.map((agent) => {
                const gone = status(agent);
                return (
                  <tr key={agent.id} className="border-t border-line" data-inactive={gone ? "" : undefined}>
                    <th scope="row" className="px-4 py-2.5 text-start font-semibold text-fg">
                      <span className="flex flex-col">
                        <span className={gone ? "text-muted" : undefined}>{agent.name}</span>
                        <code className="font-mono text-[11px] font-normal text-muted">{agent.hint}</code>
                      </span>
                    </th>
                    <td className="px-3 py-2.5">
                      {gone ? <Tag>{gone}</Tag> : <Tag tone={scopeTones[agent.scope]}>{t(`frontends.settings.agents.scopes.${agent.scope}`)}</Tag>}
                    </td>
                    <td className="px-3 py-2.5 text-muted">{when.date(agent.createdAt)}</td>
                    <td className="px-3 py-2.5 text-muted">{agent.lastUsedAt ? when.ago(agent.lastUsedAt) : t("frontends.settings.agents.neverUsed")}</td>
                    <td className="px-3 py-2.5 text-muted">{gone ? "—" : agent.expiresAt ? when.date(agent.expiresAt) : t("frontends.settings.agents.never")}</td>
                    <td className="px-4 py-2.5 text-end">
                      {gone ? null : (
                        <Button
                          size="sm"
                          variant="secondary"
                          aria-label={t("frontends.settings.agents.revokeLabel", { name: agent.name })}
                          onClick={() => {
                            setRevokeFailure(undefined);
                            setRevoking(agent);
                          }}
                        >
                          {t("frontends.settings.agents.revoke")}
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      <NoticeCard variant="band" status="warning" title={t("frontends.settings.agents.stdioTitle")}>
        {t("frontends.settings.agents.stdioText")}
      </NoticeCard>
      <NewAgentDialog
        key={dialogKey}
        open={creating}
        finalFocus={() => createButton.current}
        onClose={() => setCreating(false)}
        onCreate={async (name, scope, days) => {
          const result = await onCreateAgent(name, scope, days);
          if (result.ok) {
            setCreating(false);
            setCreated(result.value);
          }
          return result.ok ? undefined : result.failure;
        }}
      />
      {created ? <TokenDialog created={created} mcpUrl={mcpUrl} finalFocus={() => createButton.current} onClose={() => setCreated(undefined)} /> : null}
      <AlertDialog
        open={revoking !== undefined}
        onOpenChange={(open) => {
          if (!open) setRevoking(undefined);
        }}
        title={t("frontends.settings.agents.revokeTitle", { name: revoking?.name ?? "" })}
        description={t("frontends.settings.agents.revokeText")}
        confirmLabel={t("frontends.settings.agents.revokeConfirm")}
        cancelLabel={t("frontends.settings.cancel")}
        pendingAnnouncement={t("frontends.settings.working")}
        contentProps={{ finalFocus: () => createButton.current }}
        onConfirm={async () => {
          if (!revoking) return;
          const result = await onRevokeAgent(revoking.id);
          if (!result.ok) setRevokeFailure(result.failure);
        }}
      />
    </div>
  );
}

function NewAgentDialog({
  open,
  finalFocus,
  onClose,
  onCreate,
}: {
  open: boolean;
  finalFocus: () => HTMLElement | null;
  onClose: () => void;
  onCreate: (name: string, scope: AgentScope, days: number) => Promise<SettingsFailure | undefined>;
}) {
  const { t } = useTranslation();
  const failureText = useFailureText();
  const ids = useId();
  const [name, setName] = useState("");
  const [scope, setScope] = useState<AgentScope>("editor");
  const [days, setDays] = useState<number>(90);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<SettingsFailure>();
  const valid = validAgentName(name);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!valid || pending) return;
    setPending(true);
    setFailure(undefined);
    const result = await onCreate(name.trim(), scope, days);
    setPending(false);
    if (result) setFailure(result);
  };
  const dayLabel = (value: number) =>
    value === 0 ? t("frontends.settings.agents.noExpiry") : value === 365 ? t("frontends.settings.agents.year") : t("frontends.settings.agents.days", { count: value });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t("frontends.settings.agents.newTitle")}
      closeLabel={t("frontends.settings.close")}
      pendingAnnouncement={t("frontends.settings.working")}
      contentProps={{ finalFocus }}
      className="w-110"
    >
      <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
        <TextField
          label={t("frontends.settings.agents.name")}
          description={t("frontends.settings.agents.nameHint")}
          value={name}
          onValueChange={setName}
          maxLength={64}
          autoComplete="off"
          autoFocus
          error={name.trim() && !valid ? t("frontends.settings.agents.nameInvalid") : failureText(failure)}
          invalid={(name.trim() && !valid) || failure ? true : undefined}
        />
        <div className="flex flex-col gap-1.5">
          <span id={`${ids}-scope`} className="text-xs font-semibold text-fg">
            {t("frontends.settings.agents.scope")}
          </span>
          <SegmentedControl stretch aria-labelledby={`${ids}-scope`} value={scope} onValueChange={(value) => value && setScope(value as AgentScope)}>
            {scopes.map((value) => (
              <SegmentedControlItem key={value} value={value}>
                {t(`frontends.settings.agents.scopes.${value}`)}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
          <p className="text-[11px] leading-[1.4] text-muted">{t("frontends.settings.agents.scopeHint")}</p>
        </div>
        <div className="flex flex-col gap-1.5">
          <span id={`${ids}-expiry`} className="text-xs font-semibold text-fg">
            {t("frontends.settings.agents.expiry")}
          </span>
          <SegmentedControl stretch aria-labelledby={`${ids}-expiry`} value={String(days)} onValueChange={(value) => value && setDays(Number(value))}>
            {expiryChoices.map((value) => (
              <SegmentedControlItem key={value} value={String(value)}>
                {dayLabel(value)}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </div>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            className="flex-1"
            onClick={onClose}
          >
            {t("frontends.settings.cancel")}
          </Button>
          <Button type="submit" className="flex-1" disabled={!valid || pending} data-pending={pending ? "" : undefined} pendingAnnouncement={t("frontends.settings.working")}>
            {t("frontends.settings.agents.createSubmit")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function TokenDialog({ created, mcpUrl, finalFocus, onClose }: { created: { token: string; agent: AgentTokenEntry }; mcpUrl: string; finalFocus: () => HTMLElement | null; onClose: () => void }) {
  const { t } = useTranslation();
  const ids = useId();
  const [mode, setMode] = useState<"http" | "stdio">("http");
  const [copied, setCopied] = useState<"config" | "token" | null>(null);
  const config = mode === "http" ? httpConfig(mcpUrl, created.token) : stdioConfig(created.token);
  const copy = async (what: "config" | "token") => {
    if (await copyText(what === "config" ? config : created.token)) setCopied(what);
  };
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t("frontends.settings.agents.tokenTitle", { name: created.agent.name })}
      closeLabel={t("frontends.settings.close")}
      pendingAnnouncement={t("frontends.settings.working")}
      contentProps={{ finalFocus }}
      className="w-120"
    >
      <NoticeCard variant="band" status="warning" title={t("frontends.settings.agents.onceTitle")}>
        {t("frontends.settings.agents.onceText")}
      </NoticeCard>
      <div className="flex flex-col gap-1.5">
        <span id={`${ids}-mode`} className="text-xs font-semibold text-fg">
          {t("frontends.settings.agents.connect")}
        </span>
        <SegmentedControl
          stretch
          aria-labelledby={`${ids}-mode`}
          value={mode}
          onValueChange={(value) => {
            if (value === "http" || value === "stdio") {
              setMode(value);
              setCopied(null);
            }
          }}
        >
          <SegmentedControlItem value="http">{t("frontends.settings.agents.http")}</SegmentedControlItem>
          <SegmentedControlItem value="stdio">{t("frontends.settings.agents.stdio")}</SegmentedControlItem>
        </SegmentedControl>
      </div>
      <pre aria-label={t("frontends.settings.agents.config")} className="max-h-48 overflow-auto rounded-lg border border-line bg-surface p-3 font-mono text-xs leading-[1.5] text-fg">
        {config}
      </pre>
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-semibold text-fg">{t("frontends.settings.agents.tokenOnly")}</span>
        <div className="flex h-9 items-center gap-2 rounded-lg border border-line bg-bg ps-3 pe-1">
          <code className="min-w-0 flex-1 truncate font-mono text-xs text-fg">{created.token}</code>
          <Button size="sm" variant="ghost" className="px-2 text-select-ink" onClick={() => void copy("token")}>
            {copied === "token" ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied === "token" ? t("frontends.settings.copied") : t("frontends.settings.copy")}
          </Button>
        </div>
      </div>
      <div className="flex gap-2">
        <Button variant="secondary" className="flex-1" onClick={() => void copy("config")}>
          {copied === "config" ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied === "config" ? t("frontends.settings.copied") : t("frontends.settings.agents.copyConfig")}
        </Button>
        <Button className="flex-1" onClick={onClose}>
          {t("frontends.settings.agents.done")}
        </Button>
      </div>
    </Dialog>
  );
}
