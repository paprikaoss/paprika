import { ArrowLeft, Bot, DatabaseBackup, Globe, Shield, Type, User, Users } from "lucide-react";
import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { NavItem } from "@/components/ui/nav-item";
import { useNow } from "@/lib/use-now";
import { cn, focusRing } from "@/lib/utils";
import { ProfileSection, SecuritySection } from "./account-sections";
import { AgentsSection } from "./agents-section";
import { BackupsSection } from "./backups-section";
import { CommunitySection } from "./community-section";
import { FontsSection } from "./fonts-section";
import { TeamSection } from "./team-section";
import { settingsSections, type SettingsProps, type SettingsSection } from "./types";

const icons: Record<SettingsSection, ReactNode> = {
  profile: <User />,
  security: <Shield />,
  agents: <Bot />,
  fonts: <Type />,
  backups: <DatabaseBackup />,
  team: <Users />,
  community: <Globe />,
};

/** The settings page (PAP-A-184, board in `docs/en-US/design/draw-settings.mjs`): only shown with login on, to the signed-in owner. */
export function Settings(props: SettingsProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const now = useNow(props.now, Date.now, 30 * 1000);
  const { section } = props;
  const backupFailed = props.backup?.last?.ok === false;
  return (
    <div className="flex h-full min-h-0 bg-bg text-fg">
      <aside className="flex w-56 shrink-0 flex-col gap-3 border-e border-line bg-panel px-2.5 py-4">
        <button
          type="button"
          onClick={props.onBack}
          className={cn("inline-flex w-fit cursor-pointer items-center gap-1 rounded-sm px-1.5 text-xs font-semibold text-select-ink hover:underline", focusRing)}
        >
          <ArrowLeft aria-hidden="true" className="size-3.5" />
          {t("frontends.settings.back")}
        </button>
        <h1 id={headingId} className="px-1.5 text-xl font-bold tracking-tight">
          {t("frontends.settings.title")}
        </h1>
        <nav aria-label={t("frontends.settings.nav")} className="flex flex-col gap-0.5">
          {(props.visibleSections ?? settingsSections).map((value) => (
            <NavItem
              key={value}
              icon={icons[value]}
              label={t(`frontends.settings.sections.${value}`)}
              active={section === value}
              trailing={value === "backups" && backupFailed ? <BackupAlert label={t("frontends.settings.backups.failed")} /> : undefined}
              onClick={() => props.onSectionChange(value)}
            />
          ))}
        </nav>
      </aside>
      <main aria-labelledby={`${headingId}-section`} className="flex min-w-0 flex-1 flex-col gap-5 overflow-auto px-10 py-7">
        <div className="flex max-w-4xl flex-col gap-1.5">
          <h2 id={`${headingId}-section`} className="text-2xl font-bold tracking-tight">
            {t(`frontends.settings.sections.${section}`)}
          </h2>
          <p className="text-sm leading-[1.45] text-muted">{t(`frontends.settings.intro.${section}`)}</p>
        </div>
        <div className="flex max-w-4xl flex-col gap-4">
          {section === "profile" ? <ProfileSection profileName={props.profileName} onRenameProfile={props.onRenameProfile} deviceFingerprint={props.deviceFingerprint} /> : null}
          {section === "security" ? <SecuritySection {...props} now={now} /> : null}
          {section === "agents" ? <AgentsSection agents={props.agents} agentsError={props.agentsError} onCreateAgent={props.onCreateAgent} onRevokeAgent={props.onRevokeAgent} mcpUrl={props.mcpUrl} now={now} /> : null}
          {section === "fonts" ? (
            <FontsSection
              webFonts={props.webFonts}
              onWebFontsChange={props.onWebFontsChange}
              fonts={props.fonts}
              fontsError={props.fontsError}
              onImportFont={props.onImportFont}
              onDeleteFont={props.onDeleteFont}
              getFontExportUrl={props.getFontExportUrl}
              onLoadFontGlyphs={props.onLoadFontGlyphs}
              onLoadGlyphDetail={props.onLoadGlyphDetail}
            />
          ) : null}
          {section === "backups" ? (
            <BackupsSection
              backup={props.backup}
              backupError={props.backupError}
              onBackupNow={props.onBackupNow}
              backupDocsUrl={props.backupDocsUrl}
              onOpenBackupsFolder={props.onOpenBackupsFolder}
              now={now}
            />
          ) : null}
          {section === "team" ? (props.renderTeam ? props.renderTeam() : <TeamSection team={props.team} onOpenWorkspaces={props.onOpenWorkspaces} />) : null}
          {section === "community" ? (
            <CommunitySection
              community={props.community}
              onTurnOn={props.onCommunityTurnOn}
              onTurnOff={props.onCommunityTurnOff}
              onSaveFederationConfig={props.onSaveFederationConfig}
              onSaveExploreConfig={props.onSaveExploreConfig}
              onBlocklistAdd={props.onBlocklistAdd}
              onBlocklistRemove={props.onBlocklistRemove}
              onExploreUnblock={props.onExploreUnblock}
            />
          ) : null}
        </div>
      </main>
    </div>
  );
}

function BackupAlert({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center">
      <span aria-hidden="true" className="size-2 rounded-full bg-yellow-soft-ink" />
      <span className="sr-only">{label}</span>
    </span>
  );
}
