import type { DesignRule, Document, FontAsset, InheritedDesignSystem, TokenBundle } from "@paprika/core";
import { useQuery } from "@tanstack/react-query";
import { memo, useCallback, useDeferredValue, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { DesignSystemPage, type DsFontAddInput, type DsFontAssetDraft } from "@/components/frontends/design-system";
import {
  addDesignFontOps,
  copyTokensPlan,
  deleteDesignFontOp,
  deleteRuleOp,
  designSystemData,
  exportTokensJson,
  nextRuleId,
  ruleFindingCounts,
  saveRuleOp,
} from "@/adapters/design-system";
import { inspectFontFile, type InspectedFont } from "@/data/fonts";
import { useLive, useLiveClient } from "@/data/live";
import { useWorkspaceLibraries } from "@/data/queries/libraries";
import { fetchUserFontAsset, userFontsQuery } from "@/data/queries/user-fonts";
import { fetchWorkspaceTokens, useWorkspaces } from "@/data/queries/workspaces";
import { copyText } from "@/lib/copy-text";
import { useEditor, useEditorActions } from "../editor-store";
import { useApplyOps } from "../use-apply";
import { useOpenInLibrary } from "../use-open-library";

function toFontAssetDraft(info: InspectedFont): DsFontAssetDraft {
  const asset: FontAsset = {
    family: info.family,
    weight: info.weight,
    italic: info.italic,
    format: info.format,
    src: info.src,
    ...(info.fsType !== undefined ? { fsType: info.fsType } : {}),
    ...(info.embedding !== undefined ? { embedding: info.embedding } : {}),
    ...(info.noSubsetting !== undefined ? { noSubsetting: info.noSubsetting } : {}),
  };
  return { key: info.name, asset, warnings: info.warnings };
}

function pageOf(doc: Document, id: string): string | null {
  let pid = doc.nodes[id]?.parentId ?? null;
  for (let hops = 0; pid && hops < 4096; hops++) {
    const p = doc.nodes[pid];
    if (!p) return null;
    if (p.type === "page") return p.id;
    pid = p.parentId;
  }
  return null;
}

/**
 * The Design system page in place of the canvas while it is open (ADR 0019). It reads the whole document, but only
 * while open; rules and fonts are written with `set_design_system`, one undo step each.
 */
export const DesignSystemRegion = memo(function DesignSystemRegion() {
  const open = useEditor((s) => s.designSystemOpen);
  return open ? <DesignSystemView /> : null;
});

function DesignSystemView() {
  const { t } = useTranslation();
  const doc = useLive((s) => s.doc);
  const client = useLiveClient();
  const editor = useEditorActions();
  const apply = useApplyOps();
  const { data: loaded } = useWorkspaceLibraries(doc?.id ?? null);
  const { data: userFonts } = useQuery(userFontsQuery());
  const { data: workspaceList } = useWorkspaces();
  const otherWorkspaces = useMemo(
    () =>
      (workspaceList?.workspaces ?? [])
        .filter((w) => w.id !== doc?.id && !w.archived && !w.error)
        .map((w) => ({ id: w.id, name: w.name })),
    [workspaceList, doc?.id],
  );
  const existingTokenNames = useMemo(() => {
    if (!doc) return [];
    const names = new Set<string>(Object.keys(doc.tokens));
    for (const m of Object.values(doc.modes ?? {})) {
      for (const k of Object.keys(m)) names.add(k);
    }
    return [...names];
  }, [doc]);
  const libraries = useMemo(
    () => (loaded ?? []).filter((l) => l.loaded).map((l) => ({ id: l.id, name: l.name, version: l.loadedVersion || l.version })),
    [loaded],
  );
  const inherited = useMemo<InheritedDesignSystem[]>(
    () =>
      (loaded ?? [])
        .filter((l) => l.loaded && l.designSystem)
        .map((l) => ({ libraryId: l.id, version: l.loadedVersion || l.version, designSystem: l.designSystem })),
    [loaded],
  );
  const { openLibrary } = useOpenInLibrary();
  const data = useMemo(
    () =>
      doc
        ? designSystemData(
            doc,
            libraries,
            true,
            t("frontends.designSystem.rules.groupFallback"),
            t("frontends.designSystem.tokens.groupFallback"),
            inherited,
          )
        : null,
    [doc, libraries, inherited, t],
  );
  const newRuleId = useMemo(() => (doc ? nextRuleId(doc) : "r1"), [doc]);
  const lintDoc = useDeferredValue(doc);
  const lintCounts = useMemo(() => (lintDoc ? ruleFindingCounts(lintDoc) : undefined), [lintDoc]);

  const onSaveRule = useCallback(
    async (rule: DesignRule, previousId: string | null) => {
      const cur = client.store.state.doc;
      if (!cur) throw new Error("");
      const ok = await apply([saveRuleOp(cur, rule, previousId)], t("app.shell.labels.saveDesignRule"));
      if (!ok) throw new Error("");
    },
    [client, apply, t],
  );
  const onDeleteRule = useCallback(
    async (id: string) => {
      const cur = client.store.state.doc;
      if (!cur) throw new Error("");
      const ok = await apply([deleteRuleOp(cur, id)], t("app.shell.labels.deleteDesignRule"));
      if (!ok) throw new Error("");
    },
    [client, apply, t],
  );
  const onAddFont = useCallback(
    async (input: DsFontAddInput) => {
      const cur = client.store.state.doc;
      if (!cur) throw new Error("");
      const ok = await apply(addDesignFontOps(cur, input), t("app.shell.labels.addDesignFont"));
      if (!ok) throw new Error("");
    },
    [client, apply, t],
  );
  const onDeleteFont = useCallback(
    async (id: string) => {
      const cur = client.store.state.doc;
      if (!cur) throw new Error("");
      const ok = await apply([deleteDesignFontOp(cur, id)], t("app.shell.labels.deleteDesignFont"));
      if (!ok) throw new Error("");
    },
    [client, apply, t],
  );
  const onInspectFontFile = useCallback(async (file: File) => toFontAssetDraft(await inspectFontFile(file, file.name || "font.ttf")), []);
  const onLoadUserFontAsset = useCallback(async (id: string) => toFontAssetDraft(await fetchUserFontAsset(id)), []);
  const onOpenComponent = useCallback(
    (id: string) => {
      const cur = client.store.state.doc;
      if (!cur) return;
      editor.setPage(pageOf(cur, id));
      editor.select([id]);
      editor.focus({ nodes: [id] });
    },
    [client, editor],
  );
  const onCopyTokens = useCallback(() => {
    const cur = client.store.state.doc;
    if (!cur) return false;
    return copyText(exportTokensJson(cur));
  }, [client]);
  const onLoadWorkspaceTokens = useCallback((workspaceId: string) => fetchWorkspaceTokens(workspaceId), []);
  const onImportTokens = useCallback(
    async (bundle: TokenBundle, overwrite: boolean) => {
      const cur = client.store.state.doc;
      if (!cur) throw new Error("");
      const plan = copyTokensPlan(cur, bundle, overwrite);
      if (plan.ops.length === 0) return { copied: 0, skipped: plan.skipped.length };
      const ok = await apply(plan.ops, t("app.shell.labels.importTokens"));
      if (!ok) throw new Error("");
      return { copied: plan.copied.length, skipped: plan.skipped.length };
    },
    [client, apply, t],
  );

  if (!data) return null;
  return (
    <div className="absolute inset-0 z-20 bg-canvas" data-testid="design-system-view">
      <DesignSystemPage
        sections={data.sections}
        modes={data.modes}
        counts={data.counts}
        lintCounts={lintCounts}
        ruleOptions={data.ruleOptions}
        newRuleId={newRuleId}
        userFonts={userFonts}
        otherWorkspaces={otherWorkspaces}
        existingTokenNames={existingTokenNames}
        onSaveRule={onSaveRule}
        onDeleteRule={onDeleteRule}
        onAddFont={onAddFont}
        onDeleteFont={onDeleteFont}
        onInspectFontFile={onInspectFontFile}
        onLoadUserFontAsset={onLoadUserFontAsset}
        onOpenComponent={onOpenComponent}
        onOpenLibrary={openLibrary}
        onCopyTokens={onCopyTokens}
        onLoadWorkspaceTokens={onLoadWorkspaceTokens}
        onImportTokens={onImportTokens}
      />
    </div>
  );
}
