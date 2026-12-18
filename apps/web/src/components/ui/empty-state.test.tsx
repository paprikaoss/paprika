import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EmptyIllustration, type EmptyIllustrationKind } from "./empty-illustration";
import { EmptyState } from "./empty-state";

describe("EmptyState", () => {
  it("expands to full width with status role and omits optional description and CTA when not provided", () => {
    render(<EmptyState illustration={<EmptyIllustration kind="favorites" />} title="No favorites yet." />);
    const box = screen.getByRole("status");
    expect(box).toHaveAttribute("data-empty-state", "");
    expect(box).toHaveAttribute("data-size", "md");
    expect(box.className).toContain("w-full");
    expect(box).toHaveTextContent("No favorites yet.");
    expect(box.querySelector("svg[data-kind=favorites]")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("supports the compact sm size, description, and CTA action", () => {
    render(
      <EmptyState
        size="sm"
        illustration={<EmptyIllustration kind="empty" scale={0.6} />}
        title="Nothing here"
        description="Items appear once added."
        action={<button type="button">Add item</button>}
      />,
    );
    const box = screen.getByRole("status");
    expect(box).toHaveAttribute("data-size", "sm");
    expect(box.className).toContain("w-full");
    expect(box).toHaveTextContent("Items appear once added.");
    expect(screen.getByRole("button", { name: "Add item" })).toBeInTheDocument();
  });

  it.each<EmptyIllustrationKind>(["first-use", "all-done", "no-results", "offline", "favorites", "recent", "archived", "empty"])(
    "renders the %s illustration kind",
    (kind) => {
      const { container } = render(<EmptyIllustration kind={kind} />);
      expect(container.querySelector(`svg[data-kind="${kind}"]`)).toBeInTheDocument();
    },
  );
});
