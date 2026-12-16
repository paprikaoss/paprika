export type SuggestionKind = "idea" | "bug";

export type SuggestionInstall = "desktop" | "compose" | "image" | "source";

/** What may go with the issue. Every piece is optional; none of them names a workspace, a path, a key or a person. */
export type SuggestionEnvironment = {
  version?: string;
  install?: SuggestionInstall;
  browser?: string;
  system?: string;
  language?: string;
};

export type SuggestionDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** `owner/name` of the GitHub repository that holds the issue forms. */
  repository: string;
  environment: SuggestionEnvironment;
};
