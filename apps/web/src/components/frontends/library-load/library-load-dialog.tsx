import { Star } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { EmptyIllustration } from "@/components/ui/empty-illustration";
import { EmptyState } from "@/components/ui/empty-state";
import { InlineNotice } from "@/components/ui/inline-notice";
import { SearchField } from "@/components/ui/search-field";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { filterLoadable } from "./model";
import type { ConflictPolicy, LibraryLoadDialogProps, LoadableLibrary } from "./types";

function Row({ library, checked, onCheckedChange }: { library: LoadableLibrary; checked: boolean; onCheckedChange: (checked: boolean) => void }) {
  const { t } = useTranslation();
  const published = library.version > 0;
  const label = published ? t("frontends.libraryLoad.item", { name: library.name, version: library.version }) : library.name;
  const baseDetail = !published
    ? t("frontends.libraryLoad.unpublished")
    : library.loaded
      ? t("frontends.libraryLoad.loaded")
      : t("frontends.libraryLoad.components", { count: library.components });
  const detail = library.projectName
    ? `${t("frontends.libraryLoad.projectScope", { project: library.projectName })} · ${baseDetail}`
    : baseDetail;
  return (
    <li className="flex flex-col gap-0.5 py-1.5">
      <div className="flex items-center justify-between gap-2">
        <Checkbox label={label} checked={checked || library.loaded} disabled={!published || library.loaded} onCheckedChange={(next) => onCheckedChange(next === true)} />
        {library.favorited === true ? (
          <span
            role="img"
            aria-label={t("frontends.libraryLoad.favorite")}
            data-library-favorite=""
            className="inline-flex shrink-0 items-center text-yellow-ink"
          >
            <Star aria-hidden="true" className="size-3.5 fill-current" />
          </span>
        ) : null}
      </div>
      <span className="ps-7 text-xs text-muted">{detail}</span>
    </li>
  );
}

function Body({ libraries, loading, loadError, selected, onSelectedChange, conflicts, conflictsLoading, error, pending, onLoad, onOpenChange }: Omit<LibraryLoadDialogProps, "open">) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [policy, setPolicy] = useState<ConflictPolicy>("prefix");
  const shown = filterLoadable(libraries, query);
  const chosen = selected.filter((id) => libraries.some((library) => library.id === id && !library.loaded && library.version > 0));
  const toggle = (id: string, on: boolean) => onSelectedChange(on ? [...selected.filter((x) => x !== id), id] : selected.filter((x) => x !== id));
  const tokens = [...new Set(conflicts.map((c) => c.token))];
  const blocked = chosen.length === 0 || !!conflictsLoading || !!loadError;
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      pendingAnnouncement={t("common.working")}
      title={t("frontends.libraryLoad.title")}
      closeLabel={t("frontends.libraryLoad.close")}
      className="w-110 max-w-[calc(100vw-2rem)]"
      footer={
        <>
          <DialogClose render={<Button variant="secondary" pendingAnnouncement={t("common.working")} />}>{t("frontends.libraryLoad.cancel")}</DialogClose>
          <Button pendingAnnouncement={t("common.working")} data-pending={pending || undefined} disabled={blocked || pending} onClick={() => onLoad(chosen, tokens.length > 0 ? policy : undefined)}>
            {t("frontends.libraryLoad.load")}
          </Button>
        </>
      }
    >
      <SearchField aria-label={t("frontends.libraryLoad.search")} placeholder={t("frontends.libraryLoad.search")} value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
      {loadError ? (
        <InlineNotice tone="error">{loadError}</InlineNotice>
      ) : loading ? (
        <div className="flex flex-col gap-3 py-1.5" aria-busy="true">
          <Skeleton className="h-5 w-3/4" />
          <Skeleton className="h-5 w-1/2" />
        </div>
      ) : libraries.length === 0 ? (
        <EmptyState size="sm" illustration={<EmptyIllustration kind="first-use" scale={0.6} />} title={t("frontends.libraryLoad.none")} />
      ) : shown.length === 0 ? (
        <EmptyState size="sm" illustration={<EmptyIllustration kind="no-results" scale={0.6} />} title={t("frontends.libraryLoad.noMatch")} />
      ) : (
        <ul aria-label={t("frontends.libraryLoad.list")} className="flex max-h-64 flex-col overflow-y-auto">
          {shown.map((library) => (
            <Row key={library.id} library={library} checked={selected.includes(library.id)} onCheckedChange={(on) => toggle(library.id, on)} />
          ))}
        </ul>
      )}
      {tokens.length > 0 ? (
        <>
          <InlineNotice tone="warning">{t("frontends.libraryLoad.conflicts", { count: tokens.length, tokens: tokens.join(", ") })}</InlineNotice>
          <Select
            label={t("frontends.libraryLoad.policy")}
            value={policy}
            onValueChange={(next) => (next === "prefix" || next === "keep-local") && setPolicy(next)}
            options={[
              { value: "prefix", label: t("frontends.libraryLoad.prefix") },
              { value: "keep-local", label: t("frontends.libraryLoad.keepLocal") },
            ]}
          />
        </>
      ) : null}
      {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
    </Dialog>
  );
}

/** "Carregar biblioteca…" (ADR 0007, board 3): pick published libraries and, when their tokens clash with this workspace's, how to resolve them. */
export function LibraryLoadDialog({ open, ...props }: LibraryLoadDialogProps) {
  return open ? <Body {...props} /> : null;
}
