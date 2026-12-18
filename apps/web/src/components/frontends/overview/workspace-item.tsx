import { Star } from "lucide-react";
import { memo, useEffect, useRef, useState, type DragEvent, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { IconButton } from "@/components/ui/icon-button";
import { MenuGroup, MenuGroupLabel, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator } from "@/components/ui/menu";
import { WorkspaceCard } from "@/components/ui/workspace-card";
import { cn } from "@/lib/utils";
import { relativeTime } from "./model";
import { CoverPreview } from "./preview";
import { CardMenu } from "./card-menu";
import { useCardRename } from "./card-rename";
import type { ProjectEntry, WorkspaceEntry } from "./types";

const noProject = "__none__";
const imageTypes = ["image/png", "image/jpeg", "image/webp", "image/gif"];

const metaClockMs = 30_000;

/**
 * "1,204 nodes · 5 minutes ago": a leaf with its own clock. The tick reads the clock but only sets state when the sentence
 * would change, so a grid left open for hours re-renders no card until a label really turns over (the clock used to live in
 * `Overview` and rebuilt every card every 30 s). `now` fixes the clock (tests, previews).
 */
function CardMeta({ count, at, opened = false, now }: { count: number; at: number; opened?: boolean; now?: number }) {
  const { t, i18n } = useTranslation();
  // The reading belongs to the `at` it was taken for: a card whose workspace was just edited reads the clock again.
  const [stamp, setStamp] = useState(() => ({ at, clock: now ?? Date.now() }));
  const shown = now ?? (stamp.at === at ? stamp.clock : Date.now());
  const key = opened ? "frontends.overview.card.metaOpened" : "frontends.overview.card.meta";
  const label = (time: number) => t(key, { count, when: relativeTime(at, i18n.language, t("frontends.overview.card.now"), time) });
  const latest = useRef({ label, shown, at });
  latest.current = { label, shown, at };
  useEffect(() => {
    if (now !== undefined) return;
    const id = setInterval(() => {
      const next = Date.now();
      const { label: current, shown: before, at: forAt } = latest.current;
      if (current(next) !== current(before)) setStamp({ at: forAt, clock: next });
    }, metaClockMs);
    return () => clearInterval(id);
  }, [now]);
  return <>{label(shown)}</>;
}

export type WorkspaceItemProps = {
  workspace: WorkspaceEntry;
  projects: readonly ProjectEntry[];
  preview?: ReactNode;
  showOpenedAt?: boolean;
  now?: number;
  buttons: RefObject<Map<string, HTMLButtonElement>>;
  onOpen: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onRequestDelete: (id: string) => void;
  onArchive: (id: string) => void;
  onRestore: (id: string) => void;
  onToggleFavorite?: (id: string, favorited: boolean) => void;
  onPickCover: (id: string) => void;
  onDropCover: (id: string, file: File) => void;
  onRemoveCover: (id: string) => void;
  onMove: (id: string, projectId: string | null) => void;
};

export const WorkspaceItem = memo(function WorkspaceItem({
  workspace,
  projects,
  preview,
  showOpenedAt = false,
  now,
  buttons,
  onOpen,
  onRename,
  onRequestDelete,
  onArchive,
  onRestore,
  onToggleFavorite,
  onPickCover,
  onDropCover,
  onRemoveCover,
  onMove,
}: WorkspaceItemProps) {
  const { t } = useTranslation();
  const [dropping, setDropping] = useState(false);
  const { id, name } = workspace;
  const archived = workspace.archived === true;
  const favorited = workspace.favorited === true;
  const canDelete = workspace.canDelete !== false;
  const canArchive = workspace.canArchive !== false;
  const metaOpened = showOpenedAt && (workspace.lastOpenedAt ?? 0) > 0;
  const metaAt = metaOpened ? (workspace.lastOpenedAt ?? workspace.updatedAt) : workspace.updatedAt;
  const { item, openRef, renaming, startRename, finishRename } = useCardRename(id, name, buttons, onRename, canDelete ? onRequestDelete : null);

  const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");
  const projectValue = workspace.projectId ?? noProject;

  return (
    <li
      ref={item}
      data-workspace-id={id}
      onDragOver={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(event) => {
        setDropping(false);
        const file = event.dataTransfer.files[0];
        if (!file || !imageTypes.includes(file.type)) return;
        event.preventDefault();
        onDropCover(id, file);
      }}
    >
      <WorkspaceCard
        name={name}
        meta={<CardMeta count={workspace.nodes} at={metaAt} opened={metaOpened} now={now} />}
        preview={<CoverPreview cover={workspace.cover} name={name} custom={preview} />}
        active={workspace.active === true}
        activeLabel={t("frontends.overview.card.active")}
        archivedLabel={archived ? t("frontends.overview.card.archived") : undefined}
        dropping={dropping}
        droppingLabel={t("frontends.overview.card.dropCover")}
        renaming={renaming}
        renameLabel={t("frontends.overview.card.renameLabel")}
        openRef={openRef}
        onOpen={() => onOpen(id)}
        onRename={finishRename}
        onRenameCancel={() => finishRename(null)}
        favoriteVisible={favorited}
        favorite={
          renaming || !onToggleFavorite ? null : (
            <IconButton
              size="sm"
              bordered
              aria-pressed={favorited}
              aria-label={favorited ? t("frontends.overview.card.unfavorite") : t("frontends.overview.card.favorite")}
              onClick={(event) => {
                event.stopPropagation();
                onToggleFavorite(id, !favorited);
              }}
              className={cn(favorited ? "border-yellow bg-yellow-soft text-yellow-ink hover:bg-yellow-soft" : "bg-popover")}
            >
              <Star aria-hidden="true" className={cn(favorited && "fill-current")} />
            </IconButton>
          )
        }
        menu={
          renaming ? null : (
            <CardMenu
              cover={!!workspace.cover}
              favorited={favorited}
              onOpen={() => onOpen(id)}
              onRename={startRename}
              onToggleFavorite={onToggleFavorite ? () => onToggleFavorite(id, !favorited) : undefined}
              onPickCover={() => onPickCover(id)}
              onRemoveCover={() => onRemoveCover(id)}
            >
                {projects.length > 0 ? (
                  <>
                    <MenuSeparator />
                    <MenuGroup>
                      <MenuGroupLabel>
                        {t("frontends.overview.card.moveToProject")}
                      </MenuGroupLabel>
                      <MenuRadioGroup value={projectValue} onValueChange={(next) => onMove(id, next === noProject ? null : next)}>
                        <MenuRadioItem value={noProject}>{t("frontends.overview.card.noProject")}</MenuRadioItem>
                        {projects.map((project) => (
                          <MenuRadioItem key={project.id} value={project.id}>
                            {project.name}
                          </MenuRadioItem>
                        ))}
                      </MenuRadioGroup>
                    </MenuGroup>
                  </>
                ) : null}
                <MenuSeparator />
                {archived ? (
                  <MenuItem onSelect={() => onRestore(id)}>
                    {t("frontends.overview.card.restore")}
                  </MenuItem>
                ) : (
                  <MenuItem disabled={!canArchive} onSelect={() => onArchive(id)}>
                    {t("frontends.overview.card.archive")}
                  </MenuItem>
                )}
                <MenuItem destructive shortcut="Del" disabled={!canDelete} onSelect={() => onRequestDelete(id)}>
                  {t("frontends.overview.card.delete")}
                </MenuItem>
            </CardMenu>
          )
        }
      />
    </li>
  );
});
