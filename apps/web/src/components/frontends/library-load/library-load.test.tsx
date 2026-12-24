import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { filterLoadable, LibraryLoadDialog, type LibraryLoadDialogProps, type LoadableLibrary } from "./index";

const libraries: LoadableLibrary[] = [
  { id: "brand", name: "Marca Paprika", version: 3, components: 25, loaded: false },
  { id: "icons", name: "Ícones", version: 1, components: 16, loaded: true },
  { id: "draft", name: "Rascunho", version: 0, components: 2, loaded: false },
];

function setup(props: Partial<LibraryLoadDialogProps> = {}) {
  const handlers = { onOpenChange: vi.fn(), onSelectedChange: vi.fn(), onLoad: vi.fn() };
  const view = render(<LibraryLoadDialog open libraries={libraries} selected={[]} conflicts={[]} {...handlers} {...props} />);
  return { ...handlers, ...view };
}

afterEach(() => i18n.changeLanguage("en"));

describe("filterLoadable", () => {
  it("matches the name ignoring accents and case", () => {
    expect(filterLoadable(libraries, "icones").map((l) => l.id)).toEqual(["icons"]);
    expect(filterLoadable(libraries, "  ").map((l) => l.id)).toEqual(["brand", "icons", "draft"]);
  });
});

describe("LibraryLoadDialog", () => {
  it("lists the libraries: loaded ones checked and fixed, unpublished ones disabled; ticking one asks the owner", async () => {
    const { onSelectedChange } = setup();
    const dialog = screen.getByRole("dialog", { name: "Load library" });
    const brand = within(dialog).getByRole("checkbox", { name: "Marca Paprika · v3" });
    expect(brand).not.toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: "Ícones · v1" })).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: "Ícones · v1" })).toHaveAttribute("aria-disabled", "true");
    expect(within(dialog).getByRole("checkbox", { name: "Rascunho" })).toHaveAttribute("aria-disabled", "true");
    expect(within(dialog).getByText("25 components")).toBeInTheDocument();
    expect(within(dialog).getByText("Already loaded here")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Load" })).toBeDisabled();
    await userEvent.click(brand);
    expect(onSelectedChange).toHaveBeenCalledWith(["brand"]);
  });

  it("loads the ticked libraries; with conflicts it asks how to resolve them and sends the policy", async () => {
    const { onLoad, rerender, onOpenChange, onSelectedChange } = setup({ selected: ["brand"] });
    await userEvent.click(screen.getByRole("button", { name: "Load" }));
    expect(onLoad).toHaveBeenLastCalledWith(["brand"], undefined);
    rerender(<LibraryLoadDialog open libraries={libraries} selected={["brand"]} conflicts={[{ token: "red", library: "Marca Paprika" }, { token: "line", library: "Marca Paprika" }]} onOpenChange={onOpenChange} onSelectedChange={onSelectedChange} onLoad={onLoad} />);
    expect(screen.getByText(/2 tokens have the same name and another value here \(red, line\)/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Load" }));
    expect(onLoad).toHaveBeenLastCalledWith(["brand"], "prefix");
    await userEvent.click(screen.getByRole("combobox", { name: "Same-name tokens" }));
    await userEvent.click(await screen.findByRole("option", { name: "Keep this workspace's values" }));
    await userEvent.click(screen.getByRole("button", { name: "Load" }));
    expect(onLoad).toHaveBeenLastCalledWith(["brand"], "keep-local");
  });

  it("waits for the conflicts, shows errors and the empty states", () => {
    const { rerender, onOpenChange, onSelectedChange, onLoad } = setup({ selected: ["brand"], conflictsLoading: true });
    expect(screen.getByRole("button", { name: "Load" })).toBeDisabled();
    const base = { open: true, selected: ["brand"], conflicts: [], onOpenChange, onSelectedChange, onLoad };
    rerender(<LibraryLoadDialog {...base} libraries={libraries} error="library not loaded" />);
    expect(screen.getByRole("alert")).toHaveTextContent("library not loaded");
    rerender(<LibraryLoadDialog {...base} libraries={[]} />);
    expect(screen.getByText(/No library yet/)).toBeInTheDocument();
    rerender(<LibraryLoadDialog {...base} libraries={libraries} loadError="Server down" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Server down");
  });

  it("filters by the search and speaks Portuguese", async () => {
    await i18n.changeLanguage("pt-BR");
    setup();
    const dialog = screen.getByRole("dialog", { name: "Carregar biblioteca" });
    await userEvent.type(within(dialog).getByRole("searchbox", { name: "Buscar bibliotecas" }), "marca");
    expect(within(dialog).getAllByRole("checkbox").map((c) => c.getAttribute("aria-label") ?? c.closest("label")?.textContent)).toEqual(["Marca Paprika · v3"]);
    expect(within(dialog).getByText("25 componentes")).toBeInTheDocument();
    await userEvent.type(within(dialog).getByRole("searchbox", { name: "Buscar bibliotecas" }), "zzz");
    expect(within(dialog).getByText("Nenhuma biblioteca encontrada.")).toBeInTheDocument();
  });

  it("shows the project scope on project-scoped libraries", () => {
    setup({
      libraries: [{ id: "proj-lib", name: "Suflex UI", version: 2, components: 8, loaded: false, projectName: "Suflex" }],
    });
    expect(screen.getByText("Project Suflex · 8 components")).toBeInTheDocument();
  });

  it("shows a star indicator on favorited libraries in English and Portuguese", async () => {
    const favLibs: LoadableLibrary[] = [
      { id: "brand", name: "Marca Paprika", version: 3, components: 25, loaded: false, favorited: true },
      { id: "icons", name: "Ícones", version: 1, components: 16, loaded: false, favorited: false },
    ];
    const { rerender, onOpenChange, onSelectedChange, onLoad } = setup({ libraries: favLibs });
    const dialog = screen.getByRole("dialog", { name: "Load library" });
    expect(within(dialog).getAllByRole("img", { name: "Favorite library" })).toHaveLength(1);
    await i18n.changeLanguage("pt-BR");
    rerender(<LibraryLoadDialog open libraries={favLibs} selected={[]} conflicts={[]} onOpenChange={onOpenChange} onSelectedChange={onSelectedChange} onLoad={onLoad} />);
    expect(within(screen.getByRole("dialog", { name: "Carregar biblioteca" })).getAllByRole("img", { name: "Biblioteca favorita" })).toHaveLength(1);
  });
});
