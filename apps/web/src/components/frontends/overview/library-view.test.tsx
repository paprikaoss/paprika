import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { favoriteLibrariesCount, filterLibraries, Overview, type LibraryEntry, type OverviewProps, type WorkspaceEntry } from "./index";

const NOW = Date.UTC(2026, 11, 4, 12, 0, 0);
const workspaces: WorkspaceEntry[] = [{ id: "w1", name: "App", nodes: 3, updatedAt: NOW }];
const libraries: LibraryEntry[] = [
  { id: "l1", name: "Marca Paprika", description: "Brand controls", components: 25, version: 3, loadedBy: 5, updatedAt: NOW },
  { id: "l2", name: "Ícones", components: 1, version: 0, loadedBy: 0, updatedAt: NOW },
  { id: "l3", name: "Old", components: 4, version: 1, loadedBy: 0, updatedAt: NOW, archived: true },
];

function setup(props: Partial<OverviewProps> = {}) {
  const h = {
    onOpen: vi.fn(),
    onCreate: vi.fn<OverviewProps["onCreate"]>(),
    onCreateLibrary: vi.fn<NonNullable<OverviewProps["onCreateLibrary"]>>(),
    onRename: vi.fn<OverviewProps["onRename"]>(),
    onDelete: vi.fn<OverviewProps["onDelete"]>(),
    onArchive: vi.fn<OverviewProps["onArchive"]>(),
    onRestore: vi.fn<OverviewProps["onRestore"]>(),
    onToggleFavorite: vi.fn<NonNullable<OverviewProps["onToggleFavorite"]>>(),
    onChangeCover: vi.fn<OverviewProps["onChangeCover"]>(),
    onMoveToProject: vi.fn<OverviewProps["onMoveToProject"]>(),
  };
  render(<Overview workspaces={workspaces} libraries={libraries} now={NOW} {...h} {...props} />);
  return h;
}

const libraryCard = (id: string) => document.querySelector(`li[data-library-id="${id}"]`) as HTMLElement;

afterEach(cleanup);

