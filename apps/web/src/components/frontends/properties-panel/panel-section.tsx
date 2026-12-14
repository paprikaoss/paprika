import type { ReactNode } from "react";
import { SectionHeader } from "@/components/ui/section-header";
import { SectionSlotDivider, useSectionSlot } from "./section-list";
import { PropertiesPanelRegion } from "./store";

/** The body slides open and shut over the measured height (`--collapsible-panel-height`: auto once open), and just appears under reduced motion. */
const panelClassName =
  "flex h-(--collapsible-panel-height) flex-col gap-2 overflow-hidden ps-3.5 pe-5 pb-3.5 transition-[height] duration-(--motion-slow) ease-(--motion-ease-standard) motion-reduce:transition-none data-ending-style:h-0 data-starting-style:h-0 group-data-sized/section:min-h-0 group-data-sized/section:flex-auto group-data-sized/section:overflow-y-auto";

export type PanelSectionProps = {
  id: string;
  title: ReactNode;
  defaultOpen?: boolean;
  actions?: ReactNode;
  children: ReactNode;
};

export function PanelSection({ id, title, defaultOpen = false, actions, children }: PanelSectionProps) {
  const open = PropertiesPanelRegion.useRegion((s) => s.open[id] ?? defaultOpen);
  const actionsApi = PropertiesPanelRegion.useRegionActions();
  const domId = useSectionSlot(id, open);
  return (
    <>
      <SectionHeader
        variant="inspector"
        headingLevel={3}
        title={title}
        actions={actions}
        open={open}
        onOpenChange={(next) => actionsApi.setSectionOpen(id, next)}
        className="flex min-h-0 flex-col border-t border-line group-data-sized/section:flex-1"
        headingId={domId ? `${domId}-title` : undefined}
        panelClassName={panelClassName}
      >
        {children}
      </SectionHeader>
      <SectionSlotDivider id={id} open={open} />
    </>
  );
}
