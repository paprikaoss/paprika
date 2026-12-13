import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderRegions, serve } from "@/test/collab-harness";
import { FollowOverlay } from "./follow";

const presence = (agent: string, actor: string, tool: string, nodes: string[] = [], idle = 0) => ({ type: "presence" as const, agent, actor, tool, nodes, idle });
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 350)));

describe("Follow an agent", () => {
  it("takes the camera to each new target of the agent without touching the selection, and shows the outline and the chip", async () => {
    const view = await renderRegions({ regions: [["follow", <FollowOverlay key="f" />]], initial: { selection: ["n9"] } });
    serve(view.rig, view.doc);
    view.rig.push(presence("s:1", "agent:claude", "update_nodes", ["n3"]));
    act(() => view.handle.current!.actions.follow("s:1"));
    expect(view.handle.current!.state.focusRequest).toMatchObject({ nodes: ["n3"] });
    expect(view.handle.current!.state.selection).toEqual(["n9"]);
    expect(await screen.findByTestId("follow-outline")).toBeInTheDocument();
    expect(screen.getByTestId("follow-chip")).toHaveTextContent("Following claude");
    await settle();
    view.rig.push(presence("s:1", "agent:claude", "create_nodes", ["n4", "n5"]));
    await settle();
    expect(view.handle.current!.state.focusRequest).toMatchObject({ nodes: ["n4", "n5"] });
    expect(view.handle.current!.state.selection).toEqual(["n9"]);
    expect(view.handle.current!.state.following).toBe("s:1");
  });

  it("moves at most once every 300 ms: a burst lands on its last target", async () => {
    const view = await renderRegions({ regions: [["follow", <FollowOverlay key="f" />]] });
    serve(view.rig, view.doc);
    view.rig.push(presence("s:1", "agent:claude", "update_nodes", ["n1"]));
    act(() => view.handle.current!.actions.follow("s:1"));
    const first = view.handle.current!.state.focusRequest!.seq;
    view.rig.push(presence("s:1", "agent:claude", "update_nodes", ["n2"]));
    view.rig.push(presence("s:1", "agent:claude", "update_nodes", ["n3"]));
    expect(view.handle.current!.state.focusRequest!.seq).toBe(first);
    await settle();
    expect(view.handle.current!.state.focusRequest).toMatchObject({ seq: first + 1, nodes: ["n3"] });
  });

  it("Esc, Stop, a pan of the camera or a fit end it, with a toast", async () => {
    const view = await renderRegions({ regions: [["follow", <FollowOverlay key="f" />]] });
    serve(view.rig, view.doc);
    view.rig.push(presence("s:1", "agent:claude", "update_nodes", ["n3"]));
    act(() => view.handle.current!.actions.follow("s:1"));
    await userEvent.setup().keyboard("{Escape}");
    expect(view.handle.current!.state.following).toBeNull();
    expect(await screen.findByText("You stopped following claude")).toBeInTheDocument();
    expect(screen.queryByTestId("follow-outline")).toBeNull();

    act(() => view.handle.current!.actions.follow("s:1"));
    await userEvent.setup().click(await screen.findByRole("button", { name: "Stop following claude" }));
    expect(view.handle.current!.state.following).toBeNull();

    act(() => view.handle.current!.actions.follow("s:1"));
    act(() => view.handle.current!.actions.fit());
    expect(view.handle.current!.state.following).toBeNull();
    act(() => view.handle.current!.actions.follow("s:1"));
    act(() => view.handle.current!.actions.zoomIn());
    expect(view.handle.current!.state.following).toBeNull();
  });

  it("Esc with the roster open closes the roster first and keeps following", async () => {
    const view = await renderRegions({ regions: [["follow", <FollowOverlay key="f" />]], initial: { dialogs: { history: false, pins: false, export: false, import: false, agents: true, fonts: false } } });
    serve(view.rig, view.doc);
    view.rig.push(presence("s:1", "agent:claude", "update_nodes", ["n3"]));
    act(() => view.handle.current!.actions.follow("s:1"));
    expect(screen.queryByRole("status", { name: /Following/ })).toBeNull();
    await userEvent.setup().keyboard("{Escape}");
    expect(view.handle.current!.state.following).toBe("s:1");
  });

  it("an agent that leaves the workspace ends it with its own toast", async () => {
    const view = await renderRegions({ regions: [["follow", <FollowOverlay key="f" />]] });
    serve(view.rig, view.doc);
    view.rig.push(presence("s:1", "agent:claude", "update_nodes", ["n3"], 130_000));
    act(() => view.handle.current!.actions.follow("s:1"));
    expect(await screen.findByText("claude left the workspace")).toBeInTheDocument();
    expect(view.handle.current!.state.following).toBeNull();
  });
});
