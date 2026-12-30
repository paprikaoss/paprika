import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeHttp, jsonResponse, renderRegions, serve } from "@/test/collab-harness";
import { CodeComponents } from "./code-components";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("CodeComponents region", () => {
  it("stays unmounted until dialogs.codeComponents opens and inserts a code EmbedNode via applyOps", async () => {
    const calls = fakeHttp({
      "POST /api/code-components/scan": () =>
        jsonResponse({
          root: "repo",
          allowedRoots: ["repo"],
          components: [
            {
              name: "PricingCard",
              modulePath: "src/PricingCard.tsx",
              framework: "react",
              exportKind: "named",
              props: [{ name: "plan", type: "string", defaultValue: "Pro" }],
              previewUrl: "/api/code-components/preview?module=src%2FPricingCard.tsx&component=PricingCard",
            },
          ],
        }),
    });

    const view = await renderRegions({ regions: [["code-components", <CodeComponents key="cc" />]] });
    serve(view.rig, view.doc);

    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => view.handle.current!.actions.openDialog("codeComponents"));

    const user = userEvent.setup();
    await user.click(await screen.findByTestId("code-components-scan"));
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(["POST /api/code-components/scan"]);
    expect(await screen.findByTestId("code-components-list")).toHaveTextContent("<PricingCard />");

    await user.click(screen.getByTestId("code-components-insert"));
    const sent = await waitFor(() => {
      const msg = view.rig.sockets.last.sentOf("ops").at(-1);
      expect(msg).toBeDefined();
      return msg!;
    });
    expect(sent.ops[0]).toMatchObject({
      op: "create",
      node: expect.objectContaining({
        type: "embed",
        kind: "code",
        component: "PricingCard",
        modulePath: "src/PricingCard.tsx",
        props: { plan: "Pro" },
      }),
    });

    act(() => view.rig.sockets.last.ack(sent.reqId, 2));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
