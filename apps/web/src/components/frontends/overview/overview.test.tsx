import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { filterWorkspaces, Overview, relativeTime, type OverviewProps, type WorkspaceEntry } from "./index";

const NOW = Date.UTC(2026, 10, 26, 12, 0, 0);

const workspaces: WorkspaceEntry[] = [
  { id: "w1", name: "App redesign", nodes: 1204, updatedAt: NOW - 10_000, active: true, projectId: "p1" },
  { id: "w2", name: "Site and docs", nodes: 1, updatedAt: NOW - 48 * 60_000, projectId: "p1" },
  { id: "w3", name: "Flow drafts", nodes: 86, updatedAt: NOW - 86_400_000, cover: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" },
  { id: "w4", name: "Old brand", nodes: 412, updatedAt: NOW - 40 * 86_400_000, archived: true },
];
const projects = [
  { id: "p1", name: "North studio" },
  { id: "p2", name: "Personal" },
];

function handlers() {
  return {
    onOpen: vi.fn(),
    onCreate: vi.fn<OverviewProps["onCreate"]>(),
    onRename: vi.fn<OverviewProps["onRename"]>(),
    onDelete: vi.fn<OverviewProps["onDelete"]>(),
    onArchive: vi.fn<OverviewProps["onArchive"]>(),
    onRestore: vi.fn<OverviewProps["onRestore"]>(),
    onChangeCover: vi.fn<OverviewProps["onChangeCover"]>(),
    onMoveToProject: vi.fn<OverviewProps["onMoveToProject"]>(),
  };
}

function setup(props: Partial<OverviewProps> = {}) {
  const h = handlers();
  const view = render(<Overview workspaces={workspaces} projects={projects} now={NOW} {...h} {...props} />);
  return { ...h, ...view };
}

const card = (id: string) => document.querySelector(`li[data-workspace-id="${id}"]`) as HTMLElement;
const openButton = (name: string) => screen.getByRole("button", { name });
const openMenu = async (user: ReturnType<typeof userEvent.setup>, id: string) => {
  await user.click(within(card(id)).getByRole("button", { name: "More actions" }));
};

const emptyFailures: [string, () => unknown][] = [["an empty message", () => new Error("")], ["no error value", () => undefined]];

describe("Overview", () => {
  it("lists the active workspaces with name, meta and the active badge, and hides archived ones", () => {
    setup();
    expect(screen.getByRole("heading", { level: 1, name: "Workspaces" })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem").filter((item) => item.hasAttribute("data-workspace-id"))).toHaveLength(3);
    expect(screen.queryByText("Old brand", { selector: "button" })).not.toBeInTheDocument();
    expect(within(card("w1")).getByText("1,204 nodes · now")).toBeInTheDocument();
    expect(within(card("w2")).getByText(/^1 node · /)).toBeInTheDocument();
    expect(within(card("w1")).getByText("active")).toBeInTheDocument();
    expect(within(card("w3")).queryByText("active")).not.toBeInTheDocument();
    expect(screen.getByText(/^3 workspaces\./)).toBeInTheDocument();
  });

  it("uses the cover image, a custom preview or the initial", () => {
    setup({ renderPreview: (w) => (w.id === "w2" ? <svg data-testid="live" /> : null) });
    expect(card("w3").querySelector("img")).toHaveAttribute("src", expect.stringContaining("data:image/gif"));
    expect(within(card("w2")).getByTestId("live")).toBeInTheDocument();
    expect(within(card("w1")).getByText("A")).toBeInTheDocument();
  });

  it("opens a workspace with a click, Enter and Space", async () => {
    const user = userEvent.setup();
    const { onOpen } = setup();
    await user.click(openButton("Site and docs"));
    expect(onOpen).toHaveBeenLastCalledWith("w2");
    openButton("Flow drafts").focus();
    await user.keyboard("{Enter}");
    expect(onOpen).toHaveBeenLastCalledWith("w3");
    await user.keyboard(" ");
    expect(onOpen).toHaveBeenCalledTimes(3);
  });

  it("opens from the card menu", async () => {
    const user = userEvent.setup();
    const { onOpen } = setup();
    await openMenu(user, "w2");
    await user.click(screen.getByRole("menuitem", { name: /^Open/ }));
    expect(onOpen).toHaveBeenCalledWith("w2");
  });

  describe("create", () => {
    it("opens the inline form, creates with the typed name and returns focus to the button", async () => {
      const user = userEvent.setup();
      const { onCreate } = setup();
      await user.click(screen.getByRole("button", { name: "New workspace" }));
      const input = screen.getByRole("textbox", { name: "Workspace name" });
      expect(input).toHaveFocus();
      await user.keyboard("Brand book{Enter}");
      expect(onCreate).toHaveBeenCalledWith("Brand book");
      await waitFor(() => expect(screen.queryByRole("textbox", { name: "Workspace name" })).not.toBeInTheDocument());
      expect(screen.getByRole("button", { name: "New workspace" })).toHaveFocus();
    });

    it("falls back to the untitled name when blank", async () => {
      const user = userEvent.setup();
      const { onCreate } = setup();
      await user.click(screen.getByRole("button", { name: "New workspace" }));
      await user.click(screen.getByRole("button", { name: "Create" }));
      expect(onCreate).toHaveBeenCalledWith("Untitled workspace");
    });

    it("cancels with Escape and with the button without calling the owner", async () => {
      const user = userEvent.setup();
      const { onCreate } = setup();
      await user.click(screen.getByRole("button", { name: "New workspace" }));
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("textbox", { name: "Workspace name" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "New workspace" })).toHaveFocus();
      await user.click(screen.getByRole("button", { name: "New workspace" }));
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(onCreate).not.toHaveBeenCalled();
    });

    it("keeps the form pending while the promise runs and shows the failure when it rejects", async () => {
      const user = userEvent.setup();
      let reject: (reason: Error) => void = () => {};
      const onCreate = vi.fn(() => new Promise<void>((_, r) => (reject = r)));
      setup({ onCreate });
      await user.click(screen.getByRole("button", { name: "New workspace" }));
      await user.keyboard("x{Enter}");
      expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
      await user.keyboard("{Enter}");
      expect(onCreate).toHaveBeenCalledTimes(1);
      await act(async () => reject(new Error("server is down")));
      expect(screen.getByRole("alert")).toHaveTextContent("Could not create the workspace: server is down");
      expect(screen.getByRole("textbox", { name: "Workspace name" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Create" })).toBeEnabled();
    });
  });

  describe("rename", () => {
    it("renames with F2 on the focused card and returns focus", async () => {
      const user = userEvent.setup();
      const { onRename } = setup();
      openButton("Site and docs").focus();
      await user.keyboard("{F2}");
      const input = screen.getByRole("textbox", { name: "New workspace name" });
      expect(input).toHaveFocus();
      expect(input).toHaveValue("Site and docs");
      await user.keyboard("{Control>}a{/Control}Landing{Enter}");
      expect(onRename).toHaveBeenCalledTimes(1);
      expect(onRename).toHaveBeenCalledWith("w2", "Landing");
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      expect(openButton("Site and docs")).toHaveFocus();
    });

    it("committing the name with Enter does not also open the workspace", async () => {
      const user = userEvent.setup();
      const { onRename, onOpen } = setup();
      openButton("Site and docs").focus();
      await user.keyboard("{F2}");
      await user.keyboard("{Control>}a{/Control}Landing{Enter}");
      expect(onRename).toHaveBeenCalledWith("w2", "Landing");
      expect(onOpen).not.toHaveBeenCalled();
    });

    it("renames from the menu and cancels with Escape", async () => {
      const user = userEvent.setup();
      const { onRename } = setup();
      await openMenu(user, "w3");
      await user.click(screen.getByRole("menuitem", { name: /^Rename/ }));
      expect(screen.getByRole("textbox", { name: "New workspace name" })).toHaveFocus();
      await user.keyboard("zzz{Escape}");
      expect(onRename).not.toHaveBeenCalled();
      expect(openButton("Flow drafts")).toHaveFocus();
    });

    it("does not call the owner for an unchanged or blank name and reports a failure", async () => {
      const user = userEvent.setup();
      const onRename = vi.fn(() => Promise.reject(new Error("name taken")));
      setup({ onRename });
      openButton("Flow drafts").focus();
      await user.keyboard("{F2}{Enter}");
      expect(onRename).not.toHaveBeenCalled();
      await user.keyboard("{F2}{Control>}a{/Control}Other{Enter}");
      expect(onRename).toHaveBeenCalledWith("w3", "Other");
      expect(await screen.findByRole("alert")).toHaveTextContent("Could not rename the workspace: name taken");
    });

    it.each(emptyFailures)("shows the generic text when the failure has %s", async (_, make) => {
      const user = userEvent.setup();
      setup({ onRename: vi.fn(() => Promise.reject(make())) });
      openButton("Flow drafts").focus();
      await user.keyboard("{F2}{Control>}a{/Control}Other{Enter}");
      expect(await screen.findByRole("alert")).toHaveTextContent("Could not rename the workspace: Unknown error");
    });
  });

  describe("delete", () => {
    it("asks for the typed name, enables the button only when it matches and calls the owner", async () => {
      const user = userEvent.setup();
      const { onDelete } = setup();
      await openMenu(user, "w2");
      await user.click(screen.getByRole("menuitem", { name: /^Delete/ }));
      const dialog = screen.getByRole("alertdialog", { name: "Delete “Site and docs”?" });
      expect(within(dialog).getByText("1 node and the undo history will be erased. This cannot be undone.")).toBeInTheDocument();
      const confirm = within(dialog).getByRole("button", { name: "Delete workspace" });
      expect(confirm).toBeDisabled();
      expect(within(dialog).getByRole("textbox")).toHaveFocus();
      await user.type(within(dialog).getByRole("textbox", { name: "Type “Site and docs” to confirm" }), "Site and doc");
      expect(confirm).toBeDisabled();
      await user.type(within(dialog).getByRole("textbox"), "s");
      expect(confirm).toBeEnabled();
      await user.click(confirm);
      expect(onDelete).toHaveBeenCalledWith("w2");
    });

    it("asks with the Delete key and Cancel does nothing and returns focus to the card", async () => {
      const user = userEvent.setup();
      const { onDelete } = setup();
      openButton("Flow drafts").focus();
      await user.keyboard("{Delete}");
      const dialog = screen.getByRole("alertdialog");
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
      expect(onDelete).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      expect(openButton("Flow drafts")).toHaveFocus();
    });

    it("skips the typed name when the prop says so", async () => {
      const user = userEvent.setup();
      const { onDelete } = setup({ confirmDeleteByName: false });
      openButton("Flow drafts").focus();
      await user.keyboard("{Delete}");
      expect(within(screen.getByRole("alertdialog")).queryByRole("textbox")).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Delete workspace" }));
      expect(onDelete).toHaveBeenCalledWith("w3");
    });

    it("moves focus to the neighbour when the workspace goes away", async () => {
      const user = userEvent.setup();
      function Owner() {
        const [list, setList] = useState(workspaces);
        return <Overview workspaces={list} projects={projects} now={NOW} {...handlers()} confirmDeleteByName={false} onDelete={(id) => setList((l) => l.filter((w) => w.id !== id))} />;
      }
      render(<Owner />);
      openButton("Site and docs").focus();
      await user.keyboard("{Delete}");
      await user.click(screen.getByRole("button", { name: "Delete workspace" }));
      await waitFor(() => expect(screen.queryByText("Site and docs")).not.toBeInTheDocument());
      await waitFor(() => expect(openButton("Flow drafts")).toHaveFocus());
    });

    it("focuses the new workspace button when the last card is deleted and reports failures", async () => {
      const user = userEvent.setup();
      const onDelete = vi.fn(() => Promise.reject(new Error("locked")));
      setup({ confirmDeleteByName: false, onDelete });
      openButton("Flow drafts").focus();
      await user.keyboard("{Delete}");
      await user.click(screen.getByRole("button", { name: "Delete workspace" }));
      expect(await screen.findByText("Could not delete the workspace: locked")).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    });

    it("blocks delete and archive when the entry says so", async () => {
      const user = userEvent.setup();
      const { onDelete } = setup({ workspaces: [{ ...workspaces[0]!, canDelete: false, canArchive: false }] });
      openButton("App redesign").focus();
      await user.keyboard("{Delete}");
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      await openMenu(user, "w1");
      expect(screen.getByRole("menuitem", { name: /^Delete/ })).toHaveAttribute("aria-disabled", "true");
      expect(screen.getByRole("menuitem", { name: "Archive" })).toHaveAttribute("aria-disabled", "true");
      expect(onDelete).not.toHaveBeenCalled();
    });
  });

  describe("menu actions", () => {
    it("archives and restores", async () => {
      const user = userEvent.setup();
      const { onArchive, onRestore } = setup({ view: { kind: "workspaces" } });
      await openMenu(user, "w2");
      await user.click(screen.getByRole("menuitem", { name: "Archive" }));
      expect(onArchive).toHaveBeenCalledWith("w2");
      cleanupAll();
      const second = setup({ view: { kind: "archived" } });
      expect(within(card("w4")).getByText("archived")).toBeInTheDocument();
      await openMenu(user, "w4");
      await user.click(screen.getByRole("menuitem", { name: "Restore" }));
      expect(second.onRestore).toHaveBeenCalledWith("w4");
      expect(onRestore).not.toHaveBeenCalled();
    });

    it("moves to a project through the submenu, offers undo, and moves back to none (PAP-A-098)", async () => {
      const user = userEvent.setup();
      const { onMoveToProject } = setup();
      await openMenu(user, "w2");
      await user.click(screen.getByRole("menuitem", { name: "Move to project" }));
      expect(await screen.findByRole("menuitemradio", { name: "North studio" })).toBeChecked();
      await user.click(screen.getByRole("menuitemradio", { name: "Personal" }));
      expect(onMoveToProject).toHaveBeenLastCalledWith("w2", "p2");

      // Undo notice restores the previous project
      const notice = await screen.findByRole("status");
      expect(notice).toHaveTextContent("Moved “Site and docs” to “Personal”.");
      await user.click(within(notice).getByRole("button", { name: "Undo" }));
      expect(onMoveToProject).toHaveBeenLastCalledWith("w2", "p1");

      await openMenu(user, "w2");
      await user.click(screen.getByRole("menuitem", { name: "Move to project" }));
      await user.click(await screen.findByRole("menuitemradio", { name: "No project" }));
      expect(onMoveToProject).toHaveBeenLastCalledWith("w2", null);
      expect(await screen.findByRole("status")).toHaveTextContent("Removed “Site and docs” from its project.");
    });

    it("changes the cover through the file picker, removes it and accepts a dropped image", async () => {
      const user = userEvent.setup();
      const { onChangeCover } = setup();
      const click = vi.spyOn(HTMLInputElement.prototype, "click");
      await openMenu(user, "w1");
      await user.click(screen.getByRole("menuitem", { name: "Add cover" }));
      expect(click).toHaveBeenCalled();
      const file = new File(["x"], "cover.png", { type: "image/png" });
      fireEvent.change(screen.getByLabelText("Cover image", { selector: "input" }), { target: { files: [file] } });
      expect(onChangeCover).toHaveBeenLastCalledWith("w1", file);

      await openMenu(user, "w3");
      await user.click(screen.getByRole("menuitem", { name: "Remove cover" }));
      expect(onChangeCover).toHaveBeenLastCalledWith("w3", null);

      const dropped = new File(["y"], "drop.webp", { type: "image/webp" });
      fireEvent.dragOver(card("w2"), { dataTransfer: { types: ["Files"], files: [dropped] } });
      expect(within(card("w2")).getByText("Drop to use as cover")).toBeInTheDocument();
      fireEvent.drop(card("w2"), { dataTransfer: { types: ["Files"], files: [dropped] } });
      expect(onChangeCover).toHaveBeenLastCalledWith("w2", dropped);
      expect(within(card("w2")).queryByText("Drop to use as cover")).not.toBeInTheDocument();
      const text = new File(["z"], "a.txt", { type: "text/plain" });
      fireEvent.drop(card("w2"), { dataTransfer: { types: ["Files"], files: [text] } });
      expect(onChangeCover).toHaveBeenCalledTimes(3);
    });
  });

  describe("states", () => {
    it("shows a skeleton while loading and no empty state", () => {
      setup({ workspaces: [], loading: true });
      expect(screen.getByRole("status", { name: "Loading workspaces" })).toBeInTheDocument();
      expect(screen.getByRole("main")).toHaveAttribute("aria-busy", "true");
      expect(screen.queryByText("No workspaces yet. Create the first.")).not.toBeInTheDocument();
    });

    it.each([["an empty string", ""], ["blank text", "  "]])("shows the generic list error when the owner passes %s", (_, error) => {
      setup({ workspaces: [], error });
      expect(screen.getByRole("alert")).toHaveTextContent("Could not list the workspaces: Unknown error");
    });

    it("shows the list error with try again", async () => {
      const user = userEvent.setup();
      const onRetry = vi.fn();
      setup({ workspaces: [], error: "no connection to the server", onRetry });
      expect(screen.getByRole("alert")).toHaveTextContent("Could not list the workspaces: no connection to the server");
      await user.click(screen.getByRole("button", { name: "Try again" }));
      expect(onRetry).toHaveBeenCalledOnce();
    });

    it("keeps the cards visible next to a list error", () => {
      setup({ error: "stale" });
      expect(screen.getByRole("alert")).toBeInTheDocument();
      expect(openButton("App redesign")).toBeInTheDocument();
    });

    it("shows the first-use empty state and its button opens the form", async () => {
      const user = userEvent.setup();
      setup({ workspaces: [] });
      expect(screen.getByText("No workspaces yet. Create the first.")).toBeInTheDocument();
      expect(document.querySelector("svg[data-kind=first-use]")).toBeInTheDocument();
      await user.click(screen.getAllByRole("button", { name: "New workspace" })[1]!);
      expect(screen.getByRole("textbox", { name: "Workspace name" })).toHaveFocus();
    });

    it("shows consistent full-width empty states for archived, favorites and recent without misplaced CTAs", async () => {
      const user = userEvent.setup();
      setup({ workspaces: workspaces.slice(0, 2) });
      await user.click(screen.getByRole("button", { name: /^Archived/ }));
      expect(screen.getByRole("heading", { level: 1, name: "Archived" })).toBeInTheDocument();
      const archivedEmpty = screen.getByRole("status");
      expect(archivedEmpty).toHaveAttribute("data-empty-state", "");
      expect(archivedEmpty.className).toContain("w-full");
      expect(archivedEmpty.className).not.toContain("max-w-3xl");
      expect(archivedEmpty).toHaveTextContent("No archived workspaces.");
      expect(archivedEmpty).toHaveTextContent("Workspaces and libraries you archive appear here");
      expect(screen.queryByRole("button", { name: "New workspace" })).not.toBeInTheDocument();
      expect(document.querySelector("svg[data-kind=archived]")).toBeInTheDocument();
      expect(document.querySelector("svg[data-kind=first-use]")).not.toBeInTheDocument();
      expect(screen.queryByText(/F2 renames/)).not.toBeInTheDocument();
      expect(screen.queryByText(/^0 /)).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: /^Favorites/ }));
      const favoritesEmpty = screen.getByRole("status");
      expect(favoritesEmpty).toHaveAttribute("data-empty-state", "");
      expect(favoritesEmpty.className).toContain("w-full");
      expect(favoritesEmpty).toHaveTextContent("No favorite workspaces yet.");
      expect(document.querySelector("svg[data-kind=favorites]")).toBeInTheDocument();
      expect(within(favoritesEmpty).queryByRole("button")).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: /^Recent/ }));
      const recentEmpty = screen.getByRole("status");
      expect(recentEmpty).toHaveAttribute("data-empty-state", "");
      expect(recentEmpty.className).toContain("w-full");
      expect(recentEmpty).toHaveTextContent("No recently opened workspaces yet.");
      expect(document.querySelector("svg[data-kind=recent]")).toBeInTheDocument();
      expect(within(recentEmpty).queryByRole("button")).not.toBeInTheDocument();
    });

    it("separates archived workspaces and archived libraries with section headings", () => {
      setup({
        view: { kind: "archived" },
        libraries: [{ id: "lib-arch", name: "Old icons", version: 2, components: 12, loadedBy: 0, updatedAt: NOW, archived: true }],
      });
      expect(screen.getByRole("heading", { level: 2, name: "Workspaces" })).toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 2, name: "Libraries" })).toBeInTheDocument();
      expect(screen.getByRole("list", { name: "Workspaces" })).toBeInTheDocument();
      expect(screen.getByRole("list", { name: "Archived libraries" })).toBeInTheDocument();
    });

    it("offers no support line (no count, no click/F2 hint) when the list is empty or has no results", async () => {
      const user = userEvent.setup();
      setup({ workspaces: [] });
      expect(screen.queryByText(/F2 renames/)).not.toBeInTheDocument();
      expect(screen.queryByText(/^0 /)).not.toBeInTheDocument();
      cleanup();
      setup();
      expect(screen.getByText(/F2 renames/)).toBeInTheDocument();
      await user.type(screen.getByRole("searchbox", { name: "Search workspaces" }), "zzz");
      expect(screen.queryByText(/F2 renames/)).not.toBeInTheDocument();
    });

    it("has a plain \"New workspace\" button (no icon) and a secondary Cancel in the form", async () => {
      const user = userEvent.setup();
      setup();
      const button = screen.getByRole("button", { name: "New workspace" });
      expect(button.querySelector("svg.lucide-plus")).toBeNull();
      await user.click(button);
      expect(screen.getByRole("button", { name: "Cancel" })).toHaveClass("border");
    });

    it("keeps the card menu free of icons", async () => {
      const user = userEvent.setup();
      setup();
      await openMenu(user, "w1");
      const menu = await screen.findByRole("menu");
      expect(within(menu).getAllByRole("menuitem").length).toBeGreaterThan(3);
      for (const item of within(menu).getAllByRole("menuitem")) expect(item.querySelector("svg")).toBeNull();
    });

    it("filters by the search field and shows no results", async () => {
      const user = userEvent.setup();
      setup();
      await user.type(screen.getByRole("searchbox", { name: "Search workspaces" }), "SITE");
      expect(screen.getAllByRole("listitem").filter((item) => item.hasAttribute("data-workspace-id"))).toHaveLength(1);
      expect(screen.getByText(/^1 workspace\./)).toBeInTheDocument();
      await user.type(screen.getByRole("searchbox"), "zzz");
      expect(screen.getByText("No workspaces match your search.")).toBeInTheDocument();
      expect(document.querySelector("svg[data-kind=no-results]")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Clear search" }));
      expect(screen.getAllByRole("listitem").filter((item) => item.hasAttribute("data-workspace-id"))).toHaveLength(3);
    });

    it("focuses the search with Mod+K", async () => {
      const user = userEvent.setup();
      setup();
      openButton("App redesign").focus();
      await user.keyboard("{Control>}k{/Control}");
      expect(screen.getByRole("searchbox", { name: "Search workspaces" })).toHaveFocus();
    });
  });

  describe("navigation", () => {
    it("emits onViewChange and follows the controlled view", async () => {
      const user = userEvent.setup();
      const onViewChange = vi.fn();
      const view = setup({ view: { kind: "workspaces" }, onViewChange });
      await user.click(screen.getByRole("button", { name: /^Archived/ }));
      expect(onViewChange).toHaveBeenCalledWith({ kind: "archived" });
      expect(screen.getByRole("heading", { level: 1, name: "Workspaces" })).toBeInTheDocument();
      view.rerender(<Overview workspaces={workspaces} projects={projects} now={NOW} {...handlers()} view={{ kind: "archived" }} />);
      expect(screen.getByRole("heading", { level: 1, name: "Archived" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^Archived/ })).toHaveAttribute("aria-current", "page");
    });

    it("selects a project, shows its breadcrumb and nested workspaces, and opens one", async () => {
      const user = userEvent.setup();
      const { onOpen } = setup();
      await user.click(screen.getByRole("button", { name: /^North studio/ }));
      expect(screen.getByRole("heading", { level: 1, name: "North studio" })).toBeInTheDocument();
      expect(screen.getAllByRole("listitem").filter((item) => item.hasAttribute("data-workspace-id"))).toHaveLength(2);
      const nested = within(screen.getByRole("navigation", { name: "Projects" }));
      await user.click(nested.getByRole("button", { name: "App redesign" }));
      expect(onOpen).toHaveBeenCalledWith("w1");
      await user.click(within(screen.getByRole("navigation", { name: "Path" })).getByRole("button", { name: "Projects" }));
      expect(screen.getByRole("heading", { level: 1, name: "Workspaces" })).toBeInTheDocument();
    });

    it("shows community as coming soon and moves connect agent, import, settings and sign out into the profile menu", async () => {
      const user = userEvent.setup();
      const onOpenConnectAgent = vi.fn();
      const onOpenImport = vi.fn();
      const onOpenSettings = vi.fn();
      const onSignOut = vi.fn();
      const onCreateProject = vi.fn();
      setup({
        onOpenConnectAgent,
        onOpenImport,
        onOpenSettings,
        onSignOut,
        onCreateProject,
        profile: { name: "Leo", detail: "North studio", initials: "LM" },
      });
      expect(screen.getByRole("button", { name: /Explore/ })).toBeDisabled();
      expect(screen.getByRole("button", { name: /Federations/ })).toBeDisabled();
      // Footer stays uncluttered: connect agent, import and settings live inside the profile menu.
      expect(screen.queryByRole("button", { name: "Connect agent" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Import…" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Settings" })).not.toBeInTheDocument();

      const profileTrigger = screen.getByRole("button", { name: "Leo · Open profile menu" });
      await user.click(profileTrigger);
      await user.click(await screen.findByRole("menuitem", { name: "Connect agent" }));
      expect(onOpenConnectAgent).toHaveBeenCalledOnce();

      await user.click(profileTrigger);
      await user.click(await screen.findByRole("menuitem", { name: "Import…" }));
      expect(onOpenImport).toHaveBeenCalledOnce();

      await user.click(profileTrigger);
      await user.click(await screen.findByRole("menuitem", { name: /Settings/ }));
      expect(onOpenSettings).toHaveBeenCalledOnce();

      await user.click(profileTrigger);
      const signOutItem = await screen.findByRole("menuitem", { name: "Sign out" });
      expect(signOutItem).toHaveAttribute("data-destructive");
      await user.click(signOutItem);
      expect(onSignOut).toHaveBeenCalledOnce();

      await user.click(screen.getByRole("button", { name: "New project" }));
      expect(onCreateProject).toHaveBeenCalledOnce();
      expect(screen.getByText("Leo")).toBeInTheDocument();
    });

    it("opens the profile menu from the keyboard and keeps static profile non-interactive without actions", async () => {
      const user = userEvent.setup();
      const onSignOut = vi.fn();
      setup({ onSignOut, profile: { name: "Leo", detail: "Owner", initials: "LM" } });
      const trigger = screen.getByRole("button", { name: "Leo · Open profile menu" });
      trigger.focus();
      await user.keyboard("{Enter}");
      const signOut = await screen.findByRole("menuitem", { name: "Sign out" });
      expect(signOut).toBeInTheDocument();
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("menuitem", { name: "Sign out" })).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();

      cleanup();
      setup({ profile: { name: "Leo", detail: "Owner", initials: "LM" } });
      expect(screen.queryByRole("button", { name: "Leo · Open profile menu" })).not.toBeInTheDocument();
      expect(screen.getByText("Leo")).toBeInTheDocument();
    });

    it("opens the consent screen for Federations while off and its page while on", async () => {
      const user = userEvent.setup();
      const onOpenCommunity = vi.fn();
      const renderCommunity = vi.fn(() => <h1>Federations page</h1>);
      setup({ community: { explore: "soon", federation: "off" }, onOpenCommunity, renderCommunity });
      expect(screen.getByRole("button", { name: /Explore/ })).toBeDisabled();
      await user.click(screen.getByRole("button", { name: /Federations \(F2P\)\s*off/ }));
      expect(onOpenCommunity).toHaveBeenCalledWith("federation");
      expect(renderCommunity).not.toHaveBeenCalled();
      cleanup();
      setup({ community: { explore: "soon", federation: "on" }, onOpenCommunity, renderCommunity });
      await user.click(screen.getByRole("button", { name: /Federations \(F2P\)\s*on/ }));
      expect(screen.getByRole("heading", { level: 1, name: "Federations page" })).toBeInTheDocument();
      expect(onOpenCommunity).toHaveBeenCalledTimes(1);
    });

    it("opens the consent screen for Explore while off and its page while on", async () => {
      const user = userEvent.setup();
      const onOpenCommunity = vi.fn();
      const renderCommunity = vi.fn((view: { kind: string }) => <h1>{`${view.kind} page`}</h1>);
      setup({ community: { explore: "off", federation: "off" }, onOpenCommunity, renderCommunity });
      await user.click(screen.getByRole("button", { name: /Explore\s*off/ }));
      expect(onOpenCommunity).toHaveBeenCalledWith("explore");
      cleanup();
      setup({ community: { explore: "on", federation: "off" }, onOpenCommunity, renderCommunity });
      await user.click(screen.getByRole("button", { name: /Explore\s*on/ }));
      expect(screen.getByRole("heading", { level: 1, name: "explore page" })).toBeInTheDocument();
      expect(onOpenCommunity).toHaveBeenCalledTimes(1);
    });

    it("renders the official X and YouTube links under Community when URLs are provided and omits them otherwise", async () => {
      setup();
      expect(screen.queryByRole("link", { name: /@paprikaoss/ })).not.toBeInTheDocument();
      cleanup();

      await i18n.changeLanguage("en");
      setup({ xUrl: "https://x.com/paprikaoss", youtubeUrl: "https://www.youtube.com/@paprikaoss" });
      const sidebar = within(screen.getByRole("complementary", { name: "Workspace menu" }));
      const xLink = sidebar.getByRole("link", { name: "Follow @paprikaoss on X" });
      expect(xLink).toHaveAttribute("href", "https://x.com/paprikaoss");
      expect(xLink).toHaveAttribute("target", "_blank");
      expect(xLink).toHaveAttribute("rel", "noopener noreferrer");
      expect(xLink).toHaveTextContent("@paprikaoss");

      const ytLink = sidebar.getByRole("link", { name: "Watch @paprikaoss on YouTube" });
      expect(ytLink).toHaveAttribute("href", "https://www.youtube.com/@paprikaoss");
      expect(ytLink).toHaveAttribute("target", "_blank");
      expect(ytLink).toHaveAttribute("rel", "noopener noreferrer");
      expect(ytLink).toHaveTextContent("YouTube");

      await act(async () => {
        await i18n.changeLanguage("pt-BR");
      });
      expect(sidebar.getByRole("link", { name: "Seguir @paprikaoss no X" })).toHaveAttribute("href", "https://x.com/paprikaoss");
      expect(sidebar.getByRole("link", { name: "Assistir @paprikaoss no YouTube" })).toHaveAttribute("href", "https://www.youtube.com/@paprikaoss");
      await act(async () => {
        await i18n.changeLanguage("en");
      });
    });
  });

  describe("overview top header (PAP-A-076)", () => {
    it("renders the brand mark by default and omits it when showBrand is false (desktop chrome)", () => {
      const view = setup({ theme: "light", onThemeChange: vi.fn(), language: "en", onLanguageChange: vi.fn() });
      const header = within(screen.getByRole("banner", { name: "Overview header" }));
      expect(header.getByRole("img", { name: "Paprika" })).toBeInTheDocument();
      view.rerender(<Overview workspaces={workspaces} now={NOW} {...handlers()} showBrand={false} theme="light" onThemeChange={vi.fn()} language="en" onLanguageChange={vi.fn()} />);
      expect(header.queryByRole("img", { name: "Paprika" })).not.toBeInTheDocument();
    });

    it("renders nothing for theme and language without the props", () => {
      setup();
      expect(screen.queryByRole("radiogroup", { name: "Theme" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^Language/ })).not.toBeInTheDocument();
    });

    it("places theme and language in the top header (not duplicated in the sidebar) and emits choices without touching the page", async () => {
      const user = userEvent.setup();
      const onThemeChange = vi.fn();
      const onLanguageChange = vi.fn();
      const change = vi.spyOn(i18n, "changeLanguage");
      setup({ theme: "light", onThemeChange, language: "en", onLanguageChange, version: "2.2.0", onOpenAbout: vi.fn(), mcpPath: "/mcp" });
      const header = within(screen.getByRole("banner", { name: "Overview header" }));
      const sidebar = within(screen.getByRole("complementary", { name: "Workspace menu" }));
      expect(sidebar.queryByRole("radiogroup", { name: "Theme" })).not.toBeInTheDocument();
      expect(sidebar.queryByRole("button", { name: /^Language/ })).not.toBeInTheDocument();
      expect(sidebar.queryByRole("button", { name: /^About Paprika/ })).not.toBeInTheDocument();

      expect(header.getByRole("radio", { name: "Light" })).toBeChecked();
      await user.click(header.getByRole("radio", { name: "Dark" }));
      expect(onThemeChange).toHaveBeenCalledWith("dark");
      expect(document.documentElement).not.toHaveAttribute("data-theme");
      const trigger = header.getByRole("button", { name: "Language: EN" });
      expect(trigger).toHaveTextContent("EN");
      await user.click(trigger);
      expect(screen.getByRole("menuitemradio", { name: "English" })).toBeChecked();
      await user.click(screen.getByRole("menuitemradio", { name: "Português (Brasil)" }));
      expect(onLanguageChange).toHaveBeenCalledWith("pt-BR");
      expect(change).not.toHaveBeenCalled();
      change.mockRestore();
    });

    it("shows the team badge and version · MCP status with clickable About, Connect agent and Team actions", async () => {
      const user = userEvent.setup();
      const onOpenTeam = vi.fn();
      const onOpenAbout = vi.fn();
      const onOpenConnectAgent = vi.fn();
      setup({
        team: { name: "North studio", online: 2 },
        onOpenTeam,
        version: "2.2.0",
        onOpenAbout,
        mcpPath: "/mcp",
        onOpenConnectAgent,
      });
      const header = within(screen.getByRole("banner", { name: "Overview header" }));
      const teamButton = header.getByRole("button", { name: "Team North studio" });
      expect(teamButton).toHaveTextContent("North studio · 2 online");
      await user.click(teamButton);
      expect(onOpenTeam).toHaveBeenCalledOnce();

      await user.click(header.getByRole("button", { name: "About Paprika v2.2.0" }));
      expect(onOpenAbout).toHaveBeenCalledOnce();

      const mcpButton = header.getByRole("button", { name: "Connect agent over MCP at /mcp" });
      expect(mcpButton).toHaveTextContent("MCP at /mcp");
      await user.click(mcpButton);
      expect(onOpenConnectAgent).toHaveBeenCalledOnce();
    });

    it("moves between the language options with the keyboard and closes on Escape returning focus to the trigger", async () => {
      const user = userEvent.setup();
      const onLanguageChange = vi.fn();
      setup({ theme: "system", onThemeChange: vi.fn(), language: "pt-BR", onLanguageChange });
      const trigger = screen.getByRole("button", { name: "Language: PT" });
      trigger.focus();
      await user.keyboard("{Enter}");
      expect(screen.getByRole("menuitemradio", { name: "Português (Brasil)" })).toBeChecked();
      await user.keyboard("{Escape}");
      expect(trigger).toHaveFocus();
      expect(onLanguageChange).not.toHaveBeenCalled();
    });

    it("shows only the pair that has its callback", () => {
      setup({ theme: "dark", onThemeChange: vi.fn(), language: "en" });
      expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
      expect(screen.queryByRole("button", { name: /^Language/ })).not.toBeInTheDocument();
    });
  });

  it("translates to pt-BR", async () => {
    await i18n.changeLanguage("pt-BR");
    try {
      const user = userEvent.setup();
      setup();
      expect(screen.getByRole("heading", { level: 1, name: "Workspaces" })).toBeInTheDocument();
      expect(screen.getByText(/^3 workspaces\. O ativo/)).toBeInTheDocument();
      expect(within(card("w1")).getByText("1.204 nós · agora")).toBeInTheDocument();
      expect(within(card("w1")).getByText("ativo")).toBeInTheDocument();
      expect(within(card("w2")).getByText(/^1 nó · há 48 minutos$/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Novo workspace" })).toBeInTheDocument();
      await user.click(within(card("w1")).getByRole("button", { name: "Mais ações" }));
      expect(screen.getByRole("menuitem", { name: /^Renomear/ })).toBeInTheDocument();
    } finally {
      await i18n.changeLanguage("en");
    }
  });

  it("uses logical properties so it mirrors in rtl", () => {
    render(
      <div dir="rtl">
        <Overview workspaces={workspaces} now={NOW} {...handlers()} />
      </div>,
    );
    const aside = screen.getByRole("complementary", { name: "Workspace menu" });
    expect(aside.className).toContain("border-e");
    expect(aside.className).not.toMatch(/border-[rl]\b/);
  });

  it("labels the heading with a unique id per instance and shows the platform search shortcut", () => {
    render(
      <>
        <Overview workspaces={workspaces} now={NOW} {...handlers()} />
        <Overview workspaces={workspaces} now={NOW} {...handlers()} />
      </>,
    );
    const ids = screen.getAllByRole("heading", { level: 1 }).map((h) => h.id);
    expect(ids[0]).not.toBe("");
    expect(new Set(ids).size).toBe(2);
    const mains = screen.getAllByRole("main");
    expect(mains.map((m) => m.getAttribute("aria-labelledby"))).toEqual(ids);
    expect(screen.getAllByText(/^Ctrl K$|^⌘ K$/).length).toBeGreaterThan(0);
  });

  it("refreshes the relative time while it stays mounted", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(NOW);
      const list: WorkspaceEntry[] = [{ id: "a", name: "Live", nodes: 2, updatedAt: NOW }];
      render(<Overview workspaces={list} {...handlers()} />);
      expect(screen.getByText("2 nodes · now")).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(5 * 60_000);
      });
      expect(screen.getByText("2 nodes · 5 minutes ago")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not steal focus later when onDelete resolved but the workspace stayed", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn(() => Promise.resolve());
    const view = render(<Overview workspaces={workspaces} now={NOW} {...handlers()} confirmDeleteByName={false} onDelete={onDelete} />);
    openButton("Site and docs").focus();
    await user.keyboard("{Delete}");
    await user.click(screen.getByRole("button", { name: "Delete workspace" }));
    await waitFor(() => expect(onDelete).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const search = screen.getByRole("searchbox", { name: "Search workspaces" });
    search.focus();
    view.rerender(<Overview workspaces={workspaces.filter((w) => w.id !== "w2")} now={NOW} {...handlers()} confirmDeleteByName={false} onDelete={onDelete} />);
    expect(search).toHaveFocus();
  });

  it("shows the version, opens About and offers a new version only when the owner passes one", async () => {
    const user = userEvent.setup();
    const onOpenAbout = vi.fn();
    const onOpenNewVersion = vi.fn();
    const view = setup({ version: "0.2.0", onOpenAbout, onOpenNewVersion });
    await user.click(screen.getByRole("button", { name: "About Paprika v0.2.0" }));
    expect(onOpenAbout).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: /New version/ })).not.toBeInTheDocument();
    view.rerender(<Overview workspaces={workspaces} now={NOW} {...handlers()} version="0.2.0" onOpenAbout={onOpenAbout} newVersion="0.3.0" onOpenNewVersion={onOpenNewVersion} />);
    await user.click(screen.getByRole("button", { name: "New version 0.3.0 available" }));
    expect(onOpenNewVersion).toHaveBeenCalledOnce();
  });

  it("offers Send a suggestion in Community only when the owner handles it", async () => {
    const user = userEvent.setup();
    const onOpenSuggestion = vi.fn();
    const view = setup({});
    expect(screen.queryByRole("button", { name: "Send a suggestion" })).not.toBeInTheDocument();
    view.rerender(<Overview workspaces={workspaces} now={NOW} {...handlers()} onOpenSuggestion={onOpenSuggestion} />);
    await user.click(screen.getByRole("button", { name: "Send a suggestion" }));
    expect(onOpenSuggestion).toHaveBeenCalledOnce();
  });

  it("renders on the server", () => {
    expect(renderToString(<Overview workspaces={workspaces} now={NOW} {...handlers()} />)).toContain("Workspaces");
  });

  describe("favorites, recent, segmented filter and card menu order (PAP-A-077..080)", () => {
    const rich: WorkspaceEntry[] = [
      { id: "w1", name: "App redesign", nodes: 1204, updatedAt: NOW - 10_000, lastOpenedAt: NOW - 5 * 60_000, active: true, favorited: true, projectId: "p1", cover: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" },
      { id: "w2", name: "Site and docs", nodes: 1, updatedAt: NOW - 48 * 60_000, lastOpenedAt: NOW - 2 * 60_000, favorited: false, projectId: "p1" },
      { id: "w3", name: "Flow drafts", nodes: 86, updatedAt: NOW - 86_400_000, lastOpenedAt: 0, favorited: true },
      { id: "w4", name: "Old brand", nodes: 412, updatedAt: NOW - 40 * 86_400_000, lastOpenedAt: NOW - 60_000, archived: true, favorited: true, projectId: "p1" },
    ];

    it("lists Recent ordered by lastOpenedAt desc with opened meta, excluding never-opened and archived", async () => {
      const user = userEvent.setup();
      setup({ workspaces: rich });
      const recentBtn = screen.getByRole("button", { name: /^Recent/ });
      expect(recentBtn).toHaveTextContent("2");
      await user.click(recentBtn);
      expect(screen.getByRole("heading", { level: 1, name: "Recent" })).toBeInTheDocument();
      const items = screen.getAllByRole("listitem").filter((el) => el.hasAttribute("data-workspace-id"));
      expect(items.map((el) => el.getAttribute("data-workspace-id"))).toEqual(["w2", "w1"]);
      expect(within(card("w2")).getByText(/opened 2 minutes ago/)).toBeInTheDocument();
    });

    it("shows Favorites count and switches between All, Favorites and Archived via the segmented control", async () => {
      const user = userEvent.setup();
      setup({ workspaces: rich });
      expect(screen.getByRole("button", { name: /^Favorites/ })).toHaveTextContent("2");
      const filter = screen.getByRole("radiogroup", { name: "Filter workspaces" });
      await user.click(within(filter).getByRole("radio", { name: "Favorites" }));
      expect(screen.getByRole("heading", { level: 1, name: "Favorites" })).toBeInTheDocument();
      expect(
        screen
          .getAllByRole("listitem")
          .filter((el) => el.hasAttribute("data-workspace-id"))
          .map((el) => el.getAttribute("data-workspace-id")),
      ).toEqual(["w1", "w3"]);
      await user.click(within(filter).getByRole("radio", { name: "Archived" }));
      expect(screen.getByRole("heading", { level: 1, name: "Archived" })).toBeInTheDocument();
      await user.click(within(filter).getByRole("radio", { name: "All" }));
      expect(screen.getByRole("heading", { level: 1, name: "Workspaces" })).toBeInTheDocument();
    });

    it("filters All / Favorites / Archived inside a Project view and resets when switching projects", async () => {
      const user = userEvent.setup();
      setup({ workspaces: rich });
      await user.click(screen.getByRole("button", { name: /^North studio/ }));
      expect(screen.getByRole("heading", { level: 1, name: "North studio" })).toBeInTheDocument();
      const ids = () =>
        screen
          .getAllByRole("listitem")
          .filter((el) => el.hasAttribute("data-workspace-id"))
          .map((el) => el.getAttribute("data-workspace-id"));
      expect(ids()).toEqual(["w1", "w2"]);

      const filter = screen.getByRole("radiogroup", { name: "Filter workspaces" });
      await user.click(within(filter).getByRole("radio", { name: "Favorites" }));
      expect(ids()).toEqual(["w1"]);
      await user.click(within(filter).getByRole("radio", { name: "Archived" }));
      expect(ids()).toEqual(["w4"]);

      await user.click(screen.getByRole("button", { name: /^Personal/ }));
      expect(within(filter).getByRole("radio", { name: "All" })).toHaveAttribute("aria-checked", "true");
    });

    it("toggles favorite from the card star without opening and places Favorite above Change cover in the card menu (PAP-A-080)", async () => {
      const user = userEvent.setup();
      const onToggleFavorite = vi.fn();
      const { onOpen } = setup({ workspaces: rich, onToggleFavorite });

      const star = within(card("w1")).getByRole("button", { name: "Remove favorite" });
      expect(star).toHaveAttribute("aria-pressed", "true");
      await user.click(star);
      expect(onToggleFavorite).toHaveBeenCalledWith("w1", false);
      expect(onOpen).not.toHaveBeenCalled();

      await openMenu(user, "w1");
      const items = screen.getAllByRole("menuitem").map((el) => el.textContent?.trim() ?? "");
      const favIdx = items.findIndex((text) => text.startsWith("Remove favorite"));
      const coverIdx = items.findIndex((text) => text.startsWith("Change cover"));
      const renameIdx = items.findIndex((text) => text.startsWith("Rename"));
      expect(renameIdx).toBeGreaterThan(-1);
      expect(favIdx).toBe(renameIdx + 1);
      expect(coverIdx).toBe(favIdx + 1);
    });

    it("shows a failure notice when toggling favorite rejects", async () => {
      const user = userEvent.setup();
      const onToggleFavorite = vi.fn().mockRejectedValue(new Error("offline"));
      setup({ workspaces: rich, onToggleFavorite });
      await user.click(within(card("w2")).getByRole("button", { name: "Favorite" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Could not update favorite: offline");
    });
  });

  describe("move between projects: multi-select, drag-to-project, undo, and create project picker (PAP-A-098)", () => {
    it("selects multiple cards (checkbox + Shift-click + Escape clear), moves them in one action, and undoes each back to its previous project", async () => {
      const user = userEvent.setup();
      const { onMoveToProject, onOpen } = setup();

      await user.click(within(card("w1")).getByRole("button", { name: "Select App redesign" }));
      expect(onOpen).not.toHaveBeenCalled();
      expect(screen.getByText("1 workspace selected")).toBeInTheDocument();

      // Shift+click on w3 selects range w1..w3
      await user.keyboard("{Shift>}");
      await user.click(within(card("w3")).getByRole("button", { name: "Flow drafts" }));
      await user.keyboard("{/Shift}");
      expect(onOpen).not.toHaveBeenCalled();
      expect(screen.getByText("3 workspaces selected")).toBeInTheDocument();

      // Move all 3 to Personal ("p2") from the selection action band
      const band = screen.getByRole("region", { name: "3 workspaces selected" });
      await user.click(within(band).getByRole("button", { name: "Move to project" }));
      await user.click(await screen.findByRole("menuitem", { name: "Personal" }));
      expect(onMoveToProject).toHaveBeenCalledWith("w1", "p2");
      expect(onMoveToProject).toHaveBeenCalledWith("w2", "p2");
      expect(onMoveToProject).toHaveBeenCalledWith("w3", "p2");

      const undoBand = await screen.findByRole("status");
      expect(undoBand).toHaveTextContent("Moved 3 workspaces to “Personal”.");
      onMoveToProject.mockClear();
      await user.click(within(undoBand).getByRole("button", { name: "Undo" }));
      expect(onMoveToProject).toHaveBeenCalledWith("w1", "p1");
      expect(onMoveToProject).toHaveBeenCalledWith("w2", "p1");
      expect(onMoveToProject).toHaveBeenCalledWith("w3", null);

      // Escape clears selection
      await user.click(within(card("w1")).getByRole("button", { name: "Select App redesign" }));
      expect(screen.getByText("1 workspace selected")).toBeInTheDocument();
      await user.keyboard("{Escape}");
      expect(screen.queryByText("1 workspace selected")).not.toBeInTheDocument();
    });

    it("drags a card (or the current multi-selection) onto a sidebar project and onto root Workspaces", async () => {
      const user = userEvent.setup();
      const { onMoveToProject } = setup();
      const targetProjectEl = document.querySelector<HTMLElement>('[data-project-drop-id="p2"]')!;
      const targetRootEl = document.querySelector<HTMLElement>('[data-project-drop-id="__none__"]')!;
      const originalHit = document.elementFromPoint;
      const originalHits = document.elementsFromPoint;
      let hitTarget: Element | null = targetProjectEl;
      document.elementFromPoint = vi.fn(() => hitTarget);
      document.elementsFromPoint = vi.fn(() => (hitTarget ? [hitTarget] : []));

      try {
        // Select w1 and w3, then drag w1 onto Personal (p2)
        await user.click(within(card("w1")).getByRole("button", { name: "Select App redesign" }));
        await user.click(within(card("w3")).getByRole("button", { name: "Select Flow drafts" }));
        const c1 = card("w1");
        c1.setPointerCapture = vi.fn();
        c1.releasePointerCapture = vi.fn();
        fireEvent.pointerDown(within(c1).getByRole("button", { name: "App redesign" }), { button: 0, isPrimary: true, clientX: 200, clientY: 200, pointerId: 1, pointerType: "mouse" });
        await act(async () => {
          fireEvent.pointerMove(c1, { clientX: 50, clientY: 220, pointerId: 1, isPrimary: true, pointerType: "mouse", buttons: 1 });
          await new Promise((resolve) => setTimeout(resolve, 20));
        });
        expect(targetProjectEl.dataset.dropTarget).toBe("true");
        fireEvent.pointerUp(c1, { clientX: 50, clientY: 220, pointerId: 1, isPrimary: true, pointerType: "mouse" });
        expect(targetProjectEl.dataset.dropTarget).toBeUndefined();
        await waitFor(() => {
          expect(onMoveToProject).toHaveBeenCalledWith("w1", "p2");
          expect(onMoveToProject).toHaveBeenCalledWith("w3", "p2");
        });

        // Drag single card w2 onto root Workspaces (__none__)
        onMoveToProject.mockClear();
        hitTarget = targetRootEl;
        const c2 = card("w2");
        c2.setPointerCapture = vi.fn();
        c2.releasePointerCapture = vi.fn();
        fireEvent.pointerDown(within(c2).getByRole("button", { name: "Site and docs" }), { button: 0, isPrimary: true, clientX: 200, clientY: 200, pointerId: 2, pointerType: "mouse" });
        await act(async () => {
          fireEvent.pointerMove(c2, { clientX: 40, clientY: 80, pointerId: 2, isPrimary: true, pointerType: "mouse", buttons: 1 });
          await new Promise((resolve) => setTimeout(resolve, 20));
        });
        fireEvent.pointerUp(c2, { clientX: 40, clientY: 80, pointerId: 2, isPrimary: true, pointerType: "mouse" });
        await waitFor(() => expect(onMoveToProject).toHaveBeenCalledWith("w2", null));
      } finally {
        document.elementFromPoint = originalHit;
        document.elementsFromPoint = originalHits;
      }
    });

    it("offers a project picker in CreateForm, defaulting to the current project view", async () => {
      const user = userEvent.setup();
      const { onCreate } = setup();

      // From a project view, New workspace defaults to that project
      await user.click(screen.getByRole("button", { name: /^North studio/ }));
      await user.click(screen.getByRole("button", { name: "New workspace" }));
      const picker = screen.getByRole("combobox", { name: "Project for new workspace" });
      expect(picker).toHaveTextContent("North studio");
      await user.type(screen.getByRole("textbox", { name: "Workspace name" }), "Project doc");
      await user.click(screen.getByRole("button", { name: "Create" }));
      expect(onCreate).toHaveBeenLastCalledWith("Project doc", "p1");
    });
  });

  describe("overview import dialog (PAP-A-082)", () => {
    it("imports a .paprika.json, .svg, or .html file and defaults the project to the active project view", async () => {
      const user = userEvent.setup();
      const onImportWorkspace = vi.fn().mockResolvedValue(undefined);
      setup({ onImportWorkspace });

      await user.click(screen.getByRole("button", { name: /^North studio/ }));
      await user.click(screen.getByRole("button", { name: "Import…" }));
      expect(screen.getByRole("dialog", { name: "Import workspace" })).toBeInTheDocument();

      const input = screen.getByLabelText("Choose file to import") as HTMLInputElement;
      const svgFile = new File(['<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="#123456"/></svg>'], "hero-banner.svg", {
        type: "image/svg+xml",
      });
      fireEvent.change(input, { target: { files: [svgFile] } });

      await waitFor(() => expect(screen.getByRole("textbox", { name: "Workspace name" })).toHaveValue("hero-banner"));
      expect(screen.getByRole("combobox", { name: "Project (optional)" })).toHaveTextContent("North studio");

      await user.click(screen.getByRole("button", { name: "Import & open" }));
      await waitFor(() =>
        expect(onImportWorkspace).toHaveBeenCalledWith({
          kind: "svg",
          svg: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="#123456"/></svg>',
          name: "hero-banner",
          projectId: "p1",
        }),
      );
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Import workspace" })).not.toBeInTheDocument());
    });

    it("shows an inline error for invalid JSON and server rejection without closing", async () => {
      const user = userEvent.setup();
      const onImportWorkspace = vi.fn().mockRejectedValue(new Error("invalid svg payload"));
      setup({ onImportWorkspace });

      await user.click(screen.getByRole("button", { name: "Import…" }));
      const input = screen.getByLabelText("Choose file to import") as HTMLInputElement;

      const badJson = new File(["{not json"], "broken.paprika.json", { type: "application/json" });
      fireEvent.change(input, { target: { files: [badJson] } });
      expect(await screen.findByRole("alert")).toHaveTextContent("The selected JSON file could not be parsed.");
      expect(screen.getByRole("button", { name: "Import & open" })).toBeDisabled();

      const htmlFile = new File(["<div><p>Hello</p></div>"], "landing.html", { type: "text/html" });
      fireEvent.change(input, { target: { files: [htmlFile] } });
      await waitFor(() => expect(screen.getByRole("button", { name: "Import & open" })).toBeEnabled());
      await user.click(screen.getByRole("button", { name: "Import & open" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Could not import workspace: invalid svg payload");
      expect(screen.getByRole("dialog", { name: "Import workspace" })).toBeInTheDocument();
    });
  });

  describe("damaged workspace card (PAP-A-084)", () => {
    it("renders a damaged badge and error preview, blocks opening, and restricts the menu to raw JSON export, archive, and delete", async () => {
      const user = userEvent.setup();
      const onExportRaw = vi.fn();
      const damagedList: WorkspaceEntry[] = [
        ...workspaces,
        {
          id: "w-bad",
          name: "Broken checkout",
          nodes: 0,
          updatedAt: NOW - 120_000,
          error: 'nodes.bad: src "$gone" does not match an asset',
        },
      ];
      const { onOpen } = setup({ workspaces: damagedList, onExportRaw });

      const card = document.querySelector<HTMLElement>('li[data-workspace-id="w-bad"]')!;
      expect(card).toHaveAttribute("data-damaged", "");
      expect(within(card).getByText("Damaged")).toBeInTheDocument();
      expect(within(card).getByText('nodes.bad: src "$gone" does not match an asset')).toBeInTheDocument();
      expect(within(card).queryByRole("button", { name: "Broken checkout" })).toBeNull();
      expect(within(card).queryByRole("button", { name: /Favorite/ })).toBeNull();
      expect(within(card).queryByRole("button", { name: /Select Broken checkout/ })).toBeNull();

      await user.click(within(card).getByText("Broken checkout"));
      expect(onOpen).not.toHaveBeenCalled();

      await user.click(within(card).getByRole("button", { name: "More actions" }));
      const menu = await screen.findByRole("menu");
      const items = within(menu).getAllByRole("menuitem");
      expect(items).toHaveLength(3);
      expect(items[0]).toHaveTextContent("Export stored JSON");
      expect(items[1]).toHaveTextContent("Archive");
      expect(items[2]).toHaveTextContent(/^Delete/);
      for (const item of items) expect(item.querySelector("svg")).toBeNull();

      await user.click(within(menu).getByRole("menuitem", { name: "Export stored JSON" }));
      expect(onExportRaw).toHaveBeenCalledWith("w-bad", "Broken checkout");
    });
  });
});

function cleanupAll() {
  document.body.innerHTML = "";
}

describe("model", () => {
  it("filters by view and query", () => {
    expect(filterWorkspaces(workspaces, { kind: "workspaces" }, "").map((w) => w.id)).toEqual(["w1", "w2", "w3"]);
    expect(filterWorkspaces(workspaces, { kind: "archived" }, "").map((w) => w.id)).toEqual(["w4"]);
    expect(filterWorkspaces(workspaces, { kind: "project", id: "p1" }, "").map((w) => w.id)).toEqual(["w1", "w2"]);
    expect(filterWorkspaces(workspaces, { kind: "workspaces" }, "  APP ").map((w) => w.id)).toEqual(["w1"]);
    const withMeta: WorkspaceEntry[] = [
      { ...workspaces[0]!, favorited: true, lastOpenedAt: NOW - 60_000 },
      { ...workspaces[1]!, favorited: false, lastOpenedAt: NOW - 10_000 },
      { ...workspaces[2]!, favorited: true, lastOpenedAt: 0 },
      { ...workspaces[3]!, favorited: true, lastOpenedAt: NOW },
    ];
    expect(filterWorkspaces(withMeta, { kind: "favorites" }, "").map((w) => w.id)).toEqual(["w1", "w3"]);
    expect(filterWorkspaces(withMeta, { kind: "recent" }, "").map((w) => w.id)).toEqual(["w2", "w1"]);
    expect(filterWorkspaces(withMeta, { kind: "project", id: "p1" }, "", "favorites").map((w) => w.id)).toEqual(["w1"]);
  });

  it("formats relative times", () => {
    expect(relativeTime(NOW - 10_000, "en", "now", NOW)).toBe("now");
    expect(relativeTime(NOW - 3 * 60_000, "en", "now", NOW)).toBe("3 minutes ago");
    expect(relativeTime(NOW - 2 * 3600_000, "en", "now", NOW)).toBe("2 hours ago");
    expect(relativeTime(NOW - 86_400_000, "en", "now", NOW)).toBe("yesterday");
    expect(relativeTime(NOW - 40 * 86_400_000, "en", "now", NOW)).toMatch(/2026/);
  });
});