describe("Overview libraries", () => {
  it("marks a library from outside as read only on its card", async () => {
    const user = userEvent.setup();
    setup({ libraries: [{ id: "l9", name: "Ícones Lúcidos", components: 312, version: 4, loadedBy: 0, updatedAt: NOW, fromOutside: true }] });
    await user.click(screen.getByRole("button", { name: /Libraries/ }));
    expect(within(libraryCard("l9")).getByText(/From outside · read only/)).toBeInTheDocument();
  });

  it("offers Libraries in the sidebar with the count of libraries that are not archived", () => {
    setup();
    const nav = screen.getByRole("button", { name: /Libraries/ });
    expect(nav).toHaveTextContent("2");
  });

  it("hides the Libraries entry when the owner gives no libraries", () => {
    setup({ libraries: undefined });
    expect(screen.queryByRole("button", { name: /Libraries/ })).not.toBeInTheDocument();
  });

  it("lists libraries with version, component count and how many workspaces load them, and opens one on click", async () => {
    const user = userEvent.setup();
    const h = setup({ defaultView: { kind: "libraries" } });
    expect(screen.getByRole("heading", { level: 1, name: "Libraries" })).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Libraries" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(libraryCard("l1")).getByText("v3")).toBeInTheDocument();
    expect(within(libraryCard("l1")).getByText("25 components")).toBeInTheDocument();
    expect(within(libraryCard("l1")).getByText("Loaded in 5 workspaces")).toBeInTheDocument();
    expect(within(libraryCard("l2")).getByText("not published")).toBeInTheDocument();
    expect(within(libraryCard("l2")).getByText("1 component")).toBeInTheDocument();
    expect(within(libraryCard("l2")).getByText("Not loaded yet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Marca Paprika" }));
    expect(h.onOpen).toHaveBeenCalledWith("l1");
  });

  it("creates a library from the libraries view, not a workspace", async () => {
    const user = userEvent.setup();
    const h = setup({ defaultView: { kind: "libraries" } });
    await user.click(screen.getByRole("button", { name: "New library" }));
    await user.type(screen.getByRole("textbox", { name: "Library name" }), "Kit");
    await user.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(h.onCreateLibrary).toHaveBeenCalledWith("Kit"));
    expect(h.onCreate).not.toHaveBeenCalled();
  });

  it("shows the failure when creating a library fails", async () => {
    const user = userEvent.setup();
    setup({ defaultView: { kind: "libraries" }, onCreateLibrary: () => Promise.reject(new Error("disk full")) });
    await user.click(screen.getByRole("button", { name: "New library" }));
    await user.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not create the library: disk full");
  });

  it("filters libraries by name or description and shows its own empty states", async () => {
    const user = userEvent.setup();
    setup({ defaultView: { kind: "libraries" } });
    await user.type(screen.getByRole("searchbox", { name: "Search workspaces" }), "brand");
    expect(within(screen.getByRole("list", { name: "Libraries" })).getAllByRole("listitem")).toHaveLength(1);
    await user.type(screen.getByRole("searchbox", { name: "Search workspaces" }), "zzz");
    expect(screen.getByText("No libraries match your search.")).toBeInTheDocument();
    cleanup();
    setup({ defaultView: { kind: "libraries" }, libraries: [] });
    expect(screen.getByText(/No libraries yet/)).toBeInTheDocument();
  });

  it("shows the libraries' own loading and error", () => {
    setup({ defaultView: { kind: "libraries" }, librariesError: "offline" });
    expect(screen.getByRole("alert")).toHaveTextContent("offline");
  });

  it("filterLibraries drops archived ones", () => {
    expect(filterLibraries(libraries, "").map((l) => l.id)).toEqual(["l1", "l2"]);
  });
  it("the card menu renames, archives and deletes a library; a loaded one cannot be deleted, only archived", async () => {
    const user = userEvent.setup();
    const h = setup({ defaultView: { kind: "libraries" }, confirmDeleteByName: false });
    await user.click(within(libraryCard("l1")).getByRole("button", { name: "More actions" }));
    const used = screen.getByRole("menuitem", { name: "Delete (used in 5)" });
    expect(used).toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByRole("menuitem", { name: "Archive" }));
    await waitFor(() => expect(h.onArchive).toHaveBeenCalledWith("l1"));

    await user.click(within(libraryCard("l2")).getByRole("button", { name: "More actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    const field = within(libraryCard("l2")).getByRole("textbox");
    await user.clear(field);
    await user.type(field, "Ícones v2{Enter}");
    await waitFor(() => expect(h.onRename).toHaveBeenCalledWith("l2", "Ícones v2"));

    await user.click(within(libraryCard("l2")).getByRole("button", { name: "More actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = screen.getByRole("alertdialog", { name: "Delete “Ícones”?" });
    expect(dialog).toHaveTextContent("The library, its published versions and the undo history will be erased.");
    await user.click(within(dialog).getByRole("button", { name: "Delete library" }));
    await waitFor(() => expect(h.onDelete).toHaveBeenCalledWith("l2"));
  });

  it("archived libraries show under Archived, counted in the sidebar, and restore from their menu", async () => {
    const user = userEvent.setup();
    const h = setup({ defaultView: { kind: "archived" } });
    expect(screen.getByRole("button", { name: /Archived/ })).toHaveTextContent("1");
    expect(screen.getByText("1 archived library.")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Archived libraries" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(libraryCard("l3")).getByText("archived")).toBeInTheDocument();
    await user.click(within(libraryCard("l3")).getByRole("button", { name: "More actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Restore" }));
    await waitFor(() => expect(h.onRestore).toHaveBeenCalledWith("l3"));
  });

  it("shows project-scoped libraries inside their project and in Libraries with a project badge, and moves them via the card menu", async () => {
    const user = userEvent.setup();
    const projects = [
      { id: "p1", name: "Suflex" },
      { id: "p2", name: "Paprika" },
    ];
    const projWorkspaces: WorkspaceEntry[] = [{ id: "w1", name: "App Mobile", nodes: 12, updatedAt: NOW, projectId: "p1" }];
    const projLibraries: LibraryEntry[] = [
      { id: "l1", name: "UI Kit Suflex", components: 10, version: 2, loadedBy: 1, updatedAt: NOW, projectId: "p1" },
      { id: "l2", name: "Global Icons", components: 5, version: 1, loadedBy: 0, updatedAt: NOW, projectId: null },
    ];
    const h = setup({ defaultView: { kind: "libraries" }, projects, workspaces: projWorkspaces, libraries: projLibraries });

    // Libraries view shows project badge on scoped library and omits it on global library.
    expect(within(libraryCard("l1")).getByText("Suflex")).toBeInTheDocument();
    expect(within(libraryCard("l2")).queryByText("Suflex")).toBeNull();

    // Move library to another project via card menu.
    await user.click(within(libraryCard("l2")).getByRole("button", { name: "More actions" }));
    await user.hover(screen.getByRole("menuitem", { name: "Move to project" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Suflex" }));
    await waitFor(() => expect(h.onMoveToProject).toHaveBeenCalledWith("l2", "p1"));

    // Navigate to project view: sidebar counts both workspaces and libraries, and main area shows Project libraries section.
    const projNav = screen.getByRole("navigation", { name: "Projects" });
    const projBtn = within(projNav).getByRole("button", { name: /Suflex/ });
    expect(projBtn).toHaveTextContent("2");
    await user.click(projBtn);
    expect(screen.getByRole("heading", { level: 2, name: "Project libraries" })).toBeInTheDocument();
    expect(screen.getByText("Available only to workspaces in Suflex.")).toBeInTheDocument();
    expect(libraryCard("l1")).toBeInTheDocument();
    expect(document.querySelector('li[data-library-id="l2"]')).toBeNull();

    // Creating a library from inside the project defaults to that project.
    await user.click(screen.getByRole("button", { name: "New library" }));
    await user.type(screen.getByRole("textbox", { name: "Library name" }), "Forms Kit");
    await user.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(h.onCreateLibrary).toHaveBeenCalledWith("Forms Kit", "p1"));
  });

  it("favorites and unfavorites a library via its star button and card menu", async () => {
    const user = userEvent.setup();
    const mixed: LibraryEntry[] = [
      { ...libraries[0]!, favorited: true },
      { ...libraries[1]!, favorited: false },
    ];
    const h = setup({ defaultView: { kind: "libraries" }, libraries: mixed });

    const favStar = within(libraryCard("l1")).getByRole("button", { name: "Remove favorite" });
    expect(favStar).toHaveAttribute("aria-pressed", "true");
    await user.click(favStar);
    await waitFor(() => expect(h.onToggleFavorite).toHaveBeenCalledWith("l1", false));

    const unfavStar = within(libraryCard("l2")).getByRole("button", { name: "Favorite" });
    expect(unfavStar).toHaveAttribute("aria-pressed", "false");
    await user.click(unfavStar);
    await waitFor(() => expect(h.onToggleFavorite).toHaveBeenCalledWith("l2", true));

    await user.click(within(libraryCard("l1")).getByRole("button", { name: "More actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Remove favorite" }));
    await waitFor(() => expect(h.onToggleFavorite).toHaveBeenLastCalledWith("l1", false));
  });

  it("filters libraries by All / Favorites and shows a dedicated empty state", async () => {
    const user = userEvent.setup();
    const mixed: LibraryEntry[] = [
      { ...libraries[0]!, favorited: true },
      { ...libraries[1]!, favorited: false },
      { ...libraries[2]!, favorited: true },
    ];
    expect(favoriteLibrariesCount(mixed)).toBe(1);
    expect(filterLibraries(mixed, "", "favorites").map((l) => l.id)).toEqual(["l1"]);

    setup({ defaultView: { kind: "libraries" }, libraries: mixed });
    const filter = screen.getByRole("radiogroup", { name: "Filter libraries" });
    expect(within(screen.getByRole("list", { name: "Libraries" })).getAllByRole("listitem")).toHaveLength(2);

    await user.click(within(filter).getByRole("radio", { name: "Favorites" }));
    const favList = screen.getByRole("list", { name: "Libraries" });
    expect(within(favList).getAllByRole("listitem")).toHaveLength(1);
    expect(within(favList).getByText("Marca Paprika")).toBeInTheDocument();

    cleanup();
    setup({ defaultView: { kind: "libraries" }, libraries: [{ ...libraries[1]!, favorited: false }] });
    await user.click(within(screen.getByRole("radiogroup", { name: "Filter libraries" })).getByRole("radio", { name: "Favorites" }));
    expect(screen.getByText("No favorite libraries yet.")).toBeInTheDocument();
  });

  it("includes favorited libraries in the sidebar Favorites count and Favorites view alongside workspaces", async () => {
    const user = userEvent.setup();
    const favWorkspaces: WorkspaceEntry[] = [{ id: "w1", name: "App", nodes: 3, updatedAt: NOW, favorited: true }];
    const mixedLibs: LibraryEntry[] = [
      { ...libraries[0]!, favorited: true },
      { ...libraries[1]!, favorited: false },
      { ...libraries[2]!, favorited: true },
    ];
    setup({ workspaces: favWorkspaces, libraries: mixedLibs });

    const favNav = screen.getByRole("button", { name: /Favorites/ });
    expect(favNav).toHaveTextContent("2");

    await user.click(favNav);
    expect(screen.getByRole("heading", { level: 1, name: "Favorites" })).toBeInTheDocument();
    expect(screen.getByText("1 favorite workspace. 1 favorite library.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Workspaces" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Libraries" })).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Workspaces" })).getAllByRole("listitem")).toHaveLength(1);
    expect(within(screen.getByRole("list", { name: "Favorite libraries" })).getAllByRole("listitem")).toHaveLength(1);
    expect(within(libraryCard("l1")).getByText("Marca Paprika")).toBeInTheDocument();
  });

  it("shows favorited libraries alone in Favorites view when no workspaces are favorited", () => {
    const mixedLibs: LibraryEntry[] = [{ ...libraries[0]!, favorited: true }];
    setup({ defaultView: { kind: "favorites" }, workspaces, libraries: mixedLibs });
    expect(screen.getByText("1 favorite library.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 2, name: "Workspaces" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 2, name: "Libraries" })).not.toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Favorite libraries" })).getAllByRole("listitem")).toHaveLength(1);
  });
});
