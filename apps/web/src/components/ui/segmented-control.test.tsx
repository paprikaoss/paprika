import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SegmentedControl, SegmentedControlItem } from "./segmented-control";

afterEach(cleanup);

describe("SegmentedControl", () => {
  it("applies symmetrical padding, concentric radius, and full-height items for md and sm sizes", () => {
    const { rerender } = render(
      <SegmentedControl aria-label="Channel" value="stable" onValueChange={vi.fn()}>
        <SegmentedControlItem value="stable">Stable</SegmentedControlItem>
        <SegmentedControlItem value="beta">Beta</SegmentedControlItem>
      </SegmentedControl>,
    );

    const group = screen.getByRole("radiogroup", { name: "Channel" });
    const stable = screen.getByRole("radio", { name: "Stable" });
    expect(group.className).toContain("h-8");
    expect(group.className).toContain("p-0.75");
    expect(group.className).toContain("rounded-lg");
    expect(stable.className).toContain("h-full");

    rerender(
      <SegmentedControl aria-label="Format" size="sm" value="png" onValueChange={vi.fn()}>
        <SegmentedControlItem value="png">PNG</SegmentedControlItem>
        <SegmentedControlItem value="svg">SVG</SegmentedControlItem>
      </SegmentedControl>,
    );

    const smGroup = screen.getByRole("radiogroup", { name: "Format" });
    const png = screen.getByRole("radio", { name: "PNG" });
    expect(smGroup.className).toContain("h-7");
    expect(smGroup.className).toContain("p-0.5");
    expect(smGroup.className).toContain("rounded-md");
    expect(png.className).toContain("h-full");
  });

  it("emits onValueChange when another option is clicked", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <SegmentedControl aria-label="Channel" value="stable" onValueChange={onValueChange}>
        <SegmentedControlItem value="stable">Stable</SegmentedControlItem>
        <SegmentedControlItem value="beta">Beta</SegmentedControlItem>
      </SegmentedControl>,
    );

    await user.click(screen.getByRole("radio", { name: "Beta" }));
    expect(onValueChange).toHaveBeenCalledWith("beta", expect.anything());
  });
});
