import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { LibraryMoveDialog, type LibraryMoveDialogProps, type MovablePage } from "./index";

const pages: MovablePage[] = [
  { id: "guia", name: "Guide", components: 2 },
  { id: "icones", name: "Icons", components: 1 },
  { id: "app", name: "App", components: 0 },
];

function Harness(props: Partial<LibraryMoveDialogProps>) {
  const [selected, setSelected] = useState<string[]>(["guia"]);
  return <LibraryMoveDialog open onOpenChange={vi.fn()} pages={pages} selected={selected} onSelectedChange={setSelected} defaultName="Guide" onMove={vi.fn()} {...props} />;
}

afterEach(() => i18n.changeLanguage("en"));

describe("LibraryMoveDialog", () => {
  it("lists the pages with their components and moves the chosen ones under the typed name", async () => {
    const onMove = vi.fn();
    render(<Harness onMove={onMove} />);
    const dialog = screen.getByRole("dialog", { name: "Move to a new library" });
    expect(within(dialog).getByText("2 components")).toBeInTheDocument();
    expect(within(dialog).getByText("No components")).toBeInTheDocument();
    expect(within(dialog).getByRole("checkbox", { name: "Guide" })).toBeChecked();
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "Icons" }));
    const name = within(dialog).getByRole("textbox", { name: "Library name" });
    expect(name).toHaveValue("Guide");
    await userEvent.clear(name);
    await userEvent.type(name, "  Brand  ");
    await userEvent.click(within(dialog).getByRole("button", { name: "Move" }));
    expect(onMove).toHaveBeenCalledWith("Brand", ["guia", "icones"]);
  });

  it("cannot move pages without components, an empty name falls back to the page's", async () => {
    const onMove = vi.fn();
    render(<Harness onMove={onMove} />);
    await userEvent.click(screen.getByRole("checkbox", { name: "Guide" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "App" }));
    expect(screen.getByText(/have no component to share/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move" })).toBeDisabled();
    await userEvent.click(screen.getByRole("checkbox", { name: "Guide" }));
    await userEvent.clear(screen.getByRole("textbox", { name: "Library name" }));
    await userEvent.click(screen.getByRole("button", { name: "Move" }));
    expect(onMove).toHaveBeenCalledWith("Guide", ["guia", "app"]);
  });

  it("shows a failed move and disables the button while it runs; closed renders nothing", () => {
    const { rerender } = render(<Harness error="Server down" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Server down");
    rerender(<Harness pending />);
    expect(screen.getByRole("button", { name: "Move" })).toBeDisabled();
    rerender(<Harness open={false} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("speaks pt-BR", async () => {
    await i18n.changeLanguage("pt-BR");
    render(<Harness />);
    expect(screen.getByRole("dialog", { name: "Mover para biblioteca nova" })).toBeInTheDocument();
    expect(screen.getByText("2 componentes")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mover" })).toBeInTheDocument();
  });

  it("defaults to the workspace's project and allows switching to global", async () => {
    const onMove = vi.fn();
    render(<Harness project={{ id: "p1", name: "Suflex" }} onMove={onMove} />);
    const scope = screen.getByRole("combobox", { name: "Library scope" });
    await waitFor(() => expect(scope).toHaveTextContent("Project Suflex"));
    await userEvent.click(screen.getByRole("button", { name: "Move" }));
    expect(onMove).toHaveBeenLastCalledWith("Guide", ["guia"], "p1");

    await userEvent.click(scope);
    await userEvent.click(await screen.findByRole("option", { name: "All workspaces (no project)" }));
    await userEvent.click(screen.getByRole("button", { name: "Move" }));
    expect(onMove).toHaveBeenLastCalledWith("Guide", ["guia"], null);
  });
});
