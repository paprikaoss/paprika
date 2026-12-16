import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HintLabel } from "@/components/frontends/canvas/overlays/handle-hint";
import { dialogBackdropClasses, dialogSurfaceClasses, popupItem, popupMotionClasses, popupSurface } from "@/components/ui/overlay-surface";
import { Pin } from "@/components/ui/pin";
import { popoverSurfaceClasses } from "@/components/ui/popover";
import { SectionHeader } from "@/components/ui/section-header";
import { SelectionHandles } from "@/components/ui/selection-handles";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { MOTION_EASE_STANDARD, MOTION_SLOW_MS } from "@/lib/use-reorder-motion";

const stylesCss = readFileSync(resolve(import.meta.dirname, "styles.css"), "utf8");

describe("PAP-A-162 motion tokens and prefers-reduced-motion", () => {
  it("declares the full --motion-* duration, easing, and geometry scale in @theme static", () => {
    const tokens = [
      "--motion-instant: 0ms;",
      "--motion-fast: 120ms;",
      "--motion-base: 160ms;",
      "--motion-slow: 220ms;",
      "--motion-deliberate: 280ms;",
      "--motion-ease-out: cubic-bezier(0.2, 0, 0, 1);",
      "--motion-ease-in: cubic-bezier(0.4, 0, 1, 1);",
      "--motion-ease-standard: cubic-bezier(0.2, 0, 0, 1);",
      "--motion-ease-linear: linear;",
      "--motion-scale-enter: 0.96;",
      "--motion-offset-sm: 4px;",
      "--motion-offset-md: 6px;",
    ];
    for (const token of tokens) expect(stylesCss).toContain(token);
  });

  it("defines reusable keyframes for primitives and canvas micro-interactions", () => {
    for (const name of [
      "paprika-panel-in",
      "paprika-fade-in",
      "paprika-select-in",
      "paprika-hint-in",
      "paprika-pin-in",
      "paprika-pin-claimed",
      "paprika-build-ring",
    ]) {
      expect(stylesCss).toContain(`@keyframes ${name}`);
    }
  });

  it("zeroes non-essential motion tokens under @media (prefers-reduced-motion: reduce)", () => {
    const idx = stylesCss.indexOf("@media (prefers-reduced-motion: reduce)");
    expect(idx).toBeGreaterThan(0);
    const reducedBlock = stylesCss.slice(idx);
    expect(reducedBlock).toContain("--motion-fast: 0ms;");
    expect(reducedBlock).toContain("--motion-base: 0ms;");
    expect(reducedBlock).toContain("--motion-slow: 0ms;");
    expect(reducedBlock).toContain("--motion-deliberate: 0ms;");
    expect(reducedBlock).toContain("--motion-scale-enter: 1;");
    expect(reducedBlock).toContain("--motion-offset-sm: 0px;");
    expect(reducedBlock).toContain("--motion-offset-md: 0px;");
  });

  it("keeps FLIP reorder defaults synchronized with --motion-slow", () => {
    expect(MOTION_SLOW_MS).toBe(220);
    expect(MOTION_EASE_STANDARD).toBe("cubic-bezier(0.2, 0, 0, 1)");
  });
});

