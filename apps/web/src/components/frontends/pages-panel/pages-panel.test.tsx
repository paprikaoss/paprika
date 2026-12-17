import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { PagesPanel, type PageEntry, type PageMove, type PagesPanelProps } from "./index";

const renders = vi.hoisted(() => new Map<string, number>());

vi.mock("@/components/ui/page-item", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/ui/page-item")>();
  return {
    ...actual,
    PageItem: (props: Parameters<typeof actual.PageItem>[0]) => {
      renders.set(props.name, (renders.get(props.name) ?? 0) + 1);
      return <actual.PageItem {...props} />;
    },
  };
});

const pages: PageEntry[] = [
  { id: "p1", name: "Cover", agents: 2 },
  { id: "p2", name: "Editor", hasContent: true },
  { id: "p3", name: "Archive" },
];

function setup(props: Partial<PagesPanelProps> = {}) {
  const handlers = { onOpen: vi.fn(), onCreate: vi.fn(), onRename: vi.fn(), onDelete: vi.fn() };
  const view = render(<PagesPanel pages={pages} activePageId="p1" {...handlers} {...props} />);
  return { ...handlers, ...view };
}

const row = (name: string) => screen.getByRole("button", { name }).closest("[role=listitem]") as HTMLElement;
const renameInput = () => screen.getByRole("textbox", { name: "Page name" });

