import { Copy, Minus, Square, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { BrandMark } from "@/components/ui/brand-mark";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { cn } from "@/lib/utils";

export type DesktopWindowControlsMode = "custom" | "native-left";

export type DesktopTitlebarProps = {
  /** `"custom"` renders Paprika's yellow/green/red window controls on the trailing edge (Linux/Windows); `"native-left"` reserves leading space for macOS native traffic lights. */
  controls: DesktopWindowControlsMode;
  maximized: boolean;
  fullscreen?: boolean;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
  onConnectAgent: () => void;
  onOpenDataFolder: () => void;
  onOpenSettings: () => void;
  onQuit: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onCut: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onSelectAll: () => void;
  onReload: () => void;
  onToggleFullscreen: () => void;
  onCheckUpdates: () => void;
  onAbout: () => void;
};

type MenuKey = "file" | "edit" | "view" | "help";

const menuTriggerClass =
  "inline-flex h-6.5 cursor-pointer items-center rounded-md px-2 text-xs font-medium text-muted transition-colors hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-select data-[state=open]:bg-hover data-[state=open]:text-fg";

const controlHitClass =
  "inline-flex size-5 cursor-pointer items-center justify-center rounded-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-select";

const controlSwatchClass =
  "inline-flex size-3.5 items-center justify-center rounded-sm transition-[filter] duration-120 group-hover/btn:brightness-105";

const controlIconClass =
  "size-2.5 opacity-0 transition-opacity duration-120 group-hover/controls:opacity-100 group-focus-within/controls:opacity-100";

export function DesktopTitlebar({
  controls,
  maximized,
  fullscreen = false,
  onMinimize,
  onToggleMaximize,
  onClose,
  onConnectAgent,
  onOpenDataFolder,
  onOpenSettings,
  onQuit,
  onUndo,
  onRedo,
  onCut,
  onCopy,
  onPaste,
  onSelectAll,
  onReload,
  onToggleFullscreen,
  onCheckUpdates,
  onAbout,
}: DesktopTitlebarProps) {
  const { t } = useTranslation();
  const [openMenu, setOpenMenu] = useState<MenuKey | null>(null);
  const reserveNativeLeading = controls === "native-left" && !fullscreen;

  const menuProps = (key: MenuKey) => ({
    open: openMenu === key,
    onOpenChange: (open: boolean) => setOpenMenu((current) => (open ? key : current === key ? null : current)),
    pendingAnnouncement: t("common.working"),
  });

  const switchOnHover = (key: MenuKey) => () => {
    if (openMenu !== null && openMenu !== key) setOpenMenu(key);
  };

  return (
    <header
      aria-label={t("frontends.desktopChrome.barLabel")}
      data-testid="desktop-titlebar"
      data-tauri-drag-region="deep"
      className={cn(
        "relative z-2 flex h-9 shrink-0 select-none items-center justify-between gap-2 border-b border-line bg-panel pe-3 text-fg print:hidden",
        reserveNativeLeading ? "ps-19.5" : "ps-3",
      )}
    >
      <div className="flex shrink-0 items-center gap-2">
        <BrandMark variant="symbol" height={18} className="pointer-events-none" />
        <nav aria-label={t("frontends.desktopChrome.menuBarLabel")} className="flex items-center gap-0.5">
          <Menu {...menuProps("file")}>
            <MenuTrigger
              render={
                <button type="button" className={menuTriggerClass} onPointerEnter={switchOnHover("file")}>
                  {t("frontends.desktopChrome.menus.file")}
                </button>
              }
            />
            <MenuContent align="start" sideOffset={6} className="w-60">
              <MenuItem shortcut="mod+shift+m" onSelect={onConnectAgent}>
                {t("frontends.desktopChrome.items.connectAgent")}
              </MenuItem>
              <MenuItem onSelect={onOpenDataFolder}>{t("frontends.desktopChrome.items.openDataFolder")}</MenuItem>
              <MenuItem shortcut="mod+," onSelect={onOpenSettings}>
                {t("frontends.desktopChrome.items.settings")}
              </MenuItem>
              <MenuSeparator />
              <MenuItem destructive shortcut="mod+q" onSelect={onQuit}>
                {t("frontends.desktopChrome.items.quit")}
              </MenuItem>
            </MenuContent>
          </Menu>

          <Menu {...menuProps("edit")}>
            <MenuTrigger
              render={
                <button type="button" className={menuTriggerClass} onPointerEnter={switchOnHover("edit")}>
                  {t("frontends.desktopChrome.menus.edit")}
                </button>
              }
            />
            <MenuContent align="start" sideOffset={6} className="w-56">
              <MenuItem shortcut="mod+z" onSelect={onUndo}>
                {t("frontends.desktopChrome.items.undo")}
              </MenuItem>
              <MenuItem shortcut="mod+shift+z" onSelect={onRedo}>
                {t("frontends.desktopChrome.items.redo")}
              </MenuItem>
              <MenuSeparator />
              <MenuItem shortcut="mod+x" onSelect={onCut}>
                {t("frontends.desktopChrome.items.cut")}
              </MenuItem>
              <MenuItem shortcut="mod+c" onSelect={onCopy}>
                {t("frontends.desktopChrome.items.copy")}
              </MenuItem>
              <MenuItem shortcut="mod+v" onSelect={onPaste}>
                {t("frontends.desktopChrome.items.paste")}
              </MenuItem>
              <MenuItem shortcut="mod+a" onSelect={onSelectAll}>
                {t("frontends.desktopChrome.items.selectAll")}
              </MenuItem>
            </MenuContent>
          </Menu>

          <Menu {...menuProps("view")}>
            <MenuTrigger
              render={
                <button type="button" className={menuTriggerClass} onPointerEnter={switchOnHover("view")}>
                  {t("frontends.desktopChrome.menus.view")}
                </button>
              }
            />
            <MenuContent align="start" sideOffset={6} className="w-56">
              <MenuItem shortcut="mod+r" onSelect={onReload}>
                {t("frontends.desktopChrome.items.reload")}
              </MenuItem>
              <MenuItem shortcut="f11" onSelect={onToggleFullscreen}>
                {t("frontends.desktopChrome.items.fullscreen")}
              </MenuItem>
            </MenuContent>
          </Menu>

          <Menu {...menuProps("help")}>
            <MenuTrigger
              render={
                <button type="button" className={menuTriggerClass} onPointerEnter={switchOnHover("help")}>
                  {t("frontends.desktopChrome.menus.help")}
                </button>
              }
            />
            <MenuContent align="start" sideOffset={6} className="w-56">
              <MenuItem onSelect={onCheckUpdates}>{t("frontends.desktopChrome.items.checkUpdates")}</MenuItem>
              <MenuItem onSelect={onAbout}>{t("frontends.desktopChrome.items.about")}</MenuItem>
            </MenuContent>
          </Menu>
        </nav>
      </div>

      <div className="min-w-6 flex-1 self-stretch" data-tauri-drag-region="deep" />

      {controls === "custom" ? (
        <div className="group/controls flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label={t("frontends.desktopChrome.controls.minimize")}
            onClick={onMinimize}
            className={cn(controlHitClass, "group/btn")}
          >
            <span className={cn(controlSwatchClass, "bg-yellow text-on-select")}>
              <Minus aria-hidden="true" strokeWidth={2.5} className={controlIconClass} />
            </span>
          </button>
          <button
            type="button"
            aria-label={maximized ? t("frontends.desktopChrome.controls.restore") : t("frontends.desktopChrome.controls.maximize")}
            onClick={onToggleMaximize}
            className={cn(controlHitClass, "group/btn")}
          >
            <span className={cn(controlSwatchClass, "bg-green text-on-green")}>
              {maximized ? (
                <Copy aria-hidden="true" strokeWidth={2.25} className={controlIconClass} />
              ) : (
                <Square aria-hidden="true" strokeWidth={2.25} className={controlIconClass} />
              )}
            </span>
          </button>
          <button
            type="button"
            aria-label={t("frontends.desktopChrome.controls.close")}
            onClick={onClose}
            className={cn(controlHitClass, "group/btn")}
          >
            <span className={cn(controlSwatchClass, "bg-red text-on-action")}>
              <X aria-hidden="true" strokeWidth={2.5} className={controlIconClass} />
            </span>
          </button>
        </div>
      ) : null}
    </header>
  );
}
