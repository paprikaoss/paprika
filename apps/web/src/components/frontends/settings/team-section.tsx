import { ArrowRight, Bot, Check, Copy, Users } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusLine } from "@/components/ui/status-line";
import { Tag } from "@/components/ui/tag";
import { copyText } from "@/lib/copy-text";
import { cn } from "@/lib/utils";
import { scopeTones } from "./model";
import { Card } from "./parts";
import type { SettingsProps } from "./types";

const teamStartCommand = "paprika serve --team";

function TeamIcon({ active }: { active: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-8.5 shrink-0 items-center justify-center rounded-lg border border-line",
        active ? "bg-green-soft text-green-soft-ink" : "bg-surface text-muted",
      )}
    >
      <Users className="size-4" />
    </span>
  );
}

/** Settings > Team (redesigned in board "Configurações · time"): team summary, live presence, and agent scope limit. */
export function TeamSection({ team, onOpenWorkspaces }: Pick<SettingsProps, "team" | "onOpenWorkspaces">) {
  const { t } = useTranslation();
  const id = useId();
  const [copied, setCopied] = useState(false);

  if (team === undefined) return <Skeleton className="h-48 rounded-xl" />;

  const openFooter = (
    <div className="flex flex-wrap items-center gap-3 border-t border-line pt-3.5">
      <Button size="sm" variant="secondary" onClick={onOpenWorkspaces}>
        {t("frontends.settings.team.open")}
        <ArrowRight aria-hidden="true" />
      </Button>
    </div>
  );

  if (team === null)
    return (
      <Card labelledBy={id} leading={<TeamIcon active={false} />} title={t("frontends.settings.team.none")} description={t("frontends.settings.team.noneText")}>
        <div className="flex h-9 items-center gap-2 rounded-lg border border-line bg-surface ps-3 pe-1">
          <code className="min-w-0 flex-1 truncate font-mono text-xs text-fg">{teamStartCommand}</code>
          <Button size="sm" variant="ghost" className="px-2 text-select-ink" onClick={async () => setCopied(await copyText(teamStartCommand))}>
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied ? t("frontends.settings.copied") : t("frontends.settings.copy")}
          </Button>
        </div>
      </Card>
    );

  const info = team.team;
  if (!info)
    return (
      <Card labelledBy={id} leading={<TeamIcon active={false} />} title={t("frontends.settings.team.empty")} description={t("frontends.settings.team.emptyText")}>
        {openFooter}
      </Card>
    );

  const roleTag = info.role ? (
    <Tag tone="green">{info.founder ? `${t(`frontends.settings.team.roles.${info.role}`)} · ${t("frontends.settings.team.founder")}` : t(`frontends.settings.team.roles.${info.role}`)}</Tag>
  ) : null;

  return (
    <Card labelledBy={id} leading={<TeamIcon active />} title={info.name} aside={roleTag}>
      <div className="rounded-lg border border-line bg-bg px-3.5 py-2.5">
        <StatusLine on={info.online > 0} text={t("frontends.settings.team.people", { count: info.members, online: info.online })} className="font-medium" />
      </div>
      <div className="flex flex-col gap-1.5 rounded-lg border border-line bg-bg px-3.5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wide text-muted uppercase">
            <Bot aria-hidden="true" className="size-3.5 shrink-0" />
            {t("frontends.settings.team.agentsCap")}
          </span>
          {info.agentCap ? <Tag tone={scopeTones[info.agentCap]}>{t(`frontends.settings.team.roles.${info.agentCap}`)}</Tag> : null}
        </div>
        {!info.agentCap ? <span className="text-sm font-semibold text-fg">{t("frontends.settings.team.capSame")}</span> : null}
        <span className="text-xs leading-[1.45] text-muted">{t("frontends.settings.team.capNote")}</span>
      </div>
      {openFooter}
    </Card>
  );
}