describe("PagesPanel", () => {
  it("the menu of a row renames it or copies its link", async () => {
    const onCopyLink = vi.fn();
    setup({ onCopyLink });
    const user = userEvent.setup();
    await user.pointer({ keys: "[MouseRight]", target: screen.getByRole("button", { name: "Editor" }) });
    const menu = await screen.findByRole("menu", { name: "Page actions" });
    await user.click(within(menu).getByRole("menuitem", { name: /Copy page link/ }));
    expect(onCopyLink).toHaveBeenCalledWith("p2");
    screen.getByRole("button", { name: "Archive" }).focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: /Rename/ }));
    expect(renameInput()).toHaveValue("Archive");
  });

  it("without a link handler, the menu only renames", async () => {
    setup();
    const user = userEvent.setup();
    await user.pointer({ keys: "[MouseRight]", target: screen.getByRole("button", { name: "Cover" }) });
    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByRole("menuitem", { name: /Copy page link/ })).toBeNull();
    expect(within(menu).queryByRole("menuitem", { name: /Move to a new library/ })).toBeNull();
    expect(within(menu).getByRole("menuitem", { name: /Rename/ })).toBeInTheDocument();
  });

  it("the menu moves the page to a new library when the workspace offers it", async () => {
    const onMoveToLibrary = vi.fn();
    setup({ onMoveToLibrary });
    const user = userEvent.setup();
    await user.pointer({ keys: "[MouseRight]", target: screen.getByRole("button", { name: "Editor" }) });
    const menu = await screen.findByRole("menu", { name: "Page actions" });
    await user.click(within(menu).getByRole("menuitem", { name: "Move to a new library…" }));
    expect(onMoveToLibrary).toHaveBeenCalledWith("p2");
  });

  it("a page on its way from the server shows a spinner with a status in place of its agents, and is marked busy", () => {
    setup({ pages: [{ id: "p1", name: "Cover", agents: 2, loading: true }, ...pages.slice(1)] });
    const loading = row("Cover");
    expect(within(loading).getByRole("status", { name: "Loading page Cover" })).toBeInTheDocument();
    expect(loading).toHaveAttribute("aria-busy", "true");
    expect(within(loading).queryByLabelText(/active agents/)).toBeNull();
    expect(row("Editor")).not.toHaveAttribute("aria-busy");
  });

  it("keeps 14 px free on the right of the list for the scroll bar, with the 2 px gap between rows", () => {
    setup();
    const list = screen.getByRole("list", { name: "Pages" });
    expect(list).toHaveClass("pe-3.5", "gap-0.5");
  });

  it("lists the pages under a Pages heading and marks the active one", () => {
    setup();
    expect(screen.getByRole("heading", { level: 2, name: "Pages" })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Cover" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "Editor" })).not.toHaveAttribute("aria-current");
  });

  it("shows the agents active on a page", () => {
    setup({ pages: [{ id: "p1", name: "Cover", agents: 1 }, { id: "p2", name: "Editor", agents: 3 }, { id: "p3", name: "Archive" }] });
    expect(screen.getByRole("img", { name: "1 active agent on this page" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "3 active agents on this page" })).toBeInTheDocument();
    expect(within(row("Archive")).queryByRole("img")).not.toBeInTheDocument();
  });

  it("pins a Design system entry above the pages that opens the page and shows when it is active", async () => {
    const onOpenDs = vi.fn();
    const { rerender } = setup({ designSystem: { active: false, onOpen: onOpenDs } });
    const entry = screen.getByTestId("design-system-entry");
    await userEvent.click(within(entry).getByRole("button", { name: "Design system" }));
    expect(onOpenDs).toHaveBeenCalledTimes(1);
    rerender(<PagesPanel pages={pages} activePageId={null} onOpen={vi.fn()} onCreate={vi.fn()} onRename={vi.fn()} onDelete={vi.fn()} designSystem={{ active: true, onOpen: onOpenDs }} />);
    expect(within(screen.getByTestId("design-system-entry")).getByRole("button", { name: "Design system" })).toHaveAttribute("aria-current", "page");
  });

  it("has no Design system entry when the workspace has none", () => {
    setup();
    expect(screen.queryByTestId("design-system-entry")).toBeNull();
  });

  it("opens a page when it is clicked", async () => {
    const user = userEvent.setup();
    const { onOpen } = setup();
    await user.click(screen.getByRole("button", { name: "Archive" }));
    expect(onOpen).toHaveBeenCalledWith("p3");
  });

  it("asks to create a page with the plus button", async () => {
    const user = userEvent.setup();
    const { onCreate } = setup();
    await user.click(screen.getByRole("button", { name: "New page" }));
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it("renames on double click and confirms with Enter", async () => {
    const user = userEvent.setup();
    const { onRename } = setup();
    await user.dblClick(screen.getByRole("button", { name: "Editor" }));
    expect(renameInput()).toHaveFocus();
    expect(renameInput()).toHaveValue("Editor");
    await user.keyboard("{Control>}a{/Control}Workspace{Enter}");
    expect(onRename).toHaveBeenCalledTimes(1);
    expect(onRename).toHaveBeenCalledWith("p2", "Workspace");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Editor" })).toBeInTheDocument();
  });

  it("starts the rename with F2 on the focused page", async () => {
    const user = userEvent.setup();
    const { onRename } = setup();
    screen.getByRole("button", { name: "Archive" }).focus();
    await user.keyboard("{F2}");
    expect(renameInput()).toHaveValue("Archive");
    await user.keyboard("{End} 2{Enter}");
    expect(onRename).toHaveBeenCalledWith("p3", "Archive 2");
  });

  it("cancels the rename with Escape without emitting anything", async () => {
    const user = userEvent.setup();
    const { onRename } = setup();
    await user.dblClick(screen.getByRole("button", { name: "Editor" }));
    await user.keyboard("Other{Escape}");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(onRename).not.toHaveBeenCalled();
  });

  it("commits the rename when the field loses focus", async () => {
    const user = userEvent.setup();
    const { onRename } = setup();
    await user.dblClick(screen.getByRole("button", { name: "Editor" }));
    await user.keyboard("{Control>}a{/Control}Blurred");
    await user.click(document.body);
    expect(onRename).toHaveBeenCalledOnce();
    expect(onRename).toHaveBeenCalledWith("p2", "Blurred");
  });

  it("does not emit a rename for an empty or unchanged name", async () => {
    const user = userEvent.setup();
    const { onRename } = setup();
    await user.dblClick(screen.getByRole("button", { name: "Editor" }));
    await user.keyboard("{Enter}");
    await user.dblClick(screen.getByRole("button", { name: "Editor" }));
    await user.keyboard("{Control>}a{/Control}   {Enter}");
    expect(onRename).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("trims the new name", async () => {
    const user = userEvent.setup();
    const { onRename } = setup();
    await user.dblClick(screen.getByRole("button", { name: "Editor" }));
    await user.keyboard("{Control>}a{/Control}  Spaced  {Enter}");
    expect(onRename).toHaveBeenCalledWith("p2", "Spaced");
  });

  it("deletes a page without content right away", async () => {
    const user = userEvent.setup();
    const { onDelete } = setup();
    await user.click(screen.getByRole("button", { name: "Delete page Archive" }));
    expect(onDelete).toHaveBeenCalledWith("p3");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("asks for confirmation before deleting a page with content", async () => {
    const user = userEvent.setup();
    const { onDelete } = setup();
    await user.click(screen.getByRole("button", { name: "Delete page Editor" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveAccessibleName("Delete page “Editor”?");
    expect(onDelete).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(onDelete).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Delete page Editor" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete page" }));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith("p2");
  });

  it("does not offer deleting the only page", () => {
    setup({ pages: [{ id: "p1", name: "Cover" }] });
    expect(screen.queryByRole("button", { name: /Delete page/ })).not.toBeInTheDocument();
  });

  it("shows an empty message and still allows creating a page", async () => {
    const user = userEvent.setup();
    const { onCreate } = setup({ pages: [], activePageId: null });
    expect(screen.getByText("No pages yet.")).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "New page" }));
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it("keeps the renaming page of each instance apart", async () => {
    const user = userEvent.setup();
    render(
      <>
        <section aria-label="a">
          <PagesPanel pages={pages} onOpen={vi.fn()} onCreate={vi.fn()} onRename={vi.fn()} onDelete={vi.fn()} />
        </section>
        <section aria-label="b">
          <PagesPanel pages={pages} onOpen={vi.fn()} onCreate={vi.fn()} onRename={vi.fn()} onDelete={vi.fn()} />
        </section>
      </>,
    );
    await user.dblClick(within(screen.getByRole("region", { name: "a" })).getByRole("button", { name: "Editor" }));
    expect(within(screen.getByRole("region", { name: "a" })).getByRole("textbox")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "b" })).queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("re-renders only the rows whose renaming flag changes", async () => {
    const user = userEvent.setup();
    setup();
    renders.clear();
    await user.dblClick(screen.getByRole("button", { name: "Editor" }));
    expect(renders.get("Editor")).toBeGreaterThan(0);
    expect(renders.get("Cover") ?? 0).toBe(0);
    expect(renders.get("Archive") ?? 0).toBe(0);
  });

  describe("focus", () => {
    function Owner({ initial = pages, ...rest }: { initial?: PageEntry[] } & Partial<PagesPanelProps>) {
      const [list, setList] = useState(initial);
      return (
        <PagesPanel
          pages={list}
          activePageId="p1"
          onOpen={vi.fn()}
          onCreate={vi.fn()}
          onRename={(id, name) => setList((current) => current.map((page) => (page.id === id ? { ...page, name } : page)))}
          onDelete={(id) => setList((current) => current.filter((page) => page.id !== id))}
          {...rest}
        />
      );
    }

    it("returns to the page button after confirming a rename with Enter", async () => {
      const user = userEvent.setup();
      render(<Owner />);
      await user.dblClick(screen.getByRole("button", { name: "Editor" }));
      await user.keyboard("{Control>}a{/Control}Workspace{Enter}");
      expect(screen.getByRole("button", { name: "Workspace" })).toHaveFocus();
    });

    it("returns to the page button after cancelling a rename with Escape", async () => {
      const user = userEvent.setup();
      render(<Owner />);
      screen.getByRole("button", { name: "Archive" }).focus();
      await user.keyboard("{F2}x{Escape}");
      expect(screen.getByRole("button", { name: "Archive" })).toHaveFocus();
    });

    it("does not take the focus back when the rename ends by clicking elsewhere", async () => {
      const user = userEvent.setup();
      render(
        <>
          <Owner />
          <button>elsewhere</button>
        </>,
      );
      await user.dblClick(screen.getByRole("button", { name: "Editor" }));
      await user.click(screen.getByRole("button", { name: "elsewhere" }));
      expect(screen.getByRole("button", { name: "elsewhere" })).toHaveFocus();
    });

    it("moves to the next page after deleting one right away", async () => {
      const user = userEvent.setup();
      render(<Owner />);
      await user.click(screen.getByRole("button", { name: "Delete page Archive" }));
      expect(screen.getByRole("button", { name: "Editor" })).toHaveFocus();
    });

    it("moves to the neighbour after confirming the deletion in the dialog", async () => {
      const user = userEvent.setup();
      render(<Owner />);
      await user.click(screen.getByRole("button", { name: "Delete page Editor" }));
      await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete page" }));
      await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      expect(screen.getByRole("button", { name: "Archive" })).toHaveFocus();
    });

    it("goes to the new page button when the list ends up empty", async () => {
      const user = userEvent.setup();
      const handlers = { onOpen: vi.fn(), onCreate: vi.fn(), onRename: vi.fn(), onDelete: vi.fn() };
      const two = [{ id: "a", name: "A" }, { id: "b", name: "B" }];
      const { rerender } = render(<PagesPanel pages={two} {...handlers} />);
      await user.click(screen.getByRole("button", { name: "Delete page B" }));
      rerender(<PagesPanel pages={[]} {...handlers} />);
      expect(screen.getByRole("button", { name: "New page" })).toHaveFocus();
    });

    it("leaves the focus alone when the owner does not remove the page", async () => {
      const user = userEvent.setup();
      const { onDelete } = setup();
      await user.click(screen.getByRole("button", { name: "Delete page Archive" }));
      expect(onDelete).toHaveBeenCalledWith("p3");
      expect(screen.getByRole("button", { name: "Delete page Archive" })).toHaveFocus();
    });
  });

  describe("section", () => {
    const sectionButton = () => screen.getByRole("button", { name: "Pages" });

    it("collapses and expands the list from the header, keeping the new page button", async () => {
      const user = userEvent.setup();
      setup();
      expect(sectionButton()).toHaveAttribute("aria-expanded", "true");
      await user.click(sectionButton());
      expect(sectionButton()).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("button", { name: "Cover" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "New page" })).toBeInTheDocument();
      await user.click(sectionButton());
      expect(screen.getByRole("button", { name: "Cover" })).toBeInTheDocument();
    });

    it("starts closed with defaultOpen false and reports changes", async () => {
      const user = userEvent.setup();
      const onOpenChange = vi.fn();
      setup({ defaultOpen: false, onOpenChange });
      expect(sectionButton()).toHaveAttribute("aria-expanded", "false");
      await user.click(sectionButton());
      expect(onOpenChange).toHaveBeenCalledWith(true);
    });

    it("persists the choice under its storage key and restores it", async () => {
      const user = userEvent.setup();
      const { unmount } = setup({ storageKey: "pages.open" });
      await user.click(sectionButton());
      expect(window.localStorage.getItem("paprika.pages.open")).toBe("0");
      unmount();
      setup({ storageKey: "pages.open" });
      expect(sectionButton()).toHaveAttribute("aria-expanded", "false");
    });

    it("follows the owner and never persists when controlled", async () => {
      const user = userEvent.setup();
      const onOpenChange = vi.fn();
      setup({ open: true, storageKey: "pages.open", onOpenChange });
      await user.click(sectionButton());
      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(sectionButton()).toHaveAttribute("aria-expanded", "true");
      expect(window.localStorage.getItem("paprika.pages.open")).toBeNull();
    });
  });

  it("drops a rename whose page disappeared", async () => {
    const user = userEvent.setup();
    const { rerender } = setup();
    await user.dblClick(screen.getByRole("button", { name: "Editor" }));
    expect(renameInput()).toBeInTheDocument();
    rerender(<PagesPanel pages={pages.filter((page) => page.id !== "p2")} onOpen={vi.fn()} onCreate={vi.fn()} onRename={vi.fn()} onDelete={vi.fn()} />);
    rerender(<PagesPanel pages={pages} onOpen={vi.fn()} onCreate={vi.fn()} onRename={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("renders in pt-BR with the plural of agents", async () => {
    await i18n.changeLanguage("pt-BR");
    try {
      setup({ pages: [{ id: "p1", name: "Capa", agents: 1 }, { id: "p2", name: "Editor", agents: 3 }] });
      expect(screen.getByRole("heading", { level: 2, name: "Páginas" })).toBeInTheDocument();
      expect(screen.getByRole("img", { name: "1 agente ativo nesta página" })).toBeInTheDocument();
      expect(screen.getByRole("img", { name: "3 agentes ativos nesta página" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Nova página" })).toBeInTheDocument();
    } finally {
      await i18n.changeLanguage("en");
    }
  });

  it("mirrors the layout in right-to-left with logical classes", () => {
    render(
      <div dir="rtl">
        <PagesPanel pages={pages} activePageId="p1" onOpen={vi.fn()} onCreate={vi.fn()} onRename={vi.fn()} onDelete={vi.fn()} />
      </div>,
    );
    const list = screen.getByRole("list");
    expect(list).toHaveClass("ps-2", "pe-3.5");
    expect(list.className).not.toMatch(/(^|\s)(pl|pr)-/);
    expect(screen.getByRole("button", { name: "Cover" }).closest("[role=listitem]")).toHaveClass("ps-3", "pe-2");
  });

  it("renders on the server", () => {
    const html = renderToString(<PagesPanel pages={pages} onOpen={vi.fn()} onCreate={vi.fn()} onRename={vi.fn()} onDelete={vi.fn()} />);
    expect(html).toContain("Cover");
  });

  describe("reordering", () => {
    const originalElementFromPoint = document.elementFromPoint;
    const originalElementsFromPoint = document.elementsFromPoint;

    afterEach(() => {
      document.elementFromPoint = originalElementFromPoint;
      document.elementsFromPoint = originalElementsFromPoint;
      vi.restoreAllMocks();
    });

    const pointAt = (el: HTMLElement) => {
      document.elementFromPoint = vi.fn(() => el);
      document.elementsFromPoint = vi.fn(() => [el]);
    };

    function applyMove(list: readonly PageEntry[], move: PageMove): PageEntry[] {
      const moving = list.find((p) => p.id === move.id);
      if (!moving) return [...list];
      const rest = list.filter((p) => p.id !== move.id);
      const targetIndex = rest.findIndex((p) => p.id === move.targetId);
      if (targetIndex < 0) return [...list];
      const at = move.position === "before" ? targetIndex : targetIndex + 1;
      rest.splice(at, 0, moving);
      return rest;
    }

    function ReorderOwner({ initial = pages }: { initial?: PageEntry[] }) {
      const [list, setList] = useState(initial);
      return (
        <PagesPanel
          pages={list}
          activePageId="p1"
          onOpen={vi.fn()}
          onCreate={vi.fn()}
          onRename={vi.fn()}
          onDelete={vi.fn()}
          onReorder={(move) => setList((prev) => applyMove(prev, move))}
        />
      );
    }

    const frame = (el: HTMLElement, index: number) => {
      const top = index * 28;
      vi.spyOn(el, "getBoundingClientRect").mockReturnValue({ top, bottom: top + 28, left: 0, right: 200, width: 200, height: 28, x: 0, y: top, toJSON: () => ({}) });
    };

    async function dragPage(from: string, to: string, fraction: number, finish: "up" | "escape" = "up") {
      const source = row(from);
      const target = row(to);
      screen.getAllByRole("listitem").forEach((el, index) => frame(el as HTMLElement, index));
      const targetBox = target.getBoundingClientRect();
      const y = targetBox.top + targetBox.height * fraction;
      source.setPointerCapture = vi.fn();
      source.releasePointerCapture = vi.fn();
      pointAt(target);
      const button = within(source).getByRole("button", { name: from });
      fireEvent.pointerDown(button, { pointerId: 1, isPrimary: true, button: 0, clientX: 40, clientY: 10, pointerType: "mouse" });
      await act(async () => {
        fireEvent.pointerMove(source, { pointerId: 1, isPrimary: true, clientX: 60, clientY: y, pointerType: "mouse", buttons: 1 });
        await new Promise((resolve) => setTimeout(resolve, 40));
      });
      if (finish === "escape") fireEvent.keyDown(document, { key: "Escape" });
      else fireEvent.pointerUp(source, { pointerId: 1, isPrimary: true, clientX: 60, clientY: y, pointerType: "mouse" });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }

    it("reorders pages with Alt+ArrowUp / Alt+ArrowDown and keeps focus on the moved page", async () => {
      const user = userEvent.setup();
      render(<ReorderOwner />);
      screen.getByRole("button", { name: "Archive" }).focus();
      await user.keyboard("{Alt>}{ArrowUp}{/Alt}");
      expect(screen.getAllByRole("listitem").map((el) => el.getAttribute("data-page-id"))).toEqual(["p1", "p3", "p2"]);
      expect(screen.getByRole("button", { name: "Archive" })).toHaveFocus();
      await user.keyboard("{Alt>}{ArrowUp}{/Alt}");
      expect(screen.getAllByRole("listitem").map((el) => el.getAttribute("data-page-id"))).toEqual(["p3", "p1", "p2"]);
      expect(screen.getByRole("button", { name: "Archive" })).toHaveFocus();
      // At the top bound, Alt+ArrowUp is a no-op.
      await user.keyboard("{Alt>}{ArrowUp}{/Alt}");
      expect(screen.getAllByRole("listitem").map((el) => el.getAttribute("data-page-id"))).toEqual(["p3", "p1", "p2"]);
      await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
      expect(screen.getAllByRole("listitem").map((el) => el.getAttribute("data-page-id"))).toEqual(["p1", "p3", "p2"]);
      expect(screen.getByRole("button", { name: "Archive" })).toHaveFocus();
    });

    it("offers Move up and Move down in the context menu, disabled at the ends", async () => {
      const user = userEvent.setup();
      render(<ReorderOwner />);
      await user.pointer({ keys: "[MouseRight]", target: screen.getByRole("button", { name: "Cover" }) });
      let menu = await screen.findByRole("menu", { name: "Page actions" });
      expect(within(menu).getByRole("menuitem", { name: /Move up/ })).toHaveAttribute("aria-disabled", "true");
      await user.click(within(menu).getByRole("menuitem", { name: /Move down/ }));
      expect(screen.getAllByRole("listitem").map((el) => el.getAttribute("data-page-id"))).toEqual(["p2", "p1", "p3"]);
      expect(screen.getByRole("button", { name: "Cover" })).toHaveFocus();

      await user.pointer({ keys: "[MouseRight]", target: screen.getByRole("button", { name: "Archive" }) });
      menu = await screen.findByRole("menu", { name: "Page actions" });
      expect(within(menu).getByRole("menuitem", { name: /Move down/ })).toHaveAttribute("aria-disabled", "true");
      await user.click(within(menu).getByRole("menuitem", { name: /Move up/ }));
      expect(screen.getAllByRole("listitem").map((el) => el.getAttribute("data-page-id"))).toEqual(["p2", "p3", "p1"]);
      expect(screen.getByRole("button", { name: "Archive" })).toHaveFocus();
    });

    it("omits Move up/down and ignores Alt+arrows when onReorder is absent or only one page exists", async () => {
      const user = userEvent.setup();
      const onReorder = vi.fn();
      const { rerender } = setup();
      screen.getByRole("button", { name: "Archive" }).focus();
      await user.keyboard("{Alt>}{ArrowUp}{/Alt}");
      await user.pointer({ keys: "[MouseRight]", target: screen.getByRole("button", { name: "Archive" }) });
      let menu = await screen.findByRole("menu");
      expect(within(menu).queryByRole("menuitem", { name: /Move up/ })).toBeNull();
      await user.keyboard("{Escape}");

      rerender(<PagesPanel pages={[pages[0]!]} activePageId="p1" onOpen={vi.fn()} onCreate={vi.fn()} onRename={vi.fn()} onDelete={vi.fn()} onReorder={onReorder} />);
      screen.getByRole("button", { name: "Cover" }).focus();
      await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
      expect(onReorder).not.toHaveBeenCalled();
      await user.pointer({ keys: "[MouseRight]", target: screen.getByRole("button", { name: "Cover" }) });
      menu = await screen.findByRole("menu");
      expect(within(menu).queryByRole("menuitem", { name: /Move up/ })).toBeNull();
    });

    it("drags a page before or after another page, suppresses click, and cancels on Escape", async () => {
      const onReorder = vi.fn();
      const { onOpen } = setup({ onReorder });
      await dragPage("Cover", "Archive", 0.9);
      expect(onReorder).toHaveBeenLastCalledWith({ id: "p1", targetId: "p3", position: "after" });
      expect(onOpen).not.toHaveBeenCalled();

      await dragPage("Archive", "Cover", 0.1);
      expect(onReorder).toHaveBeenLastCalledWith({ id: "p3", targetId: "p1", position: "before" });

      // Canceling with Escape emits nothing.
      onReorder.mockClear();
      await dragPage("Cover", "Archive", 0.9, "escape");
      expect(onReorder).not.toHaveBeenCalled();

      // Dropping onto an adjacent no-op position emits nothing.
      await dragPage("Cover", "Editor", 0.1);
      expect(onReorder).not.toHaveBeenCalled();
    });

    it("re-renders only the dragged row on drag start and never during pointer moves", async () => {
      const onReorder = vi.fn();
      setup({ onReorder });
      const source = row("Cover");
      const target = row("Archive");
      screen.getAllByRole("listitem").forEach((el, index) => frame(el as HTMLElement, index));
      source.setPointerCapture = vi.fn();
      source.releasePointerCapture = vi.fn();
      pointAt(target);

      renders.clear();
      fireEvent.pointerDown(within(source).getByRole("button", { name: "Cover" }), { pointerId: 1, isPrimary: true, button: 0, clientX: 40, clientY: 10, pointerType: "mouse" });
      await act(async () => {
        fireEvent.pointerMove(source, { pointerId: 1, isPrimary: true, clientX: 60, clientY: 75, pointerType: "mouse", buttons: 1 });
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      const afterStart = renders.get("Cover") ?? 0;
      expect(afterStart).toBeGreaterThan(0);
      expect(renders.get("Editor") ?? 0).toBe(0);
      expect(renders.get("Archive") ?? 0).toBe(0);

      await act(async () => {
        fireEvent.pointerMove(source, { pointerId: 1, isPrimary: true, clientX: 62, clientY: 80, pointerType: "mouse", buttons: 1 });
        fireEvent.pointerMove(source, { pointerId: 1, isPrimary: true, clientX: 64, clientY: 82, pointerType: "mouse", buttons: 1 });
      });
      expect(renders.get("Cover")).toBe(afterStart);
      expect(renders.get("Editor") ?? 0).toBe(0);
      expect(renders.get("Archive") ?? 0).toBe(0);

      fireEvent.pointerUp(source, { pointerId: 1, isPrimary: true, clientX: 64, clientY: 82, pointerType: "mouse" });
    });

    it("never starts a drag from the delete button or from the pinned Design system entry", async () => {
      const onReorder = vi.fn();
      setup({ onReorder, designSystem: { active: false, onOpen: vi.fn() } });
      const delBtn = screen.getByRole("button", { name: "Delete page Archive" });
      fireEvent.pointerDown(delBtn, { pointerId: 1, isPrimary: true, button: 0, clientX: 180, clientY: 70 });
      fireEvent.pointerMove(delBtn, { pointerId: 1, isPrimary: true, clientX: 180, clientY: 10, buttons: 1 });
      fireEvent.pointerUp(delBtn, { pointerId: 1, isPrimary: true, clientX: 180, clientY: 10 });
      expect(onReorder).not.toHaveBeenCalled();

      const dsBtn = within(screen.getByTestId("design-system-entry")).getByRole("button", { name: "Design system" });
      fireEvent.pointerDown(dsBtn, { pointerId: 1, isPrimary: true, button: 0, clientX: 40, clientY: 10 });
      fireEvent.pointerMove(dsBtn, { pointerId: 1, isPrimary: true, clientX: 40, clientY: 90, buttons: 1 });
      fireEvent.pointerUp(dsBtn, { pointerId: 1, isPrimary: true, clientX: 40, clientY: 90 });
      expect(onReorder).not.toHaveBeenCalled();
    });
  });
});
