import { buildIssueUrl } from "@/lib/issue-url";
import type { SuggestionEnvironment, SuggestionInstall, SuggestionKind } from "./types";

export const summaryLimit = 120;

/** Issue forms in `.github/ISSUE_TEMPLATE/`; the prefix matches each form's `title`. */
export const suggestionTemplates: Record<SuggestionKind, { file: string; prefix: string }> = {
  idea: { file: "idea.yml", prefix: "[Idea]: " },
  bug: { file: "bug_report.yml", prefix: "[Bug]: " },
};

const installNames: Record<SuggestionInstall, string> = { desktop: "Desktop app", compose: "Docker Compose", image: "Docker image", source: "Source" };

/** The text of the form's `environment` field, in English like the forms: "Paprika 0.3.0 · Docker Compose" and "Chrome 131 · Linux · pt-BR". */
export function environmentText(env: SuggestionEnvironment): string {
  const first = [env.version ? `Paprika ${env.version}` : "", env.install ? installNames[env.install] : ""].filter(Boolean).join(" · ");
  const second = [env.browser, env.system, env.language].filter(Boolean).join(" · ");
  return [first, second].filter(Boolean).join("\n");
}

/** URL of the prefilled issue form; the summary (cut at `summaryLimit`) becomes the title and the environment goes only when `env` is given. */
export function suggestionUrl(repository: string, kind: SuggestionKind, summary: string, env: SuggestionEnvironment | null): string {
  const template = suggestionTemplates[kind];
  const text = env ? environmentText(env) : "";
  return buildIssueUrl({
    repository,
    template: template.file,
    title: `${template.prefix}${summary.trim().slice(0, summaryLimit)}`,
    ...(text ? { fields: { environment: text } } : {}),
  });
}
