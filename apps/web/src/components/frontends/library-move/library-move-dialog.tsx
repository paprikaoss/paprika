import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { InlineNotice } from "@/components/ui/inline-notice";
import { Select } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import type { LibraryMoveDialogProps } from "./types";

const globalScope = "__global__";

function Body({ pages, selected, onSelectedChange, defaultName, project, error, pending, onMove, onOpenChange }: Omit<LibraryMoveDialogProps, "open">) {
  const { t } = useTranslation();
  const [name, setName] = useState(defaultName);
  const [scope, setScope] = useState<string>(project ? project.id : globalScope);
  const chosen = pages.filter((page) => selected.includes(page.id));
  const components = chosen.reduce((sum, page) => sum + page.components, 0);
  const toggle = (id: string, on: boolean) => onSelectedChange(on ? [...selected.filter((x) => x !== id), id] : selected.filter((x) => x !== id));
  const submit = () => {
    const finalName = name.trim() || defaultName;
    const pageIds = chosen.map((page) => page.id);
    if (project) onMove(finalName, pageIds, scope === globalScope ? null : scope);
    else onMove(finalName, pageIds);
  };
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      pendingAnnouncement={t("common.working")}
      title={t("frontends.libraryMove.title")}
      closeLabel={t("frontends.libraryMove.close")}
      className="w-110 max-w-[calc(100vw-2rem)]"
      footer={
        <>
          <DialogClose render={<Button variant="secondary" pendingAnnouncement={t("common.working")} />}>{t("frontends.libraryMove.cancel")}</DialogClose>
          <Button
            pendingAnnouncement={t("common.working")}
            data-pending={pending || undefined}
            disabled={pending || components === 0}
            onClick={submit}
          >
            {t("frontends.libraryMove.move")}
          </Button>
        </>
      }
    >
      <TextField label={t("frontends.libraryMove.name")} value={name} onChange={(event) => setName(event.currentTarget.value)} autoComplete="off" />
      {project ? (
        <Select
          label={t("frontends.libraryMove.scope")}
          value={scope}
          onValueChange={(next) => {
            if (next) setScope(next);
          }}
          options={[
            { value: project.id, label: t("frontends.libraryMove.scopeProject", { project: project.name }) },
            { value: globalScope, label: t("frontends.libraryMove.scopeGlobal") },
          ]}
        />
      ) : null}
      <section aria-label={t("frontends.libraryMove.pages")} className="flex flex-col gap-1">
        <h3 className="text-xs font-bold tracking-wide text-muted uppercase">{t("frontends.libraryMove.pages")}</h3>
        <ul className="flex max-h-56 flex-col overflow-y-auto">
          {pages.map((page) => (
            <li key={page.id} className="flex flex-col gap-0.5 py-1.5">
              <Checkbox label={page.name} checked={selected.includes(page.id)} onCheckedChange={(next) => toggle(page.id, next === true)} />
              <span className="ps-7 text-xs text-muted">{t("frontends.libraryMove.components", { count: page.components })}</span>
            </li>
          ))}
        </ul>
      </section>
      {chosen.length > 0 && components === 0 ? <InlineNotice tone="warning">{t("frontends.libraryMove.noComponents")}</InlineNotice> : null}
      <p className="text-xs leading-[1.45] text-muted">{t("frontends.libraryMove.explain")}</p>
      {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
    </Dialog>
  );
}

/** "Move to a new library" (ADR 0007): the pages that become a new library, its name, and what happens here. */
export function LibraryMoveDialog({ open, ...props }: LibraryMoveDialogProps) {
  return open ? <Body {...props} /> : null;
}
