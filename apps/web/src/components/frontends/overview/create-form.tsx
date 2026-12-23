import { useState, type FormEvent, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import type { ProjectEntry } from "./types";

const noProject = "__none__";

export type CreateFormProps = {
  onSubmit: (name: string, projectId?: string | null) => Promise<unknown>;
  onCancel: () => void;
  kind?: "workspace" | "library";
  projects?: readonly ProjectEntry[];
  defaultProjectId?: string | null;
};

export function CreateForm({ onSubmit, onCancel, kind = "workspace", projects, defaultProjectId = null }: CreateFormProps) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [projectId, setProjectId] = useState<string>(defaultProjectId ?? noProject);
  const [pending, setPending] = useState(false);

  const showProjects = projects !== undefined && projects.length > 0;
  const projectOptions = showProjects
    ? [{ value: noProject, label: t("frontends.overview.card.noProject") }, ...projects.map((p) => ({ value: p.id, label: p.name }))]
    : [];

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    const finalName = name.trim() || (kind === "library" ? t("frontends.overview.libraries.untitled") : t("frontends.overview.untitled"));
    const chosen = showProjects && projectId !== noProject ? projectId : null;
    if (chosen !== null) await onSubmit(finalName, chosen);
    else await onSubmit(finalName);
    setPending(false);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") onCancel();
  };

  return (
    <form className="flex flex-wrap items-center gap-2" onSubmit={submit} onKeyDown={onKeyDown}>
      <TextField
        autoFocus
        aria-label={kind === "library" ? t("frontends.overview.libraries.name") : t("frontends.overview.workspaceName")}
        placeholder={kind === "library" ? t("frontends.overview.libraries.name") : t("frontends.overview.workspaceName")}
        value={name}
        onValueChange={setName}
        maxLength={120}
        autoComplete="off"
        className={showProjects ? "h-9 w-64 max-w-[42vw]" : "h-9 w-90 max-w-[50vw]"}
      />
      {showProjects ? (
        <Select
          aria-label={kind === "library" ? t("frontends.overview.libraries.createProject") : t("frontends.overview.createProject")}
          options={projectOptions}
          value={projectId}
          onValueChange={(next) => {
            if (next) setProjectId(next);
          }}
          className="h-9 w-44"
        />
      ) : null}
      <Button type="submit" pendingAnnouncement={t("common.working")} data-pending={pending ? "" : undefined} disabled={pending}>
        {t("frontends.overview.create")}
      </Button>
      <Button type="button" variant="secondary" onClick={onCancel}>
        {t("frontends.overview.cancel")}
      </Button>
    </form>
  );
}
