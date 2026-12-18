import { screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLiveRig } from "@/test/live-harness";
import { renderRegions, serve } from "@/test/collab-harness";
import { RightPanel } from "./right-panel";
import { useTeamHeader } from "./team";

afterEach(() => vi.unstubAllGlobals());

const status = (over: Record<string, unknown> = {}) => ({
  id: "ME",
  name: "laptop",
  fingerprint: "A3F9·B71C·44D2·0C1E",
  team: {
    id: "a3f9b71c44d2e5f6",
    name: "North Studio",
    members: [
      { key: "K1", name: "Leonardo", fingerprint: "A3F9·B71C", addedBy: "K1", addedByName: null, at: 1_700_000_000, founder: true, role: "admin", you: true, agents: [] },
      { key: "K2", name: "Marina", fingerprint: "7F3K·92QA", addedBy: "K1", addedByName: "Leonardo", at: 1_700_100_000, founder: false, you: false, agents: ["cursor"] },
    ],
    removed: [],
    invites: [],
    member: true,
    canRemove: true,
    canInvite: true,
    canChangeRoles: true,
    role: "admin",
  },
  peers: [{ id: "K2", name: "Marina", state: "direct", rttMs: 18 }],
  docs: [{ id: "doc-1", envelopes: 12 }],
  rejected: 0,
  lastRejected: null,
  ...over,
});

function Header() {
  const { team } = useTeamHeader();
  return <span>{team ? `team:${team.name}:${team.online}:${team.access ?? "edit"}` : "no-team"}</span>;
}

describe("Team in the workspace editor", () => {
  it("never shows a Team tab or management panel in the right panel, even when in a team", async () => {
    const view = await renderRegions({ regions: [["right", <RightPanel key="t" />], ["header", <Header key="h" />]], initial: { rightTab: "team" } });
    serve(view.rig, view.doc);
    expect(screen.getByText("no-team")).toBeInTheDocument();
    view.rig.push({ type: "team", status: status() });
    expect(await screen.findByText("team:North Studio:2:edit")).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Team" })).toBeNull();
    expect(screen.queryByTestId("team-panel")).toBeNull();
  });

  it("reports the access badge on the header chip when the open workspace is shared and the member is read-only", async () => {
    const view = await renderRegions({ regions: [["header", <Header key="h" />]] });
    serve(view.rig, view.doc);
    view.rig.push({ type: "team", status: status({ team: { ...(status().team as Record<string, unknown>), role: "viewer" } }) });
    expect(await screen.findByText("team:North Studio:2:viewer")).toBeInTheDocument();
  });

  it("keeps live team state null when /api/team returns no team mode", async () => {
    const rig = createLiveRig({ fetchTeam: () => Promise.resolve(null) });
    const view = await renderRegions({ rig, regions: [["right", <RightPanel key="t" />]] });
    serve(view.rig, view.doc);
    expect(view.rig.client.store.state.team).toBeNull();
    expect(screen.queryByRole("radio", { name: "Team" })).toBeNull();
  });
});
