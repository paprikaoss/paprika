import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import "@/i18n";
import { FileTabs, type FileSwitcherEntry, type FileTabEntry } from ".";

const sampleTabs: FileTabEntry[] = [
  { id: "ws-1", name: "Landing Page", kind: "workspace" },
  { id: "ws-2", name: "Mobile App", kind: "workspace" },
  { id: "lib-1", name: "UI Kit", kind: "library" },
];

const sampleWorkspaces: FileSwitcherEntry[] = [
  { id: "ws-1", name: "Landing Page", kind: "workspace", open: true },
  { id: "ws-2", name: "Mobile App", kind: "workspace", open: true },
  { id: "ws-3", name: "Marketing Deck", kind: "workspace", open: false },
];

const sampleLibraries: FileSwitcherEntry[] = [
  { id: "lib-1", name: "UI Kit", kind: "library", open: true },
  { id: "lib-2", name: "Brand Tokens", kind: "library", open: false },
];

function renderTabs(overrides: Partial<Parameters<typeof FileTabs>[0]> = {}) {
  const onSelect = vi.fn();
  const onClose = vi.fn();
  const onOpen = vi.fn();
  const onHome = vi.fn();
  const view = render(
    <FileTabs
      tabs={sampleTabs}
      activeId="ws-1"
      workspaces={sampleWorkspaces}
      libraries={sampleLibraries}
      onSelect={onSelect}
      onClose={onClose}
      onOpen={onOpen}
      onHome={onHome}
      {...overrides}
    />,
  );
  return { ...view, onSelect, onClose, onOpen, onHome };
}

describe("FileTabs", () => {
  it("renders open workspace and library tabs, marks the active tab, and selects on click", async () => {
    const user = userEvent.setup();
    const { onSelect, onHome } = renderTabs();

    const landing = screen.getByRole("button", { name: "Landing Page" });
    const mobile = screen.getByRole("button", { name: "Mobile App" });
    const uiKit = screen.getByRole("button", { name: /UI Kit.*Library/ });

    expect(landing).toHaveAttribute("aria-current", "page");
    expect(landing).toHaveAttribute("tabindex", "0");
    expect(mobile).not.toHaveAttribute("aria-current");
    expect(mobile).toHaveAttribute("tabindex", "-1");
    expect(uiKit).toBeInTheDocument();

    await user.click(mobile);
    expect(onSelect).toHaveBeenCalledWith("ws-2");

    await user.click(screen.getByRole("button", { name: "All workspaces" }));
    expect(onHome).toHaveBeenCalledTimes(1);
  });

  it("closes a tab via its close button and moves focus to the next remaining tab", async () => {
    const user = userEvent.setup();
    const { onClose } = renderTabs();

    await user.click(screen.getByRole("button", { name: "Close Landing Page" }));
    expect(onClose).toHaveBeenCalledWith("ws-1");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Mobile App" })).toHaveFocus();
    });
  });

  it("supports keyboard roving navigation, Delete to close, and middle-click to close", async () => {
    const user = userEvent.setup();
    const { onClose } = renderTabs();

    const landing = screen.getByRole("button", { name: "Landing Page" });
    const mobile = screen.getByRole("button", { name: "Mobile App" });
    const uiKit = screen.getByRole("button", { name: /UI Kit.*Library/ });

    landing.focus();
    await user.keyboard("{ArrowRight}");
    expect(mobile).toHaveFocus();

    await user.keyboard("{End}");
    expect(uiKit).toHaveFocus();

    await user.keyboard("{Home}");
    expect(landing).toHaveFocus();

    await user.keyboard("{Delete}");
    expect(onClose).toHaveBeenCalledWith("ws-1");

    fireEvent(mobile, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
    expect(onClose).toHaveBeenCalledWith("ws-2");
  });

  it("opens the quick switcher popover, filters workspaces and libraries, and opens the chosen entry", async () => {
    const user = userEvent.setup();
    const { onOpen, onHome } = renderTabs();

    await user.click(screen.getByTestId("file-tabs-add"));
    const search = await screen.findByRole("searchbox", { name: "Filter workspaces and libraries" });
    expect(screen.getByText("Marketing Deck")).toBeInTheDocument();
    expect(screen.getByText("Brand Tokens")).toBeInTheDocument();

    await user.type(search, "brand");
    expect(screen.queryByText("Marketing Deck")).not.toBeInTheDocument();
    expect(screen.getByText("Brand Tokens")).toBeInTheDocument();

    await user.keyboard("{Enter}");
    expect(onOpen).toHaveBeenCalledWith("lib-2");

    await user.click(screen.getByTestId("file-tabs-add"));
    const browseAll = await screen.findByTestId("file-tabs-browse-all");
    await user.click(browseAll);
    expect(onHome).toHaveBeenCalledTimes(1);
  });

  it("shows empty state when no workspace or library matches the filter", async () => {
    const user = userEvent.setup();
    renderTabs();

    await user.click(screen.getByTestId("file-tabs-add"));
    const search = await screen.findByRole("searchbox", { name: "Filter workspaces and libraries" });
    await user.type(search, "does-not-exist");
    expect(screen.getByText("No matching workspaces or libraries.")).toBeInTheDocument();
  });
});
