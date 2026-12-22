import type { DesignRule } from "@paprika/core";
import { Check, ChevronDown, Copy, Download, ExternalLink, Plus } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { EmptyIllustration } from "@/components/ui/empty-illustration";
import { EmptyState } from "@/components/ui/empty-state";
import { InlineNotice } from "@/components/ui/inline-notice";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tag } from "@/components/ui/tag";
import { useAsyncAction } from "@/lib/use-async-action";
import { cn } from "@/lib/utils";
import { DesignSystemIcon } from "@/components/ui/design-system-icon";
import { CopyTokensDialog } from "./copy-tokens-dialog";
import { AddFontDialog } from "./font-dialog";
import { RuleEditor } from "./rule-editor";
import type { DesignSystemPageProps, DsComponentGroup, DsFont, DsRule, DsRuleOptions, DsSection, DsTokenGroup } from "./types";

const PREVIEW_W = 184;
const PREVIEW_H = 80;

function Card({ title, aside, children, className }: { title: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("flex min-w-0 flex-col gap-2 rounded-lg border border-line bg-bg p-3", className)}>
      <header className="flex items-baseline gap-2">
        <h4 className="flex-1 truncate text-sm font-bold text-fg">{title}</h4>
        {aside ? <span className="shrink-0 text-xs text-muted">{aside}</span> : null}
      </header>
      {children}
    </section>
  );
}

