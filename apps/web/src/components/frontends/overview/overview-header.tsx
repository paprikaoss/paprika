import { Languages } from "lucide-react";
import { memo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { BrandMark } from "@/components/ui/brand-mark";
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@/components/ui/menu";
import { Pill, PillDot } from "@/components/ui/pill";
import { ThemeSwitch } from "@/components/ui/theme-switch";
import { cn, focusRing } from "@/lib/utils";
import type { OverviewLanguage, OverviewTeam, OverviewTheme } from "./types";

const chip = `inline-flex shrink-0 cursor-pointer rounded-full ${focusRing}`;

function Divider() {
  return <span aria-hidden="true" className="h-5 w-px shrink-0 bg-line" />;
}

function Chip({ label, onClick, children }: { label: string; onClick?: () => void; children: ReactNode }) {
  if (!onClick) return <span className="inline-flex shrink-0">{children}</span>;
  return (
    <button type="button" aria-label={label} onClick={onClick} className={chip}>
      {children}
    </button>
  );
}

export type OverviewHeaderProps = {
  showBrand?: boolean;
  team?: OverviewTeam | null;
  onOpenTeam?: () => void;
  version?: string;
  onOpenAbout?: () => void;
  mcpPath?: string;
  onOpenConnectAgent?: () => void;
  language?: string;
  languages?: readonly OverviewLanguage[];
  onLanguageChange?: (language: string) => void;
  theme?: OverviewTheme;
  onThemeChange?: (theme: OverviewTheme) => void;
  className?: string;
};

export const OverviewHeader = memo(function OverviewHeader({
  showBrand = true,
  team,
  onOpenTeam,
  version,
  onOpenAbout,
  mcpPath,
  onOpenConnectAgent,
  language,
  languages,
  onLanguageChange,
  theme,
  onThemeChange,
  className,
}: OverviewHeaderProps) {
  const { t } = useTranslation();
  const options: readonly OverviewLanguage[] = languages ?? [
    { value: "en", label: t("language.en"), short: "EN" },
    { value: "pt-BR", label: t("language.pt-BR"), short: "PT" },
  ];
  const short = language === undefined ? "" : (options.find((option) => option.value === language)?.short ?? language.slice(0, 2).toUpperCase());
  const showLanguage = language !== undefined && onLanguageChange !== undefined;
  const showTheme = theme !== undefined && onThemeChange !== undefined;
  const showVersion = version !== undefined && version.length > 0;
  const showMcp = mcpPath !== undefined && mcpPath.length > 0;
  const showStatus = showVersion || showMcp;
  const hasTrailingAfterTeam = showStatus || showLanguage || showTheme;
  const shortVersion = (version ?? "").split("+", 1)[0] ?? "";

  return (
    <header
      aria-label={t("frontends.overview.header.region")}
      className={cn("relative z-2 flex h-12 shrink-0 items-center gap-3 border-b border-line bg-panel pe-3 ps-4", className)}
    >
      {showBrand ? <BrandMark label={t("frontends.overview.header.brand")} height={24} /> : null}
      <div className="flex-1" />
      {team ? (
        <Chip label={t("frontends.overview.header.teamShow", { name: team.name })} onClick={onOpenTeam}>
          <Pill icon={<PillDot className="bg-green" />}>
            <span className="sr-only sm:not-sr-only">{t("frontends.overview.header.team", { name: team.name, count: team.online })}</span>
            <span aria-hidden="true" className="sm:hidden">
              {team.online}
            </span>
          </Pill>
        </Chip>
      ) : null}
      {team && hasTrailingAfterTeam ? <Divider /> : null}
      {showStatus ? (
        <div
          data-testid="overview-status-pill"
          className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full bg-panel px-2.5 text-xs font-semibold whitespace-nowrap text-muted ring-1 ring-inset ring-line"
        >
          <PillDot className="bg-green" />
          {showVersion ? (
            onOpenAbout ? (
              <button
                type="button"
                aria-label={t("frontends.overview.sidebar.versionLabel", { version })}
                onClick={onOpenAbout}
                className={cn("cursor-pointer rounded-sm text-muted underline-offset-2 hover:text-fg hover:underline", focusRing)}
              >
                {t("frontends.overview.sidebar.version", { version: shortVersion })}
              </button>
            ) : (
              <span>{t("frontends.overview.sidebar.version", { version: shortVersion })}</span>
            )
          ) : null}
          {showVersion && showMcp ? (
            <span aria-hidden="true" className="hidden sm:inline">
              ·
            </span>
          ) : null}
          {showMcp ? (
            onOpenConnectAgent ? (
              <button
                type="button"
                aria-label={t("frontends.overview.header.mcpLabel", { path: mcpPath })}
                onClick={onOpenConnectAgent}
                className={cn("hidden cursor-pointer rounded-sm text-muted underline-offset-2 hover:text-fg hover:underline sm:inline", focusRing)}
              >
                {t("frontends.overview.header.mcp", { path: mcpPath })}
              </button>
            ) : (
              <span className="hidden sm:inline">{t("frontends.overview.header.mcp", { path: mcpPath })}</span>
            )
          ) : null}
        </div>
      ) : null}
      {showLanguage ? (
        <Menu pendingAnnouncement={t("common.working")}>
          <MenuTrigger
            aria-label={t("frontends.overview.sidebar.languageCurrent", { code: short })}
            className={cn(chip, "h-6 items-center gap-1.5 bg-panel px-2.5 text-xs font-semibold text-muted hover:bg-surface")}
          >
            <Languages aria-hidden="true" className="size-3.5" />
            {short}
          </MenuTrigger>
          <MenuContent align="end">
            <MenuRadioGroup value={language} onValueChange={(next) => typeof next === "string" && onLanguageChange(next)}>
              {options.map((option) => (
                <MenuRadioItem key={option.value} value={option.value}>
                  {option.label}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuContent>
        </Menu>
      ) : null}
      {showTheme ? (
        <ThemeSwitch
          compact
          value={theme}
          onValueChange={onThemeChange}
          labels={{ label: t("theme.label"), system: t("theme.system"), light: t("theme.light"), dark: t("theme.dark") }}
        />
      ) : null}
    </header>
  );
});
