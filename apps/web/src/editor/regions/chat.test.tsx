import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeHttp, jsonResponse, renderRegions, serve } from "@/test/collab-harness";
import { ChatRegion } from "./chat";

afterEach(() => vi.restoreAllMocks());

describe("ChatRegion", () => {
  it("opens from the collapsed pill, lists messages, posts a reply, and increments unread when collapsed", async () => {
    const user = userEvent.setup();
    const messages = [
      {
        id: "c1",
        seq: 1,
        workspaceId: "doc-1",
        author: "agent:claude",
        to: "people",
        text: "Updated the hero frame.",
        nodeIds: ["n1"],
        nodes: [{ id: "n1", name: "Node 1" }],
        createdAt: Date.now() - 120_000,
        rev: 1,
      },
    ];
    const calls = fakeHttp({
      "GET /api/chat": () => jsonResponse({ messages, rev: messages.length, hasMore: false }),
      "POST /api/chat": (call) => {
        const body = (call.body ?? {}) as { text: string; to?: string; nodeIds?: string[] };
        const created = {
          id: `c${messages.length + 1}`,
          seq: messages.length + 1,
          workspaceId: "doc-1",
          author: "user",
          to: body.to ?? "",
          text: body.text,
          nodeIds: body.nodeIds ?? [],
          nodes: (body.nodeIds ?? []).map((id) => ({ id, name: id })),
          createdAt: Date.now(),
          rev: messages.length + 1,
        };
        messages.push(created);
        return jsonResponse({ message: created, rev: created.rev }, 201);
      },
    });

    const view = await renderRegions({ regions: [["chat", <ChatRegion key="c" />]] });
    serve(view.rig, view.doc);

    // Collapsed initially; incoming WS chat event increments unread badge without fetching /api/chat.
    const trigger = await screen.findByRole("button", { name: "Open workspace chat" });
    expect(calls.filter((c) => c.url.startsWith("/api/chat"))).toHaveLength(0);

    act(() => view.rig.push({ type: "chat", workspaceId: "doc-1", rev: 1 }));
    expect(trigger).toHaveTextContent("1");

    // Clicking opens the dock, clears unread, and loads messages.
    await user.click(trigger);
    expect(await screen.findByText("Updated the hero frame.")).toBeInTheDocument();

    // Clicking a node citation chip selects and focuses that node in editor store.
    await user.click(screen.getByRole("button", { name: "Select Node 1 on canvas" }));
    expect(view.handle.current?.state.selection).toEqual(["n1"]);

    // Sending a message posts to POST /api/chat and appends it.
    const input = screen.getByRole("textbox", { name: "Chat message" });
    await user.type(input, "Looks great!{Enter}");
    await waitFor(() => expect(screen.getByText("Looks great!")).toBeInTheDocument());
    expect(calls.some((c) => c.method === "POST" && c.url === "/api/chat")).toBe(true);

    // Ephemeral typing event shows live activity strip.
    act(() => view.rig.push({ type: "chat_activity", workspaceId: "doc-1", actor: "Ana", state: "typing" }));
    expect(screen.getByText("Ana is typing…")).toBeInTheDocument();
  });

  it("enforces read-only mode for viewer role and allows commenter role", async () => {
    fakeHttp({
      "GET /api/chat": () => jsonResponse({ messages: [], rev: 0, hasMore: false }),
    });
    const view = await renderRegions({
      regions: [["chat", <ChatRegion key="c" />]],
      initial: { dialogs: { chat: true } },
    });
    serve(view.rig, view.doc);

    // Viewer on shared workspace sees read-only strip.
    act(() =>
      view.rig.push({
        type: "team",
        status: {
          id: "me",
          name: "laptop",
          fingerprint: "A",
          team: { id: "t", name: "Team", role: "viewer", members: [{ key: "me", name: "Me", role: "viewer", you: true }], removed: [], member: true, canRemove: false },
          peers: [],
          docs: [{ id: "doc-1", shared: true }],
          rejected: 0,
        },
      }),
    );
    expect(await screen.findByText(/Your role is viewer/)).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Chat message" })).not.toBeInTheDocument();

    // Commenter on shared workspace gets the full composer.
    act(() =>
      view.rig.push({
        type: "team",
        status: {
          id: "me",
          name: "laptop",
          fingerprint: "A",
          team: { id: "t", name: "Team", role: "commenter", members: [{ key: "me", name: "Me", role: "commenter", you: true }], removed: [], member: true, canRemove: false },
          peers: [],
          docs: [{ id: "doc-1", shared: true }],
          rejected: 0,
        },
      }),
    );
    expect(await screen.findByRole("textbox", { name: "Chat message" })).toBeInTheDocument();
  });
});