function TokenGroupCard({ group, modes }: { group: DsTokenGroup; modes: readonly string[] }) {
  const { t } = useTranslation();
  const aside = t("frontends.designSystem.tokens.count", { count: group.tokens.length });
  if (group.kind === "color") {
    return (
      <Card title={group.title} aside={aside}>
        <table className="text-xs">
          <thead>
            <tr className="text-muted">
              <th className="pe-3 text-start font-normal">{t("frontends.designSystem.tokens.token")}</th>
              <th className="px-1 font-normal">{t("frontends.designSystem.tokens.default")}</th>
              {modes.map((m) => (
                <th key={m} className="px-1 font-normal">
                  {m}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {group.tokens.map((token) => (
              <tr key={token.name} data-token={token.name}>
                <td className="max-w-40 truncate py-0.5 pe-3 font-mono text-fg" title={token.expression ? `${token.name}: ${token.expression}` : token.name}>
                  {token.name}
                </td>
                {[token.value, ...(token.modes ?? [])].map((value, i) => (
                  <td key={i} className="px-1 py-0.5 text-center">
                    <span title={token.expression ? `${value} (${token.expression})` : value} aria-label={value} className="inline-block size-5 rounded-sm border border-line align-middle" style={{ background: value }} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    );
  }
  if (group.kind === "scale") {
    const max = Math.max(1, ...group.tokens.map((token) => Math.abs(token.length ?? 0)));
    return (
      <Card title={group.title} aside={aside}>
        <ul className="flex flex-col gap-1 text-xs">
          {group.tokens.map((token) => (
            <li key={token.name} data-token={token.name} className="flex items-center gap-2" title={token.expression}>
              <span className="w-28 truncate font-mono text-fg">{token.name}</span>
              <span className="h-1.5 rounded-xs bg-select" style={{ width: `${Math.max(2, (Math.abs(token.length ?? 0) / max) * 96)}px` }} />
              <span className="truncate text-muted">{token.expression ? `${token.value} · ${token.expression}` : token.value}</span>
            </li>
          ))}
        </ul>
      </Card>
    );
  }
  return (
    <Card title={group.title} aside={aside}>
      <ul className="flex flex-col gap-1.5 text-xs">
        {group.tokens.map((token) => (
          <li key={token.name} data-token={token.name} className="flex min-w-0 flex-col">
            {token.type === "fontFamily" ? (
              <span className="truncate text-base text-fg" style={{ fontFamily: token.value }}>
                {t("frontends.designSystem.tokens.sample")}
              </span>
            ) : null}
            <span className="truncate font-mono text-muted">
              {token.name} · {token.value}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function ComponentGroupCard({ group, onOpen }: { group: DsComponentGroup; onOpen?: (id: string) => void }) {
  const { t } = useTranslation();
  return (
    <Card title={group.title} aside={t("frontends.designSystem.components.count", { count: group.components.length })} className={group.components.length > 2 ? "col-span-full" : group.components.length === 2 ? "@min-[520px]:col-span-2" : undefined}>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(216px,1fr))] gap-2">
        {group.components.map((c) => {
          const scale = c.preview ? Math.min(1, PREVIEW_W / c.preview.width, PREVIEW_H / c.preview.height) : 1;
          return (
            <li key={c.id} data-component={c.id} className="flex flex-col gap-1 rounded-md bg-surface p-2">
              <div className="relative flex h-24 items-center justify-center overflow-hidden rounded-sm bg-bg">
                {c.preview ? (
                  <iframe
                    title={t("frontends.designSystem.components.preview", { name: c.name })}
                    sandbox=""
                    srcDoc={c.preview.html}
                    tabIndex={-1}
                    className="pointer-events-none shrink-0 origin-center border-0"
                    style={{ width: c.preview.width, height: c.preview.height, transform: `scale(${scale})`, colorScheme: "light" }}
                  />
                ) : (
                  <span className="text-xs text-muted">{t("frontends.designSystem.components.noPreview")}</span>
                )}
              </div>
              <div className="flex items-baseline gap-2">
                <span className="flex-1 truncate text-sm font-semibold text-fg">{c.name}</span>
                {c.size ? <span className="shrink-0 text-xs text-muted">{c.size}</span> : null}
              </div>
              {c.props.length || c.slots.length ? (
                <p className="truncate font-mono text-xs text-muted" title={[...c.props, ...c.slots.map((s) => `slot ${s}`)].join(", ")}>
                  {[...c.props, ...c.slots.map((s) => `slot ${s}`)].join(", ")}
                </p>
              ) : null}
              {onOpen ? (
                <Button variant="secondary" size="sm" className="self-start" onClick={() => onOpen(c.id)}>
                  {t("frontends.designSystem.components.open")}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function RuleBadge({ rule, count }: { rule: DsRule; count?: number }) {
  const { t } = useTranslation();
  return (
    <>
      <Tag tone="neutral" className="shrink-0">
        {rule.check ? t("frontends.designSystem.rules.checked", { kind: rule.check.kind }) : t("frontends.designSystem.rules.guidance")}
      </Tag>
      {rule.check && count !== undefined ? (
        <span className={cn("shrink-0 text-xs font-semibold", count > 0 ? "text-yellow-ink" : "text-green-ink")}>{t("frontends.designSystem.rules.findings", { count })}</span>
      ) : null}
    </>
  );
}

type RulesProps = {
  title: string;
  rules: readonly DsRule[];
  library?: string;
  editable: boolean;
  options: DsRuleOptions;
  lintCounts?: Readonly<Record<string, number>>;
  newRuleId: string;
  onSave: (rule: DesignRule, previousId: string | null) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
};

function Rules({ title, rules, library, editable, options, lintCounts, newRuleId, onSave, onDelete }: RulesProps) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<string | null>(null);
  const remove = useAsyncAction();
  const done = async (rule: DesignRule, previousId: string | null) => {
    await onSave(rule, previousId);
    setEditing(null);
  };
  return (
    <Card title={title} className="col-span-full">
      {rules.length === 0 && editing !== "new" ? <p className="text-sm text-muted">{t("frontends.designSystem.rules.empty")}</p> : null}
      {rules.length > 0 || editing === "new" ? (
        <ul className="divide-y divide-line" aria-label={title}>
          {rules.map((rule) =>
            editing === rule.id ? (
              <li key={rule.id} className="py-2.5 first:pt-0 last:pb-0">
                <RuleEditor rule={{ id: rule.id, text: rule.text, ...(rule.check ? { check: rule.check } : {}) }} id={rule.id} options={options} lintCount={lintCounts?.[rule.id]} onSave={done} onCancel={() => setEditing(null)} />
              </li>
            ) : (
              <li key={rule.id} data-rule={rule.id} className="flex flex-col gap-1.5 py-2.5 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                  <span className="min-w-0 break-all font-mono text-xs text-muted">{rule.id}</span>
                  <RuleBadge rule={rule} count={lintCounts?.[rule.id]} />
                  {library ? <Tag className="shrink-0">{library}</Tag> : null}
                  {editable && rule.editable ? (
                    <div className="ms-auto flex shrink-0 items-center gap-1.5">
                      <Button variant="secondary" size="sm" onClick={() => setEditing(rule.id)} aria-label={t("frontends.designSystem.rules.editLabel", { id: rule.id })}>
                        {t("frontends.designSystem.rules.edit")}
                      </Button>
                      <Button variant="ghost" size="sm" disabled={remove.pending} onClick={() => void remove.run(() => onDelete(rule.id))} aria-label={t("frontends.designSystem.rules.deleteLabel", { id: rule.id })}>
                        {t("frontends.designSystem.rules.delete")}
                      </Button>
                    </div>
                  ) : null}
                </div>
                <p className="min-w-0 break-words text-sm text-fg">{rule.text}</p>
              </li>
            ),
          )}
          {editing === "new" ? (
            <li className="py-2.5 first:pt-0 last:pb-0">
              <RuleEditor rule={null} id={newRuleId} options={options} onSave={done} onCancel={() => setEditing(null)} />
            </li>
          ) : null}
        </ul>
      ) : null}
      {remove.error !== null ? <InlineNotice tone="error">{remove.errorText(t("frontends.designSystem.rules.deleteFailed"))}</InlineNotice> : null}
      {editable && editing === null ? (
        <Button variant="secondary" size="sm" className="self-start" onClick={() => setEditing("new")}>
          <Plus aria-hidden="true" className="size-3.5" />
          {t("frontends.designSystem.rules.add")}
        </Button>
      ) : null}
    </Card>
  );
}

function Part({ title, open, onOpenChange, aside, children, testId }: { title: string; open: boolean; onOpenChange: (open: boolean) => void; aside?: ReactNode; children: ReactNode; testId: string }) {
  return (
    <section data-testid={testId} className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <button type="button" aria-expanded={open} onClick={() => onOpenChange(!open)} className="flex flex-1 items-center gap-1.5 text-start text-xs font-bold tracking-[0.8px] text-muted uppercase">
          <ChevronDown aria-hidden="true" className={cn("size-3.5 transition-transform motion-reduce:transition-none", !open && "-rotate-90")} />
          {title}
        </button>
        {aside}
      </div>
      {open ? children : null}
    </section>
  );
}

function FontsCard({
  title,
  fonts,
  library,
  editable,
  onOpenAdd,
  onDelete,
}: {
  title: string;
  fonts: readonly DsFont[];
  library?: string;
  editable: boolean;
  onOpenAdd?: () => void;
  onDelete?: (id: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const remove = useAsyncAction();
  const providerLabel = (f: DsFont) => {
    if (f.embedded) return t("frontends.designSystem.fonts.embedded");
    if (f.provider === "google") return t("frontends.designSystem.fonts.providerGoogle");
    if (f.provider === "system") return t("frontends.designSystem.fonts.providerSystem");
    return t("frontends.designSystem.fonts.providerWorkspace");
  };
  return (
    <Card
      title={title}
      aside={fonts.length > 0 ? t("frontends.designSystem.fonts.count", { count: fonts.length }) : undefined}
      className="col-span-full"
    >
      {fonts.length === 0 ? <p className="text-sm text-muted">{t("frontends.designSystem.fonts.empty")}</p> : null}
      {fonts.length > 0 ? (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-2" aria-label={title}>
          {fonts.map((font) => (
            <li
              key={font.id}
              data-font={font.id}
              className="flex flex-col gap-1.5 rounded-md border border-line bg-surface p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="truncate text-lg leading-snug text-fg" style={{ fontFamily: font.family }}>
                  {t("frontends.designSystem.fonts.specimen")}
                </span>
                {font.role ? (
                  <Tag tone="select" className="shrink-0">
                    {font.role}
                  </Tag>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-semibold text-fg">{font.family}</span>
                <Tag tone="neutral" className="shrink-0">
                  {providerLabel(font)}
                </Tag>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {font.token ? <span className="font-mono text-xs text-muted">${font.token}</span> : null}
                {library ? <Tag className="shrink-0">{library}</Tag> : null}
                {editable && font.editable && onDelete ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="ms-auto"
                    disabled={remove.pending}
                    onClick={() => void remove.run(() => onDelete(font.id))}
                    aria-label={t("frontends.designSystem.fonts.deleteLabel", { family: font.family })}
                  >
                    {t("frontends.designSystem.fonts.delete")}
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {remove.error !== null ? (
        <InlineNotice tone="error">{remove.errorText(t("frontends.designSystem.fonts.deleteFailed"))}</InlineNotice>
      ) : null}
      {editable && onOpenAdd ? (
        <Button variant="secondary" size="sm" className="self-start" onClick={onOpenAdd}>
          <Plus aria-hidden="true" className="size-3.5" />
          {t("frontends.designSystem.fonts.add")}
        </Button>
      ) : null}
    </Card>
  );
}

function SectionBody({
  section,
  props,
  editable,
  onOpenAddFont,
}: {
  section: DsSection;
  props: DesignSystemPageProps;
  editable: boolean;
  onOpenAddFont?: () => void;
}) {
  const { t } = useTranslation();
  const fonts = section.fonts ?? [];
  const showFonts = fonts.length > 0 || (editable && Boolean(props.onAddFont));
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] items-start gap-3 @container">
      {section.tokenGroups.map((g) => (
        <TokenGroupCard key={`${g.kind}:${g.title}`} group={g} modes={props.modes} />
      ))}
      {section.componentGroups.map((g) => (
        <ComponentGroupCard key={g.title} group={g} onOpen={props.onOpenComponent} />
      ))}
      {showFonts ? (
        <FontsCard
          title={section.library ? t("frontends.designSystem.fonts.fromLibrary") : t("frontends.designSystem.fonts.local")}
          fonts={fonts}
          library={section.library ? `${section.library.name} v${section.library.version}` : undefined}
          editable={editable}
          onOpenAdd={editable && props.onAddFont ? onOpenAddFont : undefined}
          onDelete={props.onDeleteFont}
        />
      ) : null}
      <Rules
        title={section.library ? t("frontends.designSystem.rules.fromLibrary") : t("frontends.designSystem.rules.local")}
        rules={section.rules}
        library={section.library ? `${section.library.name} v${section.library.version}` : undefined}
        editable={editable}
        options={props.ruleOptions}
        lintCounts={props.lintCounts}
        newRuleId={props.newRuleId}
        onSave={props.onSaveRule}
        onDelete={props.onDeleteRule}
      />
    </div>
  );
}

/**
 * The Design system page (ADR 0019): a view drawn from the document, without nodes. What came from each library
 * (read only, with Open in library) and, apart, what is only this workspace's: token cards, component previews, fonts and rules,
 * which are edited in place.
 */
export function DesignSystemPage(props: DesignSystemPageProps) {
  const { t } = useTranslation();
  const { sections, counts, readOnly = false, onOpenLibrary, onCopyTokens, onImportTokens, onLoadWorkspaceTokens, otherWorkspaces = [], existingTokenNames = [], className } = props;
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());
  const [addFontOpen, setAddFontOpen] = useState(false);
  const [importTokensOpen, setImportTokensOpen] = useState(false);
  const [copiedTokens, setCopiedTokens] = useState(false);

  useEffect(() => {
    if (!copiedTokens) return;
    const timer = setTimeout(() => setCopiedTokens(false), 1800);
    return () => clearTimeout(timer);
  }, [copiedTokens]);

  const handleCopyTokens = async () => {
    if (!onCopyTokens) return;
    const ok = await onCopyTokens();
    if (ok) setCopiedTokens(true);
  };
  const setOpen = (key: string, open: boolean) =>
    setClosed((prev) => {
      const next = new Set(prev);
      if (open) next.delete(key);
      else next.add(key);
      return next;
    });
  const inherited = sections.filter((s) => s.library);
  const local = sections.find((s) => !s.library);
  const fontCount = counts.fonts ?? 0;
  const empty = counts.tokens === 0 && counts.components === 0 && counts.rules === 0 && fontCount === 0;
  const summaryText =
    t("frontends.designSystem.summary", { tokens: counts.tokens, components: counts.components, rules: counts.rules, local: counts.localRules }) +
    (fontCount > 0 ? t("frontends.designSystem.summaryFonts", { count: fontCount }) : "");

  return (
    <ScrollArea className={cn("h-full", className)}>
      <article aria-labelledby="ds-page-title" data-testid="design-system-page" className="mx-auto flex max-w-[1120px] flex-col gap-6 p-6">
        <header className="flex flex-wrap items-center gap-3">
          <DesignSystemIcon className="size-5 text-select" />
          <h2 id="ds-page-title" className="text-xl font-bold text-fg">
            {t("frontends.designSystem.title")}
          </h2>
          <span className="flex-1 text-end text-xs text-muted">{summaryText}</span>
          {counts.tokens > 0 && onCopyTokens ? (
            <Button variant="secondary" size="sm" onClick={() => void handleCopyTokens()}>
              {copiedTokens ? <Check aria-hidden="true" className="size-3.5" /> : <Copy aria-hidden="true" className="size-3.5" />}
              {copiedTokens ? t("frontends.designSystem.tokens.copied") : t("frontends.designSystem.tokens.copy")}
            </Button>
          ) : null}
          {!readOnly && onImportTokens ? (
            <Button variant="primary" size="sm" onClick={() => setImportTokensOpen(true)}>
              <Download aria-hidden="true" className="size-3.5" />
              {t("frontends.designSystem.tokens.import")}
            </Button>
          ) : null}
          <p className="w-full text-sm text-muted">{t("frontends.designSystem.description")}</p>
        </header>
        {empty && !local?.rules.length && !(local?.fonts?.length) ? (
          <EmptyState
            illustration={<EmptyIllustration kind="first-use" />}
            title={t("frontends.designSystem.emptyTitle")}
            description={t("frontends.designSystem.emptyDescription")}
          />
        ) : null}
        {inherited.map((section) => (
          <Part
            key={section.key}
            testId={`ds-inherited-${section.library!.id}`}
            title={t("frontends.designSystem.inherited", { name: section.library!.name, version: section.library!.version })}
            open={!closed.has(section.key)}
            onOpenChange={(open) => setOpen(section.key, open)}
            aside={
              onOpenLibrary ? (
                <Button variant="secondary" size="sm" onClick={() => onOpenLibrary(section.library!.id)}>
                  <ExternalLink aria-hidden="true" className="size-3.5" />
                  {t("frontends.designSystem.openLibrary")}
                </Button>
              ) : undefined
            }
          >
            <p className="text-xs text-muted">{t("frontends.designSystem.readOnlyNote")}</p>
            <SectionBody section={section} props={props} editable={false} />
          </Part>
        ))}
        {local ? (
          inherited.length ? (
            <Part testId="ds-local" title={t("frontends.designSystem.localOnly")} open={!closed.has("local")} onOpenChange={(open) => setOpen("local", open)}>
              <SectionBody section={local} props={props} editable={!readOnly} onOpenAddFont={() => setAddFontOpen(true)} />
            </Part>
          ) : (
            <div data-testid="ds-local">
              <SectionBody section={local} props={props} editable={!readOnly} onOpenAddFont={() => setAddFontOpen(true)} />
            </div>
          )
        ) : null}
        {!readOnly && props.onAddFont ? (
          <AddFontDialog
            open={addFontOpen}
            onOpenChange={setAddFontOpen}
            userFonts={props.userFonts ?? []}
            onAddFont={props.onAddFont}
            onInspectFontFile={props.onInspectFontFile}
            onLoadUserFontAsset={props.onLoadUserFontAsset}
          />
        ) : null}
        {!readOnly && onImportTokens ? (
          <CopyTokensDialog
            open={importTokensOpen}
            onOpenChange={setImportTokensOpen}
            workspaces={otherWorkspaces}
            existingTokenNames={existingTokenNames}
            onLoadWorkspaceTokens={onLoadWorkspaceTokens}
            onImportTokens={onImportTokens}
          />
        ) : null}
      </article>
    </ScrollArea>
  );
}
