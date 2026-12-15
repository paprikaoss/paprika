import { copyOwner, isInstance, type FrameNode, type Node, type SceneNode } from "@paprika/core";
import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ScrollArea } from "@/components/ui/scroll-area";
import { readPersistedJson, writePersistedJson } from "@/lib/persist";
import { cn } from "@/lib/utils";
import { ConnectorPanel } from "./panels/connector-panel";
import { CopyPanel } from "./panels/copy-panel";
import { DocumentPanel } from "./panels/document-panel";
import { GroupPanel } from "./panels/group-panel";
import { InstancePanel } from "./panels/instance-panel";
import { LinkedCopyPanel } from "./panels/linked-copy-panel";
import { linkedCopyRoot } from "./node-helpers";
import { MultiPanel } from "./panels/multi-panel";
import { NodePanel } from "./panels/node-panel";
import { PagePanel } from "./panels/page-panel";
import { PickNodeContext } from "./pick-context";
import { RatioLockContext } from "./ratio-lock-context";
import { SampleColorContext } from "./sample-context";
import { initialPropertiesPanelState, isOpenMap, isSizeMap, PropertiesPanelRegion } from "./store";
import type { PropertiesPanelProps, SetProps } from "./types";

export function PropertiesPanel(props: PropertiesPanelProps) {
  return (
    <PropertiesPanelRegion.Provider
      store={props.store}
      initial={() => initialPropertiesPanelState()}
    >
      <PropertiesPanelView {...props} />
    </PropertiesPanelRegion.Provider>
  );
}

function PropertiesPanelView({
  doc,
  node,
  selected,
  lint,
  activity = [],
  activityMarker,
  header,
  renderFontPicker,
  onApply,
  onSelect,
  onSelectActivity,
  onOpenDesignSystem,
  onError,
  onSampleColor,
  pickNode,
  ratioLocked,
  onRatioLockedChange,
  onOpenTimeline,
  getAnimationTimeMs,
  storageKey,
  store: ownerStore,
  shortcuts,
  library,
  className,
}: PropertiesPanelProps) {
  const { t } = useTranslation();
  const store = PropertiesPanelRegion.useRegionStore();

  // Stored state is read after mounting, so the server and the first client render agree; an owner store is left alone.
  useEffect(() => {
    if (storageKey === undefined || ownerStore !== undefined) return;
    const stored = readPersistedJson(storageKey, isOpenMap);
    if (stored) store.actions.hydrate(stored);
    const sizes = readPersistedJson(`${storageKey}.sizes`, isSizeMap);
    if (sizes) store.actions.hydrateSizes(sizes);
  }, [store, storageKey, ownerStore]);

  useEffect(() => {
    if (storageKey === undefined) return;
    let open = store.get().open;
    let sizes = store.get().sizes;
    const subscription = store.subscribe((state) => {
      if (state.open !== open) writePersistedJson(storageKey, state.open);
      if (state.sizes !== sizes) writePersistedJson(`${storageKey}.sizes`, state.sizes);
      open = state.open;
      sizes = state.sizes;
    });
    return () => subscription.unsubscribe();
  }, [store, storageKey]);

  const base = { onApply, onSelect, onError, renderFontPicker, shortcuts, library, onOpenTimeline, getAnimationTimeMs };
  const setFor =
    (target: Node): SetProps =>
    (props, label) =>
      onApply([{ op: "update", id: target.id, props }], label ?? t("frontends.propertiesPanel.ops.editProperty"));

  const linkedRoot = doc && node && selected.length <= 1 ? linkedCopyRoot(doc, node) : null;
  let body;
  if (!doc) {
    body = <p className="px-3.5 py-3.5 text-sm text-muted">{t("frontends.propertiesPanel.nothingSelected")}</p>;
  } else if (selected.length > 1) {
    body = <MultiPanel doc={doc} ids={selected} shortcuts={shortcuts} onApply={onApply} onSelect={onSelect} onError={onError} />;
  } else if (!node || node.type === "sprite_layer") {
    body = <DocumentPanel doc={doc} isLibrary={library?.isLibrary} lint={lint} activity={activity} activityMarker={activityMarker} onApply={onApply} onSelect={onSelect} onSelectActivity={onSelectActivity} onOpenDesignSystem={onOpenDesignSystem} />;
  } else if (node.type === "page") {
    body = <PagePanel {...base} doc={doc} node={node} set={setFor(node)} />;
  } else if (linkedRoot) {
    body = <LinkedCopyPanel node={node} root={linkedRoot} library={library} />;
  } else if (copyOwner(doc, node as SceneNode)) {
    body = <CopyPanel {...base} doc={doc} node={node as SceneNode} instance={copyOwner(doc, node as SceneNode) as FrameNode} set={setFor(node)} />;
  } else if (node.type === "group") {
    body = <GroupPanel {...base} doc={doc} node={node} set={setFor(node)} />;
  } else if (node.type === "connector") {
    body = <ConnectorPanel {...base} doc={doc} node={node} set={setFor(node)} />;
  } else if (isInstance(node)) {
    body = <InstancePanel {...base} doc={doc} node={node} set={setFor(node)} />;
  } else {
    body = <NodePanel {...base} doc={doc} node={node} set={setFor(node)} />;
  }

  const ratioLockControl = useMemo(
    () => (onRatioLockedChange ? { locked: ratioLocked === true, onChange: onRatioLockedChange } : undefined),
    [ratioLocked, onRatioLockedChange],
  );

  return (
    <aside aria-label={t("frontends.propertiesPanel.region")} data-properties-panel="" tabIndex={-1} className={cn("flex h-full outline-none min-h-0 w-full flex-col bg-panel text-fg", className)}>
      {header ? <div className="shrink-0">{header}</div> : null}
      <ScrollArea className="min-h-0 flex-1" viewportClassName="pb-2">
        <SampleColorContext value={onSampleColor}>
          <PickNodeContext value={pickNode}>
            <RatioLockContext value={ratioLockControl}>{body}</RatioLockContext>
          </PickNodeContext>
        </SampleColorContext>
      </ScrollArea>
    </aside>
  );
}
