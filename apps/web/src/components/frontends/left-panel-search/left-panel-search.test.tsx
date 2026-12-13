import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CrossPageMatches, LeftPanelSearchBar } from "./left-panel-search";

describe("LeftPanelSearchBar", () => {
  it("renders search input, emits query changes, submits on Enter, and handles Escape cleanly", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    const onSubmitFirstMatch = vi.fn();
    const onEscape = vi.fn();

    const { rerender } = render(
      <LeftPanelSearchBar
        value=""
        onValueChange={onValueChange}
        onSubmitFirstMatch={onSubmitFirstMatch}
        onEscape={onEscape}
      />,
    );

    const input = screen.getByRole("searchbox");
    await user.type(input, "a");
    expect(onValueChange).toHaveBeenCalledWith("a");

    // Pressing Escape when empty calls onEscape (to return focus).
    await user.keyboard("{Escape}");
    expect(onEscape).toHaveBeenCalledTimes(1);

    // Rerender with active value: Enter submits first match, Escape clears without calling onEscape.
    rerender(
      <LeftPanelSearchBar
        value="login"
        onValueChange={onValueChange}
        onSubmitFirstMatch={onSubmitFirstMatch}
        onEscape={onEscape}
      />,
    );
    input.focus();
    await user.keyboard("{Enter}");
    expect(onSubmitFirstMatch).toHaveBeenCalledTimes(1);

    await user.keyboard("{Escape}");
    expect(onValueChange).toHaveBeenLastCalledWith("");
    expect(onEscape).toHaveBeenCalledTimes(1);

    // Clear button clears the query.
    onValueChange.mockClear();
    await user.click(screen.getByRole("button", { name: /clear|limpar/i }));
    expect(onValueChange).toHaveBeenCalledWith("");
  });
});

describe("CrossPageMatches", () => {
  it("renders matching nodes from other pages with page pill and invokes onSelect on click", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <CrossPageMatches
        total={3}
        items={[
          { id: "n1", name: "Card fatura", kind: "frame", pageId: "p2", pageName: "Checkout" },
          { id: "n2", name: "Baixar PDF", kind: "text", pageId: "p3", pageName: "Histórico" },
        ]}
        onSelect={onSelect}
      />,
    );

    expect(screen.getByText("3")).toBeTruthy();
    expect(screen.getByText("+1", { exact: false })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Card fatura/ }));
    expect(onSelect).toHaveBeenCalledWith({
      id: "n1",
      name: "Card fatura",
      kind: "frame",
      pageId: "p2",
      pageName: "Checkout",
    });
  });

  it("renders nothing when items is empty", () => {
    const { container } = render(<CrossPageMatches total={0} items={[]} onSelect={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });
});