describe("PAP-A-163 motion in UI primitives", () => {
  it("uses --motion-* tokens and motion-reduce guards across dialog, popover, menu, select, and combobox surfaces", () => {
    expect(dialogBackdropClasses).toContain("duration-(--motion-slow)");
    expect(dialogBackdropClasses).toContain("ease-(--motion-ease-out)");
    expect(dialogBackdropClasses).toContain("motion-reduce:transition-none");

    expect(dialogSurfaceClasses).toContain("duration-(--motion-slow)");
    expect(dialogSurfaceClasses).toContain("scale-(--motion-scale-enter)");
    expect(dialogSurfaceClasses).toContain("translate-y-(--motion-offset-md)");
    expect(dialogSurfaceClasses).toContain("motion-reduce:transition-none");

    expect(popupMotionClasses).toContain("duration-(--motion-base)");
    expect(popupMotionClasses).toContain("data-[side=bottom]:data-starting-style:-translate-y-(--motion-offset-sm)");
    expect(popupMotionClasses).toContain("motion-reduce:transition-none");
    expect(popupSurface).toContain(popupMotionClasses);
    expect(popoverSurfaceClasses).toContain(popupMotionClasses);
    expect(popupItem).toContain("duration-(--motion-fast)");
    expect(popupItem).toContain("motion-reduce:transition-none");
  });

  it("wires --motion-fast and reduced-motion guards on Tabs, Switch, and SectionHeader", () => {
    const { container } = render(
      <div>
        <Tabs defaultValue="design">
          <TabsList>
            <TabsTab value="design">Design</TabsTab>
            <TabsTab value="code">Code</TabsTab>
          </TabsList>
          <TabsPanel value="design">Design panel</TabsPanel>
        </Tabs>
        <Switch label="Grid" />
        <SectionHeader title="Appearance" open>
          <div>Body</div>
        </SectionHeader>
      </div>,
    );
    const tab = screen.getByRole("tab", { name: "Design" });
    expect(tab.className).toContain("duration-(--motion-fast)");
    expect(tab.className).toContain("motion-reduce:transition-none");

    const panel = screen.getByRole("tabpanel");
    expect(panel.className).toContain("paprika-panel-in");
    expect(panel.className).toContain("motion-reduce:animate-none");

    const sw = screen.getByRole("switch", { name: "Grid" });
    expect(sw.className).toContain("duration-(--motion-fast)");
    expect(sw.className).toContain("motion-reduce:transition-none");

    // SectionHeader uses one rotating chevron icon instead of swapping two icons
    const sectionBtn = screen.getByRole("button", { name: "Appearance" });
    const chevrons = sectionBtn.querySelectorAll("svg");
    expect(chevrons).toHaveLength(1);
    expect(chevrons[0]?.getAttribute("class")).toContain("group-data-open/section:rotate-90");
    expect(chevrons[0]?.getAttribute("class")).toContain("motion-reduce:transition-none");
    expect(container).toBeTruthy();
  });
});

describe("PAP-A-164 canvas micro-interactions", () => {
  it("applies tactile hover/active transitions and claimed pulse on Pin with reduced-motion guards", () => {
    const { rerender } = render(<Pin aria-label="Pin 1" number={1} status="open" />);
    const btn = screen.getByRole("button", { name: "Pin 1" });
    expect(btn.className).toContain("duration-(--motion-fast)");
    expect(btn.className).toContain("hover:scale-110");
    expect(btn.className).toContain("motion-reduce:transition-none");
    expect(btn.className).not.toContain("paprika-pin-claimed");

    rerender(<Pin aria-label="Pin 1" number={1} status="claimed" tone="agent-2" />);
    const claimed = screen.getByRole("button", { name: "Pin 1" });
    expect(claimed.className).toContain("paprika-pin-claimed");
    expect(claimed.className).toContain("motion-reduce:animate-none");
    expect(claimed.style.getPropertyValue("--pin-pulse-color")).toBe("var(--color-agent-2)");
  });

  it("animates handle scale, hot edge, rotate arc, and HintLabel with reduced-motion guards", () => {
    const { container, rerender } = render(
      <>
        <SelectionHandles hot="nw" rotate={{ label: "Rotate" }} />
        <HintLabel x={10} y={20}>
          320 × 180
        </HintLabel>
      </>,
    );
    const nw = container.querySelector('[data-handle="nw"]');
    expect(nw?.className).toContain("bg-transparent");
    expect(nw?.className).toContain("data-hot:bg-select-brand");
    expect(nw?.className).toContain("duration-(--motion-fast)");
    expect(nw?.className).toContain("data-hot:scale-125");
    expect(nw?.className).toContain("motion-reduce:transition-none");

    const edge = container.querySelector('[data-handle-edge="nw"]');
    expect(edge?.className).toContain("paprika-fade-in");
    expect(edge?.className).toContain("motion-reduce:animate-none");

    const hint = screen.getByTestId("handle-hint");
    expect(hint.className).toContain("paprika-fade-in");
    expect(hint.className).toContain("motion-reduce:animate-none");

    rerender(<SelectionHandles hot="rotate" rotate={{ label: "Rotate" }} />);
    const knob = container.querySelector("[data-rotate-handle]");
    expect(knob?.className).toContain("bg-transparent");
    expect(knob?.className).toContain("data-hot:bg-select-brand");
    expect(knob?.className).toContain("data-hot:scale-115");
    expect(knob?.className).toContain("motion-reduce:transition-none");
    const arc = container.querySelector("[data-rotate-arc]");
    expect(arc?.getAttribute("class")).toContain("paprika-fade-in");
    expect(arc?.getAttribute("class")).toContain("motion-reduce:animate-none");
  });
});
