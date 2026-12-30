import { applyOps, firstPage } from "@paprika/core";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeHttp, jsonResponse, renderRegions, serve } from "@/test/collab-harness";
import { LiveData } from "./live-data";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("LiveData region", () => {
  it("stays unmounted until dialogs.liveData opens and applies fetched rows via LiveProvider ops", async () => {
    const calls = fakeHttp({
      "POST /api/live-data/fetch": () =>
        jsonResponse({
          url: "https://api.example.com/items.json",
          resolvedUrl: "https://api.example.com/items.json",
          status: 200,
          contentType: "application/json",
          bytes: 58,
          body: JSON.stringify([{ title: "Espresso Blend", price: "$18.00" }]),
        }),
    });

    const view = await renderRegions({ regions: [["live-data", <LiveData key="ld" />]] });
    const withCard = applyOps(view.doc, [
      {
        op: "create",
        parentId: firstPage(view.doc)?.id ?? null,
        node: {
          type: "frame",
          id: "card-ld",
          name: "Product Card",
          width: 300,
          height: 120,
          children: [
            { type: "text", id: "ld-title", name: "Title", text: "{{title}}" },
            { type: "text", id: "ld-price", name: "#price", text: "$0" },
          ],
        },
      },
    ]).doc;
    serve(view.rig, withCard);

    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => {
      view.handle.current!.actions.select(["card-ld"]);
      view.handle.current!.actions.openDialog("liveData");
    });

    const user = userEvent.setup();
    await user.type(await screen.findByTestId("live-data-url-input"), "https://api.example.com/items.json");
    await user.click(screen.getByTestId("live-data-load-url"));

    expect(await screen.findByTestId("live-data-preview")).toHaveTextContent("Espresso Blend");
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(["POST /api/live-data/fetch"]);

    await user.click(screen.getByTestId("live-data-apply"));
    const sent = await waitFor(() => {
      const msg = view.rig.sockets.last.sentOf("ops").at(-1);
      expect(msg).toBeDefined();
      return msg!;
    });

    expect(sent.ops).toEqual([
      { op: "update", id: "ld-title", props: { text: "Espresso Blend" } },
      { op: "update", id: "ld-price", props: { text: "$18.00" } },
    ]);

    act(() => {
      view.rig.sockets.last.ack(sent.reqId, 2);
    });

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
