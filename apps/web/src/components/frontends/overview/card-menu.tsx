import { Ellipsis } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { IconButton } from "@/components/ui/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";

export type CardMenuProps = {
  cover: boolean;
  favorited?: boolean;
  onOpen: () => void;
  onRename: () => void;
  onToggleFavorite?: () => void;
  onPickCover?: () => void;
  onRemoveCover?: () => void;
  /** The items after the common ones (project, archive, delete). */
  children: ReactNode;
};

/** The "More actions" menu of a card: Open, Rename, Favorite (when supported) and the cover items every card has, then the card's own. */
export function CardMenu({ cover, favorited = false, onOpen, onRename, onToggleFavorite, onPickCover, onRemoveCover, children }: CardMenuProps) {
  const { t } = useTranslation();
  return (
    <Menu pendingAnnouncement={t("common.working")}>
      <MenuTrigger render={<IconButton size="sm" bordered aria-label={t("frontends.overview.card.more")} className="bg-popover" />}>
        <Ellipsis aria-hidden="true" />
      </MenuTrigger>
      <MenuContent align="end" className="w-63.75">
        <MenuItem shortcut="Enter" onSelect={onOpen}>
          {t("frontends.overview.card.open")}
        </MenuItem>
        <MenuItem shortcut="F2" onSelect={onRename}>
          {t("frontends.overview.card.rename")}
        </MenuItem>
        {onToggleFavorite ? (
          <MenuItem onSelect={onToggleFavorite}>
            {favorited ? t("frontends.overview.card.unfavorite") : t("frontends.overview.card.favorite")}
          </MenuItem>
        ) : null}
        {onPickCover ? <MenuItem onSelect={onPickCover}>{cover ? t("frontends.overview.card.changeCover") : t("frontends.overview.card.addCover")}</MenuItem> : null}
        {cover && onRemoveCover ? <MenuItem onSelect={onRemoveCover}>{t("frontends.overview.card.removeCover")}</MenuItem> : null}
        {children}
      </MenuContent>
    </Menu>
  );
}
