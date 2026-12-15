import { Button as ButtonPrimitive } from "@ui-sdk/react/button";
import { X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FloatingPanelHandle } from "@/components/ui/floating-panel";
import { IconButton } from "@/components/ui/icon-button";
import { Kbd } from "@/components/ui/kbd";
import { PinBadge, PinBubble } from "@/components/ui/pin-bubble";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { relativeParts } from "@/lib/relative-time";
import { useNow } from "@/lib/use-now";
import { cn, focusRing } from "@/lib/utils";
import { recipientTone, targetLabel } from "./pin-target";
import { audienceCounts, filterPins, inAudience, pinCounts } from "./pins-model";
import { RecipientTag } from "./recipient-tag";
import type { PinAudience, PinEntry, PinFilter, PinsPanelProps } from "./types";

const filters: PinFilter[] = ["open", "resolved", "all"];
const audiences: PinAudience[] = ["mine", "agents", "all"];

export function PinsPanel({ pins, now: nowProp, clock, filter, defaultFilter = "open", onFilterChange, audience, defaultAudience = "all", onAudienceChange, selectedId = null, onSelectPin, onClose, shortcut, className }: PinsPanelProps) {
  const { t } = useTranslation();
  const now = useNow(nowProp, clock);
  const [inner, setInner] = useState<PinFilter>(defaultFilter);
  const current = filter ?? inner;
  const [innerAudience, setInnerAudience] = useState<PinAudience>(defaultAudience);
  const who = audience ?? innerAudience;
  const counts = pinCounts(pins.filter((pin) => inAudience(pin, who)));
  const perAudience = audienceCounts(pins);
  const list = filterPins(pins, current, who);
  const audienceLabels: Record<PinAudience, string> = {
    mine: t("frontends.pins.audienceMine", { count: perAudience.mine }),
    agents: t("frontends.pins.audienceAgents", { count: perAudience.agents }),
    all: t("frontends.pins.audienceAll"),
  };
  const changeAudience = (next: PinAudience) => {
    if (audience === undefined) setInnerAudience(next);
    onAudienceChange?.(next);
  };
  const labels: Record<PinFilter, string> = {
    open: t("frontends.pins.filterOpen", { count: counts.open }),
    resolved: t("frontends.pins.filterResolved", { count: counts.resolved }),
    all: t("frontends.pins.filterAll"),
  };
  const change = (next: PinFilter) => {
    if (filter === undefined) setInner(next);
    onFilterChange?.(next);
  };
  const meta = (pin: PinEntry) => {
    const ago = relativeParts(pin.createdAt, now, 30);
    const parts = [pin.author.you ? t("frontends.pins.you") : pin.author.name, t(`frontends.pins.ago.${ago.unit}`, { count: ago.count }), targetLabel(t, pin.target)];
    if (pin.claimedBy) parts.push(pin.claimedBy.name);
    return parts.join(" · ");
  };

  return (
    <PinBubble role="region" aria-label={t("frontends.pins.title")} className={cn("gap-2.5 p-3", className)} data-testid="pins-panel">
      <FloatingPanelHandle
        label={t("frontends.pins.movePanel")}
        hint={t("frontends.pins.moveHint")}
        className="-mx-1 -mt-0.5 flex items-center gap-2 rounded-md px-1 py-0.5"
      >
        <h2 className="text-sm font-bold text-fg">{t("frontends.pins.title")}</h2>
        {shortcut ? (
          <Kbd>{shortcut.join(" ")}</Kbd>
        ) : null}
        <span className="flex-1" />
        {onClose ? (
          <IconButton size="xs" aria-label={t("frontends.pins.close")} onClick={onClose}>
            <X aria-hidden="true" />
          </IconButton>
        ) : null}
      </FloatingPanelHandle>
      <SegmentedControl stretch aria-label={t("frontends.pins.audience")} value={who} onValueChange={(value) => changeAudience(value as PinAudience)}>
        {audiences.map((id) => (
          <SegmentedControlItem key={id} value={id}>
            {audienceLabels[id]}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
      <SegmentedControl stretch aria-label={t("frontends.pins.filter")} value={current} onValueChange={(value) => change(value as PinFilter)}>
        {filters.map((id) => (
          <SegmentedControlItem key={id} value={id}>
            {labels[id]}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
      {list.length === 0 ? (
        <p className="m-0 text-sm text-muted">{t("frontends.pins.empty")}</p>
      ) : (
        <ScrollArea style={{ maxHeight: 360 }} viewportClassName="max-h-[inherit]">
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
            {list.map((pin) => (
              <li key={pin.id}>
                <ButtonPrimitive
                  pendingAnnouncement=""
                  aria-current={pin.id === selectedId ? "true" : undefined}
                  onClick={() => onSelectPin(pin.id)}
                  className={cn("flex w-full cursor-pointer items-start gap-2.5 rounded-lg p-2.5 text-start transition-colors motion-reduce:transition-none hover:bg-surface aria-current:bg-surface", focusRing)}
                >
                  <PinBadge number={pin.number} status={pin.status} tone={pin.claimedBy?.tone ?? recipientTone(pin.to)} />
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <RecipientTag to={pin.to} />
                    <span className="text-sm leading-[1.4] break-words text-fg">{pin.text}</span>
                    <span className="text-xs text-muted">{meta(pin)}</span>
                  </span>
                </ButtonPrimitive>
              </li>
            ))}
          </ul>
        </ScrollArea>
      )}
      <p className="m-0 text-xs leading-[1.4] text-muted">{t("frontends.pins.hint")}</p>
    </PinBubble>
  );
}
