import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { createLayerRowsCache, deriveLayerRows } from "@/adapters/layer-rows";
import {
  filterLayerRows,
  filterPages,
  findCrossPageLayerMatches,
  normalizeSearchText,
} from "@/adapters/left-panel-search";
import { pageBases } from "@/adapters/pages";
import { CrossPageMatches, LeftPanelSearchBar, type CrossPageMatchItem } from "@/components/frontends/left-panel-search";
import {
  SectionDivider,
  sectionMinSize,
  sectionSizeVar,
  stackPlan,
} from "@/components/ui/section-divider";
import { useLive, useLiveClient } from "@/data/live";
import { booleanCodec, type PersistedCodec } from "@/lib/persist";
import { usePersistedState } from "@/lib/use-persisted-state";
import { usePlacedOpen, useReorderMotion } from "@/lib/use-reorder-motion";
import { cn } from "@/lib/utils";
import { RegionProfiler } from "@/perf";
import { useEditor, useEditorActions } from "../editor-store";
import { useActivePageId } from "../use-active-page";
import { useGoToNodes } from "../use-go-to-nodes";
import { Layers } from "./layers";
import { Libraries } from "./libraries";
import { Pages } from "./pages";

const sizeCodec: PersistedCodec<number | null> = {
  parse: (raw) =>
    /^\d+(\.\d+)?$/.test(raw.trim()) && Number(raw) > 0 ? Number(raw) : null,
  serialize: (value) => (value === null ? "" : String(value)),
};

const EMPTY_SET: ReadonlySet<string> = new Set();
const EMPTY_AGENTS: ReadonlyMap<string, { name: string; tone: "agent-1" }> = new Map();

