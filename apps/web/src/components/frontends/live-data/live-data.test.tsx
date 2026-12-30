import { applyOps, createDocument, inspectLiveDataBindings } from "@paprika/core";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { LiveDataDialog } from "./live-data-dialog";

function sampleDoc() {
  const doc = createDocument("Catalog");
  return applyOps(doc, [
    {
      op: "create",
      parentId: null,
      node: {
        type: "frame",
        id: "card",
        name: "Product Card",
        width: 300,
        height: 120,
        children: [
          { type: "text", id: "t1", name: "Title", text: "{{title}}" },
          { type: "text", id: "p1", name: "#price", text: "$0" },
        ],
      },
    },
  ]).doc;
}

describe("LiveDataDialog", () => {
  it("loads a URL through the owner callback, previews rows and bindings, and applies", async () => {
    const user = userEvent.setup();
    const doc = sampleDoc();
    const onLoadUrl = vi.fn(async () => ({
      body: JSON.stringify([
        { title: "Espresso", price: "$18.00" },
        { title: "Matcha", price: "$24.00" },
      ]),
    }));
    const onApply = vi.fn(async (_payload: unknown) => undefined);
    const onOpenChange = vi.fn();

    render(
      <LiveDataDialog
        open
        onOpenChange={onOpenChange}
        targetLabel="Product Card"
        hasTarget
        inspectBindings={(dataset, startRow) => inspectLiveDataBindings(doc, ["card"], dataset, startRow)}
        onLoadUrl={onLoadUrl}
        onApply={onApply}
      />,
    );

    await user.type(screen.getByTestId("live-data-url-input"), "https://api.example.com/coffee.json");
    await user.click(screen.getByTestId("live-data-load-url"));

    expect(onLoadUrl).toHaveBeenCalledWith({
      url: "https://api.example.com/coffee.json",
      allowLocal: false,
      authorization: undefined,
    });

    expect(await screen.findByTestId("live-data-preview")).toHaveTextContent("Espresso");
    expect(screen.getByTestId("live-data-bindings")).toHaveTextContent("2 bindings ready");

    await user.click(screen.getByTestId("live-data-apply"));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply.mock.calls[0]?.[0]).toMatchObject({
      mode: "fill",
      startRow: 0,
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("parses pasted CSV and switches to repeat mode before applying", async () => {
    const user = userEvent.setup();
    const doc = sampleDoc();
    const onApply = vi.fn(async (_payload: unknown) => undefined);

    render(
      <LiveDataDialog
        open
        onOpenChange={vi.fn()}
        targetLabel="Product Card"
        hasTarget
        inspectBindings={(dataset, startRow) => inspectLiveDataBindings(doc, ["card"], dataset, startRow)}
        onLoadUrl={vi.fn()}
        onApply={onApply}
      />,
    );

    await user.click(screen.getByRole("tab", { name: "Paste JSON / CSV" }));
    await user.type(screen.getByTestId("live-data-paste-input"), "title,price\nEspresso,$18\nMatcha,$24");
    await user.click(screen.getByTestId("live-data-parse-paste"));

    expect(screen.getByTestId("live-data-preview")).toHaveTextContent("CSV · 2 rows · 2 columns");
    await user.click(screen.getByRole("radio", { name: "Repeat template" }));
    await user.click(screen.getByTestId("live-data-apply"));

    expect(onApply).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "repeat",
        startRow: 0,
        maxRepeat: 2,
      }),
    );
  });
});
