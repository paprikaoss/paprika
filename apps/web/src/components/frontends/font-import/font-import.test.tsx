import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { FontImportDialog, fontAssetSlug, type InspectedFontResult, type WorkspaceFontItem } from "./index";

afterEach(async () => {
  await i18n.changeLanguage("en");
});

const SAMPLE_INSTALLED: WorkspaceFontItem[] = [
  {
    key: "acme-brand-400",
    family: "Acme Brand",
    weight: 400,
    italic: false,
    format: "ttf",
    bytes: 145_408,
    fileName: "AcmeBrand-Regular.ttf",
    fsType: 0,
    embedding: "installable",
    noSubsetting: false,
  },
  {
    key: "editorial-400-italic",
    family: "Editorial Serif",
    weight: 400,
    italic: true,
    format: "woff2",
    bytes: 65_536,
    fileName: "Editorial-Italic.woff2",
  },
];

const SAMPLE_INSPECTED: InspectedFontResult = {
  name: "brand-display-700",
  family: "Brand Display",
  weight: 700,
  italic: false,
  format: "ttf",
  bytes: 196_000,
  fileName: "BrandDisplay-Bold.ttf",
  src: "data:font/ttf;base64,AAEAAA==",
  fsType: 0x0102,
  embedding: "restricted",
  noSubsetting: true,
  warnings: [
    'font "Brand Display" has OS/2 fsType=0x0102 (restricted license embedding): confirm your license permits embedding before sharing or exporting',
    'font "Brand Display" has OS/2 fsType=0x0102 (no subsetting): full font data must be preserved when exporting',
  ],
};

function setup(overrides: Partial<Parameters<typeof FontImportDialog>[0]> = {}) {
  const onOpenChange = vi.fn();
  const onInspectFile = vi.fn().mockResolvedValue(SAMPLE_INSPECTED);
  const onImportFonts = vi.fn().mockResolvedValue(undefined);
  const onRemoveFont = vi.fn().mockResolvedValue(undefined);
  const view = render(
    <FontImportDialog
      open
      onOpenChange={onOpenChange}
      fonts={[]}
      onInspectFile={onInspectFile}
      onImportFonts={onImportFonts}
      onRemoveFont={onRemoveFont}
      {...overrides}
    />,
  );
  return { ...view, onOpenChange, onInspectFile, onImportFonts, onRemoveFont };
}

describe("fontAssetSlug", () => {
  it("normalizes family names and avoids reserved keys", () => {
    expect(fontAssetSlug("Acme Brand!", 700, true)).toBe("acme-brand-700-italic");
    expect(fontAssetSlug("__proto__", 400, false)).toBe("font-400");
  });
});

describe("FontImportDialog", () => {
  it("renders empty state when no fonts are imported", () => {
    setup();
    expect(screen.getByRole("heading", { name: "Workspace fonts" })).toBeInTheDocument();
    expect(screen.getByText("No fonts imported")).toBeInTheDocument();
  });

  it("lists installed workspace fonts with license tags and removes a font", async () => {
    const user = userEvent.setup();
    const { onRemoveFont } = setup({ fonts: SAMPLE_INSTALLED });
    expect(screen.getByText("Fonts in this workspace (2)")).toBeInTheDocument();
    expect(screen.getByText("Installable")).toBeInTheDocument();
    expect(screen.getByText("Browser only (WOFF2)")).toBeInTheDocument();

    const removeBtn = screen.getByRole("button", { name: "Remove Acme Brand 400" });
    await user.click(removeBtn);
    expect(onRemoveFont).toHaveBeenCalledWith("acme-brand-400", "Acme Brand");
  });

  it("inspects selected files, displays OS/2 fsType warnings, allows metadata edits, and commits", async () => {
    const user = userEvent.setup();
    const { onInspectFile, onImportFonts, onOpenChange } = setup();

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    const file = new File([new Uint8Array([0, 1, 0, 0])], "BrandDisplay-Bold.ttf", { type: "font/ttf" });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(onInspectFile).toHaveBeenCalledWith(file));
    expect(await screen.findByRole("heading", { name: "Review fonts before importing" })).toBeInTheDocument();
    expect(screen.getByText("fsType 0x0102 · Restricted")).toBeInTheDocument();
    expect(screen.getByText("License and rendering notices (2 warnings)")).toBeInTheDocument();

    const familyInput = screen.getByLabelText("Family");
    await user.clear(familyInput);
    await user.type(familyInput, "Custom Display");

    await user.click(screen.getByRole("button", { name: "Import 1 font" }));
    await waitFor(() => expect(onImportFonts).toHaveBeenCalledOnce());
    const [payload, families] = onImportFonts.mock.calls[0]!;
    expect(families).toEqual(["Custom Display"]);
    expect(payload["custom-display-700"]).toMatchObject({
      family: "Custom Display",
      weight: 700,
      italic: false,
      format: "ttf",
      fsType: 0x0102,
      embedding: "restricted",
      noSubsetting: true,
      fileName: "BrandDisplay-Bold.ttf",
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows an error alert when inspection fails", async () => {
    const onInspectFile = vi.fn().mockRejectedValue(new Error("unrecognized font format"));
    setup({ onInspectFile });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([new Uint8Array([1, 2, 3])], "broken.ttf", { type: "font/ttf" });
    fireEvent.change(input, { target: { files: [file] } });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("broken.ttf: unrecognized font format");
  });

  it("renders in Portuguese", async () => {
    await i18n.changeLanguage("pt-BR");
    setup({ fonts: SAMPLE_INSTALLED });
    expect(screen.getByRole("heading", { name: "Fontes do workspace" })).toBeInTheDocument();
    expect(screen.getByText("Fontes neste workspace (2)")).toBeInTheDocument();
    expect(screen.getByText("Instalável")).toBeInTheDocument();
    expect(screen.getByText("Só navegador (WOFF2)")).toBeInTheDocument();
  });
});
