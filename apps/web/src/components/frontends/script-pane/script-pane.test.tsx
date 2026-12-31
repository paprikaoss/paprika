import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ScriptPane } from "./script-pane";
import type { ScriptExecutionOutcome } from "./types";

const okOutcome = (mode: "dry-run" | "apply"): ScriptExecutionOutcome => ({
  mode,
  applied: mode === "apply",
  result: {
    ok: true,
    ops: [{ op: "update", id: "n1", props: { name: "Card 01" } }],
    logs: [{ level: "log", message: "Renamed 1 layer(s)." }],
    steps: 42,
    durationMs: 1,
    summary: { created: 0, updated: 1, deleted: 0, other: 0 },
  },
});

describe("ScriptPane", () => {
  it("runs a dry run and displays logs and op stats", async () => {
    const onRunScript = vi.fn(async (_source: string, mode: "dry-run" | "apply") => okOutcome(mode));
    render(
      <ScriptPane
        selectionCount={2}
        onRunScript={onRunScript}
        onListPlugins={vi.fn(async () => ({ root: "plugins", plugins: [] }))}
        onReadPlugin={vi.fn(async () => ({ name: "a", description: "", path: "a.js", source: "" }))}
        onClose={vi.fn()}
      />,
    );

    const user = userEvent.setup();
    expect(screen.getByTestId("script-pane-selection-pill")).toHaveTextContent("2 layers selected");

    await user.click(screen.getByTestId("script-pane-dry-run"));
    expect(onRunScript).toHaveBeenCalledWith(expect.stringContaining("paprika.selection"), "dry-run");
    expect(await screen.findByTestId("script-pane-output")).toHaveTextContent("Renamed 1 layer(s).");
    expect(screen.getByTestId("script-pane-output")).toHaveTextContent("1 ops · 42 steps · 1 ms");
  });

  it("loads a preset into the editor and runs apply", async () => {
    const onRunScript = vi.fn(async (_source: string, mode: "dry-run" | "apply") => okOutcome(mode));
    render(
      <ScriptPane
        selectionCount={0}
        onRunScript={onRunScript}
        onListPlugins={vi.fn(async () => ({ root: "plugins", plugins: [] }))}
        onReadPlugin={vi.fn(async () => ({ name: "a", description: "", path: "a.js", source: "" }))}
        onClose={vi.fn()}
      />,
    );

    const user = userEvent.setup();
    await user.click(screen.getByTestId("script-pane-tab-presets"));
    expect(await screen.findByTestId("script-pane-presets-list")).toHaveTextContent("Snap to 8 px grid");

    await user.click(screen.getByTestId("script-preset-open-snap-8px"));
    const editor = (await screen.findByTestId("script-pane-editor")) as HTMLTextAreaElement;
    expect(editor.value).toContain("const step = 8");

    await user.click(screen.getByTestId("script-pane-run"));
    expect(onRunScript).toHaveBeenCalledWith(expect.stringContaining("const step = 8"), "apply");
  });

  it("scans local plugins and opens a selected plugin into the editor", async () => {
    const onListPlugins = vi.fn(async () => ({
      root: "plugins",
      plugins: [
        { name: "Auto Grid", description: "Arrange frames", path: "auto-grid.js", size: 120 },
      ],
    }));
    const onReadPlugin = vi.fn(async () => ({
      name: "Auto Grid",
      description: "Arrange frames",
      path: "auto-grid.js",
      source: 'paprika.log("from local plugin");',
    }));

    render(
      <ScriptPane
        selectionCount={1}
        onRunScript={vi.fn(async (_source: string, mode: "dry-run" | "apply") => okOutcome(mode))}
        onListPlugins={onListPlugins}
        onReadPlugin={onReadPlugin}
        onClose={vi.fn()}
      />,
    );

    const user = userEvent.setup();
    await user.click(screen.getByTestId("script-pane-tab-plugins"));
    await user.click(screen.getByTestId("script-pane-plugins-scan"));
    expect(onListPlugins).toHaveBeenCalledWith("");
    expect(await screen.findByTestId("script-pane-plugins-list")).toHaveTextContent("Auto Grid");

    await user.click(screen.getByTestId("script-plugin-open-auto-grid.js"));
    expect(onReadPlugin).toHaveBeenCalledWith("auto-grid.js", "");
    expect(await screen.findByTestId("script-pane-editor")).toHaveValue('paprika.log("from local plugin");');
  });
});
