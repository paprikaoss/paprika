import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeHttp, jsonResponse, renderRegions, serve } from "@/test/collab-harness";
import { ScriptPaneRegion } from "./script-pane";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ScriptPaneRegion", () => {
  it("stays unmounted until dialogs.scripts opens, runs a script via applyOps, and loads local plugins", async () => {
    const calls = fakeHttp({
      "POST /api/plugins/list": () =>
        jsonResponse({
          root: "plugins",
          plugins: [{ name: "Rename Hero", description: "Renames selected layer", path: "rename-hero.js", size: 64 }],
        }),
      "POST /api/plugins/read": () =>
        jsonResponse({
          name: "Rename Hero",
          description: "Renames selected layer",
          path: "rename-hero.js",
          source: 'for (const n of paprika.selection) { paprika.update(n.id, { name: "Hero Banner" }); } paprika.log("done");',
        }),
    });

    const view = await renderRegions({ regions: [["script-pane", <ScriptPaneRegion key="sp" />]] });
    serve(view.rig, view.doc);

    const targetId = Object.keys(view.doc.nodes).find((id) => view.doc.nodes[id]?.type !== "page")!;
    expect(screen.queryByTestId("script-pane")).toBeNull();

    act(() => {
      view.handle.current!.actions.select([targetId]);
      view.handle.current!.actions.openDialog("scripts");
    });

    const user = userEvent.setup();
    expect(await screen.findByTestId("script-pane")).toBeInTheDocument();

    // Scan and open local plugin
    await user.click(screen.getByTestId("script-pane-tab-plugins"));
    await user.click(screen.getByTestId("script-pane-plugins-scan"));
    expect(await screen.findByTestId("script-pane-plugins-list")).toHaveTextContent("Rename Hero");
    await user.click(screen.getByTestId("script-plugin-open-rename-hero.js"));
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(["POST /api/plugins/list", "POST /api/plugins/read"]);

    // Run & apply sends ops over the live WebSocket
    await user.click(await screen.findByTestId("script-pane-run"));
    const sent = await waitFor(() => {
      const msg = view.rig.sockets.last.sentOf("ops").at(-1);
      expect(msg).toBeDefined();
      return msg!;
    });
    expect(sent.ops).toEqual([{ op: "update", id: targetId, props: { name: "Hero Banner" } }]);

    act(() => view.rig.sockets.last.ack(sent.reqId, 2));
    expect(await screen.findByTestId("script-pane-output")).toHaveTextContent("done");
  });
});
