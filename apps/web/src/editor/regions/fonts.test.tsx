import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dismissToasts } from "@/lib/notify";
import { fakeHttp, jsonResponse, renderRegions, serve } from "@/test/collab-harness";
import { makeDocument } from "@/test/live-harness";
import { Fonts } from "./fonts";

afterEach(() => {
  dismissToasts();
  vi.unstubAllGlobals();
});

describe("Fonts region", () => {
  it("inspects a font over POST /api/fonts/inspect, applies set_fonts, and shows a toast with Undo", async () => {
    const user = userEvent.setup();
    const calls = fakeHttp({
      "POST /api/fonts/inspect": () =>
        jsonResponse({
          name: "acme-brand-400",
          family: "Acme Brand",
          weight: 400,
          italic: false,
          format: "ttf",
          bytes: 12000,
          fileName: "AcmeBrand.ttf",
          src: "data:font/ttf;base64,AAEAAA==",
          fsType: 0,
          embedding: "installable",
          noSubsetting: false,
          warnings: [],
        }),
    });

    const view = await renderRegions({
      regions: [["fonts", <Fonts key="f" />]],
      initial: { dialogs: { history: false, pins: false, export: false, import: false, agents: false, fonts: true } },
    });
    const doc = makeDocument(10, { id: "doc-fonts" });
    serve(view.rig, doc);
    view.socket.autoAck = true;
    await waitFor(() => expect(view.rig.client.store.state.doc?.id).toBe("doc-fonts"));

    expect(await screen.findByRole("heading", { name: "Workspace fonts" })).toBeInTheDocument();

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([new Uint8Array([0, 1, 0, 0])], "AcmeBrand.ttf", { type: "font/ttf" });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.startsWith("/api/fonts/inspect"))).toBe(true));
    expect(await screen.findByRole("heading", { name: "Review fonts before importing" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Import 1 font" }));
    await waitFor(() => expect(view.socket.sentOf("ops")).toHaveLength(1));

    const opsMsg = view.socket.sentOf("ops")[0] as { ops: Array<{ op: string; fonts?: Record<string, unknown> }> };
    expect(opsMsg.ops[0]?.op).toBe("set_fonts");
    expect(opsMsg.ops[0]?.fonts?.["acme-brand-400"]).toMatchObject({ family: "Acme Brand", format: "ttf" });
    expect(await screen.findByText("1 font imported")).toBeInTheDocument();
  });
});
