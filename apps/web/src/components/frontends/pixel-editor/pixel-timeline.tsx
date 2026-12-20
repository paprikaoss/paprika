import { BLEND_MODES, spritePlayOrder, type BlendMode } from "@paprika/core";
import {
  Blend,
  Copy,
  Eye,
  EyeOff,
  Film,
  Folder,
  FolderPlus,
  Layers,
  Lock,
  LockOpen,
  Pause,
  Play,
  Plus,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Tag,
  Trash2,
} from "lucide-react";
import { useRef, type CSSProperties, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/checkbox";
import { IconToggle } from "@/components/ui/icon-toggle";
import { NumberField } from "@/components/ui/number-field";
import { Popover } from "@/components/ui/popover";
import { Select } from "@/components/ui/select";
import { Toolbar, ToolbarSeparator } from "@/components/ui/toolbar-group";
import { ToolbarButton } from "@/components/ui/toolbar-button";
import { cn } from "@/lib/utils";
import { TagEditorPopover } from "./tag-editor-popover";
import {
  PIXEL_MAX_DURATION,
  PIXEL_PLAYBACK_SPEEDS,
  type PixelTimelineLayer,
  type PixelTimelineProps,
  type PixelTimelineTag,
} from "./types";

const ALL_TAGS = "\u0000all";

const ARROWS: Record<string, string> = {
  forward: "→",
  reverse: "←",
  pingpong: "↔",
  pingpong_reverse: "↔",
};

export function PixelTimeline({
  frameShortcuts = true,
  layers,
  durations,
  tags,
  posedFrames,
  frame,
  layerId,
  playing,
  loop,
  onion,
  onionSettings,
  speed = 1,
  activeTag = null,
  previewOpen = false,
  onSelect,
  onFrameChange,
  onPlayingChange,
  onLoopChange,
  onOnionChange,
  onOnionSettingsChange,
  onSpeedChange,
  onActiveTagChange,
  onTagsChange,
  onPreviewOpenChange,
  onAddFrame,
  onDuplicateFrame,
  onDeleteFrame,
  onDurationCommit,
  onVisibleChange,
  onLockedChange,
  onBlendModeChange,
  groups,
  onAddGroup,
  onGroupVisibleChange,
  onLayerGroupChange,
  className,
}: PixelTimelineProps) {
  const { t } = useTranslation();
  const grid = useRef<HTMLDivElement>(null);
  const count = durations.length;
  const selectedTag =
    activeTag !== null ? tags.find((tg) => tg.name === activeTag) : undefined;
  const seq = (() => {
    if (!selectedTag) return Array.from({ length: count }, (_, i) => i);
    const lo = Math.max(0, Math.min(count - 1, Math.min(selectedTag.from, selectedTag.to)));
    const hi = Math.max(0, Math.min(count - 1, Math.max(selectedTag.from, selectedTag.to)));
    const base = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
    return spritePlayOrder(base, selectedTag.direction);
  })();
  const totalMs = seq.reduce((acc, f) => acc + (durations[f] ?? 100), 0);
  const fps =
    totalMs > 0
      ? Math.round(((seq.length * 1000 * speed) / totalMs) * 10) / 10
      : 0;
  const tagNames = tags.map((tg) => tg.name);
  const columns: CSSProperties = {
    gridTemplateColumns: `${onBlendModeChange ? "minmax(10.5rem, 13.5rem)" : "minmax(9rem, 11rem)"} repeat(${count}, 1.75rem)`,
  };
  const row = Math.max(
    0,
    layers.findIndex((l) => l.id === layerId),
  );
  const move = (event: KeyboardEvent, l: number, f: number) => {
    if (event.key === "Enter" && count > 1) {
      event.preventDefault();
      event.stopPropagation();
      onPlayingChange(!playing);
      return;
    }
    const deltas: Record<string, [number, number]> = {
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      Home: [0, -f],
      End: [0, count - 1 - f],
    };
    const d = deltas[event.key];
    if (!d) return;
    event.preventDefault();
    event.stopPropagation();
    const nl = Math.min(layers.length - 1, Math.max(0, l + d[0]));
    const nf = Math.min(count - 1, Math.max(0, f + d[1]));
    onSelect(layers[nl]!.id, nf);
    grid.current
      ?.querySelector<HTMLElement>(`[data-cel="${nl}:${nf}"]`)
      ?.focus();
  };
  const celLabel = (layer: PixelTimelineLayer, f: number) => {
    const kind = layer.cels[f];
    const base = { layer: layer.name, frame: f + 1 };
    if (kind === "link")
      return t("frontends.pixelEditor.timeline.celLinked", {
        ...base,
        link: (layer.links[f] ?? 0) + 1,
      });
    return t(
      kind === "cel"
        ? "frontends.pixelEditor.timeline.cel"
        : "frontends.pixelEditor.timeline.celEmpty",
      base,
    );
  };
  const tagLabel = (tag: PixelTimelineTag) =>
    t("frontends.pixelEditor.timeline.tag", {
      name: tag.name,
      from: tag.from + 1,
      to: tag.to + 1,
      direction: t(
        `frontends.pixelEditor.timeline.directions.${tag.direction}`,
      ),
    });
  return (
    <section
      aria-label={t("frontends.pixelEditor.timeline.title")}
      data-testid="pixel-timeline"
      className={cn(
        "flex max-h-full min-h-0 w-max max-w-full min-w-[min(38rem,100%)] flex-col gap-2 rounded-lg border border-line bg-panel p-3 shadow-popover",
        className,
      )}
    >
      <Toolbar
        aria-label={t("frontends.pixelEditor.timeline.playback")}
        className="flex-wrap gap-1.5 self-start border-0 p-0 shadow-none"
      >
        <ToolbarButton
          aria-label={t("frontends.pixelEditor.timeline.previous")}
          aria-keyshortcuts={frameShortcuts ? "," : undefined}
          onClick={() => onFrameChange((frame - 1 + count) % count)}
        >
          <SkipBack aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          aria-label={t(
            playing
              ? "frontends.pixelEditor.timeline.pause"
              : "frontends.pixelEditor.timeline.play",
          )}
          aria-keyshortcuts="Enter"
          disabled={count < 2}
          onClick={() => onPlayingChange(!playing)}
        >
          {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
        </ToolbarButton>
        <ToolbarButton
          aria-label={t("frontends.pixelEditor.timeline.next")}
          aria-keyshortcuts={frameShortcuts ? "." : undefined}
          onClick={() => onFrameChange((frame + 1) % count)}
        >
          <SkipForward aria-hidden="true" />
        </ToolbarButton>
        <IconToggle
          aria-label={t("frontends.pixelEditor.timeline.onion")}
          size="md"
          pressed={onion}
          onPressedChange={(on) => onOnionChange(on)}
        >
          <Layers aria-hidden="true" />
        </IconToggle>
        {onionSettings && onOnionSettingsChange ? (
          <Popover
            side="top"
            align="start"
            title={t("frontends.pixelEditor.timeline.onionSettingsTitle")}
            trigger={
              <ToolbarButton
                aria-label={t("frontends.pixelEditor.timeline.onionSettings")}
              >
                <SlidersHorizontal aria-hidden="true" />
              </ToolbarButton>
            }
          >
            <div className="grid grid-cols-2 gap-2">
              <NumberField
                label={t("frontends.pixelEditor.timeline.onionBefore")}
                incrementLabel={t("frontends.pixelEditor.timeline.onionBeforeIncrement")}
                decrementLabel={t("frontends.pixelEditor.timeline.onionBeforeDecrement")}
                min={0}
                max={8}
                step={1}
                value={onionSettings.before}
                onValueCommit={(v) => {
                  if (v === null || !Number.isFinite(v)) return;
                  onOnionSettingsChange({ before: Math.min(8, Math.max(0, Math.round(v))) });
                }}
              />
              <NumberField
                label={t("frontends.pixelEditor.timeline.onionAfter")}
                incrementLabel={t("frontends.pixelEditor.timeline.onionAfterIncrement")}
                decrementLabel={t("frontends.pixelEditor.timeline.onionAfterDecrement")}
                min={0}
                max={8}
                step={1}
                value={onionSettings.after}
                onValueCommit={(v) => {
                  if (v === null || !Number.isFinite(v)) return;
                  onOnionSettingsChange({ after: Math.min(8, Math.max(0, Math.round(v))) });
                }}
              />
            </div>
            <NumberField
              label={t("frontends.pixelEditor.timeline.onionOpacity")}
              incrementLabel={t("frontends.pixelEditor.timeline.onionOpacityIncrement")}
              decrementLabel={t("frontends.pixelEditor.timeline.onionOpacityDecrement")}
              suffix="%"
              min={5}
              max={95}
              step={5}
              value={Math.round(onionSettings.opacity * 100)}
              onValueCommit={(v) => {
                if (v === null || !Number.isFinite(v)) return;
                const pct = Math.min(95, Math.max(5, Math.round(v)));
                onOnionSettingsChange({ opacity: pct / 100 });
              }}
            />
            <Checkbox
              label={t("frontends.pixelEditor.timeline.onionTint")}
              checked={onionSettings.tint}
              onCheckedChange={(on) => onOnionSettingsChange({ tint: on === true })}
            />
            <Checkbox
              label={t("frontends.pixelEditor.timeline.onionLoop")}
              checked={onionSettings.loop}
              onCheckedChange={(on) => onOnionSettingsChange({ loop: on === true })}
            />
          </Popover>
        ) : null}
        <ToolbarSeparator />
        <output
          aria-live="polite"
          className="text-sm font-semibold whitespace-nowrap text-fg tabular-nums"
        >
          {t("frontends.pixelEditor.timeline.frame", {
            frame: frame + 1,
            count,
          })}
        </output>
        {fps > 0 ? (
          <span className="text-xs whitespace-nowrap text-muted tabular-nums">
            {t("frontends.pixelEditor.timeline.fps", { fps })}
          </span>
        ) : null}
        <NumberField
          key={`${frame}:${durations[frame] ?? 100}`}
          aria-label={t("frontends.pixelEditor.timeline.duration", {
            frame: frame + 1,
          })}
          prefix="D"
          suffix="ms"
          incrementLabel={t("frontends.pixelEditor.timeline.durationIncrement")}
          decrementLabel={t("frontends.pixelEditor.timeline.durationDecrement")}
          min={0}
          max={PIXEL_MAX_DURATION}
          step={10}
          defaultValue={durations[frame] ?? 100}
          onValueCommit={(value) => {
            if (value === null || !Number.isFinite(value)) return;
            const next = Math.min(
              PIXEL_MAX_DURATION,
              Math.max(1, Math.round(value)),
            );
            if (next !== durations[frame]) onDurationCommit(frame, next);
          }}
          fieldClassName="w-32 shrink-0"
          className="h-8"
        />
        {onSpeedChange ? (
          <Select
            aria-label={t("frontends.pixelEditor.timeline.speed")}
            options={PIXEL_PLAYBACK_SPEEDS.map((s) => ({
              value: String(s),
              label: `${s}×`,
            }))}
            value={String(speed)}
            onValueChange={(next) => {
              const n = Number(next);
              if (Number.isFinite(n) && n > 0) onSpeedChange(n);
            }}
            fieldClassName="w-20 shrink-0"
          />
        ) : null}
        <Checkbox
          label={t("frontends.pixelEditor.timeline.loop")}
          checked={loop}
          onCheckedChange={(on) => onLoopChange(on === true)}
          labelClassName="whitespace-nowrap text-sm"
        />
        {onAddFrame || onDuplicateFrame || onDeleteFrame ? (
          <>
            <ToolbarSeparator />
            {onAddFrame ? (
              <ToolbarButton
                aria-label={t("frontends.pixelEditor.timeline.addFrame")}
                onClick={onAddFrame}
              >
                <Plus aria-hidden="true" />
              </ToolbarButton>
            ) : null}
            {onDuplicateFrame ? (
              <ToolbarButton
                aria-label={t("frontends.pixelEditor.timeline.duplicateFrame")}
                onClick={onDuplicateFrame}
              >
                <Copy aria-hidden="true" />
              </ToolbarButton>
            ) : null}
            {onDeleteFrame ? (
              <ToolbarButton
                aria-label={t("frontends.pixelEditor.timeline.deleteFrame")}
                disabled={count <= 1}
                onClick={onDeleteFrame}
              >
                <Trash2 aria-hidden="true" />
              </ToolbarButton>
            ) : null}
          </>
        ) : null}
        {(onActiveTagChange && tags.length > 0) ||
        onTagsChange ||
        onPreviewOpenChange ||
        onAddGroup ? (
          <>
            <ToolbarSeparator />
            {onActiveTagChange && tags.length > 0 ? (
              <Select
                aria-label={t("frontends.pixelEditor.timeline.tagFilter")}
                options={[
                  {
                    value: ALL_TAGS,
                    label: t("frontends.pixelEditor.timeline.allTags"),
                  },
                  ...tags.map((tg) => ({
                    value: tg.name,
                    label: `${tg.name} ${ARROWS[tg.direction]}${tg.repeat ? ` ×${tg.repeat}` : ""}`,
                  })),
                ]}
                value={selectedTag ? selectedTag.name : ALL_TAGS}
                onValueChange={(next) => {
                  if (!next) return;
                  onActiveTagChange(next === ALL_TAGS ? null : next);
                }}
                fieldClassName="w-32 shrink-0"
              />
            ) : null}
            {onTagsChange ? (
              <TagEditorPopover
                existingNames={tagNames}
                frameCount={count}
                defaultFrame={frame}
                onSave={(created) => onTagsChange([...tags, created])}
                trigger={
                  <ToolbarButton
                    aria-label={t("frontends.pixelEditor.timeline.addTag")}
                  >
                    <Tag aria-hidden="true" />
                  </ToolbarButton>
                }
              />
            ) : null}
            {onPreviewOpenChange ? (
              <IconToggle
                aria-label={t("frontends.pixelEditor.timeline.previewToggle")}
                pressed={previewOpen}
                onPressedChange={(on) => onPreviewOpenChange(on)}
              >
                <Film aria-hidden="true" />
              </IconToggle>
            ) : null}
            {onAddGroup ? (
              <ToolbarButton
                aria-label={t("frontends.pixelEditor.timeline.addGroup")}
                title={t("frontends.pixelEditor.timeline.addGroup")}
                onClick={onAddGroup}
              >
                <FolderPlus aria-hidden="true" />
              </ToolbarButton>
            ) : null}
          </>
        ) : null}
      </Toolbar>
      {groups && groups.length > 0 ? (
        <div
          className="flex flex-wrap items-center gap-1.5"
          data-testid="pixel-timeline-groups"
        >
          {groups.map((g) => (
            <div
              key={g.id}
              data-layer-group={g.id}
              className="inline-flex items-center gap-1 rounded-xs border border-line bg-surface ps-2 pe-1 py-0.5 text-xs"
            >
              <Folder className="size-3 text-muted" aria-hidden="true" />
              <span className="font-semibold text-fg">{g.name}</span>
              {onGroupVisibleChange ? (
                <IconToggle
                  aria-label={t("frontends.pixelEditor.timeline.hideGroup", {
                    group: g.name,
                  })}
                  size="xs"
                  pressed={!g.visible}
                  onPressedChange={(hidden) =>
                    onGroupVisibleChange(g.id, !hidden)
                  }
                >
                  {g.visible ? (
                    <Eye aria-hidden="true" />
                  ) : (
                    <EyeOff aria-hidden="true" />
                  )}
                </IconToggle>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      <div className="min-h-0 overflow-auto border-t border-line pt-2">
        <div
          ref={grid}
          role="grid"
          aria-label={t("frontends.pixelEditor.timeline.grid")}
          aria-rowcount={layers.length + 1}
          aria-colcount={count + 1}
          className="grid w-max items-center"
          style={columns}
        >
          {tags.length > 0 ? (
            <div role="presentation" className="contents">
              <span aria-hidden="true" />
              <div
                role="presentation"
                className="relative h-5"
                style={{ gridColumn: `2 / span ${count}` }}
              >
                {tags.map((tag, idx) => {
                  const isActive = selectedTag?.name === tag.name;
                  const pillText = `${tag.name} ${ARROWS[tag.direction]}${tag.repeat ? ` ×${tag.repeat}` : ""}`;
                  const pillStyle: CSSProperties = {
                    insetInlineStart: `calc(${Math.min(tag.from, tag.to)} * 1.75rem)`,
                    width: `calc(${Math.abs(tag.to - tag.from) + 1} * 1.75rem)`,
                  };
                  const pillClass = cn(
                    "absolute top-0 flex h-5 items-center truncate rounded-xs border px-1.5 text-xs font-semibold",
                    isActive
                      ? "border-select-brand bg-select-soft text-select-soft-ink"
                      : "border-select bg-select-soft text-select-soft-ink",
                  );
                  if (!onTagsChange) {
                    return (
                      <span
                        key={`${tag.name}:${tag.from}`}
                        title={tagLabel(tag)}
                        aria-label={tagLabel(tag)}
                        role="note"
                        data-pixel-tag={tag.name}
                        className={pillClass}
                        style={pillStyle}
                      >
                        {pillText}
                      </span>
                    );
                  }
                  return (
                    <TagEditorPopover
                      key={`${tag.name}:${tag.from}`}
                      tag={tag}
                      existingNames={tagNames}
                      frameCount={count}
                      defaultFrame={frame}
                      onSave={(updated) => {
                        const next = tags.map((cur, i) =>
                          i === idx ? updated : cur,
                        );
                        onTagsChange(next);
                        if (activeTag === tag.name && updated.name !== tag.name) {
                          onActiveTagChange?.(updated.name);
                        }
                      }}
                      onDelete={() => {
                        onTagsChange(tags.filter((_, i) => i !== idx));
                      }}
                      trigger={
                        <button
                          type="button"
                          title={tagLabel(tag)}
                          aria-label={t(
                            "frontends.pixelEditor.timeline.editTag",
                            { name: tag.name },
                          )}
                          data-pixel-tag={tag.name}
                          className={cn(
                            pillClass,
                            "cursor-pointer text-start focus-visible:outline-2 focus-visible:outline-select",
                          )}
                          style={pillStyle}
                        >
                          {pillText}
                        </button>
                      }
                    />
                  );
                })}
              </div>
            </div>
          ) : null}
          <div role="row" aria-rowindex={1} className="contents">
            <span
              role="columnheader"
              className="flex flex-col pe-2 text-xs text-muted"
            >
              <span>{t("frontends.pixelEditor.timeline.frameHeader")}</span>
              <span>{t("frontends.pixelEditor.timeline.durationHeader")}</span>
            </span>
            {durations.map((ms, f) => (
              <button
                key={f}
                type="button"
                role="columnheader"
                aria-label={t("frontends.pixelEditor.timeline.frameButton", {
                  frame: f + 1,
                  duration: ms,
                })}
                aria-current={f === frame ? "true" : undefined}
                tabIndex={-1}
                onClick={() => onFrameChange(f)}
                className={cn(
                  "flex cursor-pointer flex-col items-center rounded-xs py-0.5 text-xs tabular-nums",
                  f === frame
                    ? "font-bold text-select-soft-ink"
                    : "font-medium text-fg",
                )}
              >
                <span className="flex items-center gap-0.5">
                  {f + 1}
                  {posedFrames?.[f] ? (
                    <span
                      data-pixel-posed={f}
                      title={t("frontends.pixelEditor.timeline.posed")}
                      aria-hidden="true"
                      className="inline-block size-1.5 rotate-45 bg-select"
                    />
                  ) : null}
                </span>
                <span className="text-[10px] font-normal text-muted">{ms}</span>
              </button>
            ))}
          </div>
          {layers.map((layer, l) => (
            <div
              key={layer.id}
              role="row"
              aria-rowindex={l + 2}
              aria-selected={layer.id === layerId}
              className="contents"
            >
              <div
                role="rowheader"
                className={cn(
                  "flex h-7 min-w-0 items-center gap-1 rounded-xs pe-2 text-sm",
                  layer.groupId ? "ps-4" : "ps-1",
                  layer.id === layerId
                    ? "bg-select-soft font-semibold text-select-soft-ink"
                    : layer.visible
                      ? "text-fg"
                      : "text-muted",
                )}
              >
                <span className="min-w-0 flex-1 truncate">
                  {layer.name}
                  {layer.isTilemap ? (
                    <span className="ms-1 text-[10px] font-semibold text-muted uppercase">
                      {t("frontends.pixelEditor.timeline.tilemapTag")}
                    </span>
                  ) : null}
                </span>
                {onBlendModeChange ? (
                  <Popover
                    side="top"
                    align="start"
                    title={t("frontends.pixelEditor.timeline.blendTitle", {
                      layer: layer.name,
                    })}
                    trigger={
                      <button
                        type="button"
                        aria-label={t("frontends.pixelEditor.timeline.blend", {
                          layer: layer.name,
                          mode: layer.blendMode ?? "normal",
                        })}
                        title={t("frontends.pixelEditor.timeline.blend", {
                          layer: layer.name,
                          mode: layer.blendMode ?? "normal",
                        })}
                        data-layer-blend={layer.id}
                        className={cn(
                          "inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-xs hover:bg-hover focus-visible:outline-2 focus-visible:outline-select",
                          layer.blendMode && layer.blendMode !== "normal"
                            ? "text-select-soft-ink"
                            : "text-muted",
                        )}
                      >
                        <Blend className="size-3.5" aria-hidden="true" />
                      </button>
                    }
                  >
                    <div className="flex flex-col gap-2">
                      <Select
                        aria-label={t("frontends.pixelEditor.timeline.blendSelect", {
                          layer: layer.name,
                        })}
                        value={layer.blendMode ?? "normal"}
                        onValueChange={(v) =>
                          onBlendModeChange(layer.id, v as BlendMode)
                        }
                        options={BLEND_MODES.map((m) => ({
                          value: m,
                          label: m,
                        }))}
                        className="h-8 w-40"
                      />
                      {onLayerGroupChange && groups && groups.length > 0 ? (
                        <Select
                          aria-label={t(
                            "frontends.pixelEditor.timeline.groupSelect",
                            { layer: layer.name },
                          )}
                          value={layer.groupId ?? "__none__"}
                          onValueChange={(v) =>
                            onLayerGroupChange(
                              layer.id,
                              !v || v === "__none__" ? null : v,
                            )
                          }
                          options={[
                            {
                              value: "__none__",
                              label: t(
                                "frontends.pixelEditor.timeline.noGroup",
                              ),
                            },
                            ...groups.map((g) => ({
                              value: g.id,
                              label: g.name,
                            })),
                          ]}
                          className="h-8 w-40"
                        />
                      ) : null}
                    </div>
                  </Popover>
                ) : null}
                <IconToggle
                  aria-label={t("frontends.pixelEditor.timeline.hide", {
                    layer: layer.name,
                  })}
                  size="xs"
                  pressed={!layer.visible}
                  onPressedChange={(hidden) =>
                    onVisibleChange(layer.id, !hidden)
                  }
                >
                  {layer.visible ? (
                    <Eye aria-hidden="true" />
                  ) : (
                    <EyeOff aria-hidden="true" />
                  )}
                </IconToggle>
                <IconToggle
                  aria-label={t("frontends.pixelEditor.timeline.lock", {
                    layer: layer.name,
                  })}
                  size="xs"
                  pressed={layer.locked}
                  onPressedChange={(locked) => onLockedChange(layer.id, locked)}
                  className="data-pressed:text-red-ink"
                >
                  {layer.locked ? (
                    <Lock aria-hidden="true" />
                  ) : (
                    <LockOpen aria-hidden="true" />
                  )}
                </IconToggle>
              </div>
              {layer.cels.map((kind, f) => {
                const current = f === frame;
                const mine = layer.id === layerId && current;
                return (
                  <div
                    key={f}
                    role="gridcell"
                    aria-colindex={f + 2}
                    aria-selected={mine}
                    className={cn(
                      "h-7 border-e border-b border-line",
                      current && "bg-select-soft",
                    )}
                  >
                    <button
                      type="button"
                      data-cel={`${l}:${f}`}
                      aria-label={celLabel(layer, f)}
                      tabIndex={l === row && current ? 0 : -1}
                      onClick={() => onSelect(layer.id, f)}
                      onKeyDown={(event) => move(event, l, f)}
                      className={cn(
                        "relative flex size-full cursor-pointer items-center justify-center outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-select",
                        mine && "outline-2 outline-solid outline-select-brand",
                      )}
                    >
                      {kind === "link" ? (
                        <>
                          <span
                            aria-hidden="true"
                            className="absolute start-0 top-1/2 h-0.5 w-3 -translate-y-1/2 bg-muted"
                          />
                          <span
                            aria-hidden="true"
                            className="size-2 rounded-full border-2 border-fg"
                          />
                        </>
                      ) : kind === "cel" ? (
                        <span
                          aria-hidden="true"
                          className="size-2 rounded-full bg-fg"
                        />
                      ) : null}
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