export function LeftPanel() {
  const { t } = useTranslation();
  const client = useLiveClient();
  const editor = useEditorActions();
  const goToNodes = useGoToNodes();
  const query = useEditor((s) => s.leftSearchQuery);
  const focusSeq = useEditor((s) => s.leftSearchFocusSeq);
  const activePageId = useActivePageId();
  const searching = normalizeSearchText(query).length > 0;
  // Subscribe to `doc` here only while a search query is active (zero commits on live edits when idle).
  const doc = useLive((s) => (searching ? s.doc : null));
  const crossPage = useMemo(
    () => (searching ? findCrossPageLayerMatches(doc, activePageId, query) : { total: 0, items: [] }),
    [searching, doc, activePageId, query],
  );

  const [pagesOpen, setPagesOpen] = usePersistedState(
    "pages.open",
    true,
    booleanCodec,
  );
  const [layersOpen, setLayersOpen] = usePersistedState(
    "layers.open",
    true,
    booleanCodec,
  );
  const [librariesOpen, setLibrariesOpen] = usePersistedState(
    "libraries.open",
    false,
    booleanCodec,
  );
  const [pagesSize, setPagesSize] = usePersistedState(
    "pages.size",
    null,
    sizeCodec,
  );
  const [searchSectionOverride, setSearchSectionOverride] = useState<{ pages?: boolean; layers?: boolean }>({});
  useEffect(() => {
    setSearchSectionOverride({});
  }, [query]);

  const effectivePagesOpen = searching ? (searchSectionOverride.pages ?? true) : pagesOpen;
  const effectiveLayersOpen = searching ? (searchSectionOverride.layers ?? true) : layersOpen;
  const handlePagesOpenChange = useCallback(
    (next: boolean) => {
      if (searching) setSearchSectionOverride((prev) => ({ ...prev, pages: next }));
      else setPagesOpen(next);
    },
    [searching, setPagesOpen],
  );
  const handleLayersOpenChange = useCallback(
    (next: boolean) => {
      if (searching) setSearchSectionOverride((prev) => ({ ...prev, layers: next }));
      else setLayersOpen(next);
    },
    [searching, setLayersOpen],
  );

  const root = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const prefix = useId();
  const pagesId = `${prefix}pages`;
  const layersId = `${prefix}layers`;
  const pagesPlaced = usePlacedOpen(effectivePagesOpen);
  const layersPlaced = usePlacedOpen(effectiveLayersOpen);
  const pagesFirst = pagesPlaced || !layersPlaced;
  const bothOpen = effectivePagesOpen && effectiveLayersOpen;
  const sized = bothOpen && pagesSize !== null;
  useReorderMotion(root, pagesFirst ? "pages|layers" : "layers|pages");

  useEffect(() => {
    if (focusSeq === 0) return;
    const focusField = () => {
      const el = searchInputRef.current;
      if (!el) return;
      el.focus();
      el.select();
    };
    focusField();
    const raf = requestAnimationFrame(focusField);
    return () => cancelAnimationFrame(raf);
  }, [focusSeq]);

  const onEscape = useCallback(() => {
    searchInputRef.current?.blur();
    const viewport = root.current?.ownerDocument.querySelector<HTMLElement>("[data-viewport]");
    viewport?.focus();
  }, []);

  const onSubmitFirstMatch = useCallback(() => {
    const currentDoc = client.store.state.doc;
    if (!currentDoc || !normalizeSearchText(query)) return;

    const matchingPages = filterPages(pageBases(currentDoc), query);
    const nextPage = matchingPages.find((p) => p.id !== activePageId) ?? matchingPages[0];
    if (nextPage && nextPage.id !== activePageId) {
      editor.setPage(nextPage.id);
      return;
    }

    const activeRows = deriveLayerRows(createLayerRowsCache(), currentDoc, activePageId, EMPTY_SET, EMPTY_AGENTS);
    const firstLayerId = filterLayerRows(currentDoc, activeRows, query).firstMatchId;
    if (firstLayerId) {
      editor.closeDesignSystem();
      editor.select([firstLayerId]);
      editor.focus({ nodes: [firstLayerId] });
      return;
    }

    const other = findCrossPageLayerMatches(currentDoc, activePageId, query, 1).items[0];
    if (other) {
      void goToNodes([other.id]);
      return;
    }

    if (nextPage) editor.setPage(nextPage.id);
  }, [client, query, activePageId, editor, goToNodes]);

  const onSelectCrossPage = useCallback(
    (item: CrossPageMatchItem) => {
      void goToNodes([item.id]);
    },
    [goToNodes],
  );

  const begin = () => {
    const pages = root.current?.ownerDocument.getElementById(pagesId);
    const panel = root.current;
    if (!pages || !panel) return null;
    const box = pages.getBoundingClientRect();
    return stackPlan(
      {
        id: pagesId,
        height: box.height,
        min: Math.min(sectionMinSize, box.height),
      },
      [],
      panel.getBoundingClientRect().bottom - box.top - sectionMinSize,
    );
  };

  const pages = (
    <div
      key="pages"
      id={pagesId}
      data-motion-key="pages"
      data-sized={sized ? "" : undefined}
      style={
        sized
          ? ({ [sectionSizeVar]: `${pagesSize}px` } as CSSProperties)
          : undefined
      }
      className={cn(
        "group/section flex min-h-0 shrink-0 flex-col data-sized:h-(--section-size)",
        effectivePagesOpen && !effectiveLayersOpen && "flex-1",
      )}
    >
      <RegionProfiler id="pages">
        <Pages
          open={effectivePagesOpen}
          onOpenChange={handlePagesOpenChange}
          fill={effectivePagesOpen && !effectiveLayersOpen}
          headingId={`${pagesId}-title`}
        />
      </RegionProfiler>
    </div>
  );
  const layers = (
    <div
      key="layers"
      data-motion-key="layers"
      className={cn(
        "flex min-h-0 flex-col",
        effectiveLayersOpen ? "flex-1" : "shrink-0",
      )}
    >
      <RegionProfiler id="layers">
        <Layers
          open={effectiveLayersOpen}
          onOpenChange={handleLayersOpenChange}
          headingId={`${layersId}-title`}
        />
      </RegionProfiler>
    </div>
  );
  const divider = bothOpen ? (
    <SectionDivider
      key="divider"
      id={`${prefix}divider`}
      controls={pagesId}
      aria-label={t("app.shell.resizeSection")}
      aria-labelledby={`${prefix}divider ${pagesId}-title`}
      begin={begin}
      onSizesCommit={(sizes) => setPagesSize(sizes[pagesId] ?? null)}
      onReset={() => setPagesSize(null)}
    />
  ) : null;

  const libraries = (
    <div key="libraries" className="flex max-h-[45%] min-h-0 shrink-0 flex-col border-t border-line">
      <RegionProfiler id="libraries">
        <Libraries
          open={librariesOpen}
          onOpenChange={setLibrariesOpen}
          headingId={`${prefix}libraries-title`}
        />
      </RegionProfiler>
    </div>
  );

  return (
    <div ref={root} className="flex h-full min-h-0 flex-col">
      <LeftPanelSearchBar
        value={query}
        onValueChange={editor.setLeftSearchQuery}
        inputRef={searchInputRef}
        onSubmitFirstMatch={onSubmitFirstMatch}
        onEscape={onEscape}
      />
      {pagesFirst ? [pages, divider, layers] : [layers, pages]}
      {searching ? (
        <CrossPageMatches
          items={crossPage.items}
          total={crossPage.total}
          onSelect={onSelectCrossPage}
          headingId={`${prefix}other-pages-title`}
        />
      ) : null}
      {libraries}
    </div>
  );
}
