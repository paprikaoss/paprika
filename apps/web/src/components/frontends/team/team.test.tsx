import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { summarizeTeam, countdown, Team, TeamChip, type TeamMemberEntry, type TeamProps, type TeamStatus } from "./index";

const NOW = 1_700_000_000_000;

const members: TeamMemberEntry[] = [
  { id: "k1", name: "Leonardo", fingerprint: "a3f9…0c1e", founder: true, role: "admin", you: true, at: NOW - 14 * 86400000, connection: "local", agents: [{ id: "g1", name: "claude", tool: "update_nodes" }, { id: "g2", name: "codex" }] },
  { id: "k2", name: "Marina", fingerprint: "7f3k…92qa", founder: false, role: "editor", you: false, addedByName: "Leonardo", at: NOW - 6 * 86400000, connection: "direct", rttMs: 18, agents: [{ id: "g3", name: "cursor" }] },
];

const status = (overrides: Partial<TeamStatus> = {}): TeamStatus => ({
  team: { id: "A3F9B71C44D2", name: "North Studio", shortId: "a3·f9", voiceFingerprint: "7F3K · 92QA · LM0X", members, removed: [{ id: "k9", name: "Rafa", fingerprint: "c0de…7a11", at: NOW - 40 * 86400000, byName: "Leonardo", you: false }], canRemove: true, canInvite: true, canChangeRoles: true, role: "admin", agentCap: null, member: true },
  peers: { direct: 1, relay: 0, connecting: 0, offline: 0 },
  rejected: 0,
  device: { name: "laptop", fingerprint: "a3f9…0c1e" },
  workspace: { id: "a4dsy2qnvp", shared: true, envelopes: 128 },
  ...overrides,
});

function actions() {
  return {
    onCreateTeam: vi.fn(() => Promise.resolve()),
    onShareWorkspace: vi.fn(() => Promise.resolve()),
    onCreateInvite: vi.fn((ttl: number) => Promise.resolve({ link: `paprika://join/${ttl}`, expiresAt: NOW + ttl * 1000 })),
    onRevokeInvites: vi.fn(() => Promise.resolve()),
    onInspectInvite: vi.fn(() => Promise.resolve({ name: "Studio", fingerprint: "7F3K · 92QA", expiresAt: NOW + 600_000, expired: false })),
    onJoin: vi.fn(() => Promise.resolve()),
    onRemoveMember: vi.fn(() => Promise.resolve()),
    onSetRole: vi.fn(() => Promise.resolve()),
    onHandover: vi.fn(() => Promise.resolve()),
    onSetAgentCap: vi.fn(() => Promise.resolve()),
    onLeave: vi.fn(() => Promise.resolve()),
    onRotateKey: vi.fn(() => Promise.resolve({ fingerprint: "9d2e…11aa" })),
  };
}

function setup(props: Partial<TeamProps> = {}) {
  const handlers = actions();
  const view = render(<Team status={status()} now={NOW} {...handlers} {...props} />);
  return { ...handlers, ...props, ...view } as ReturnType<typeof actions> & typeof view;
}

async function removeFromMenu(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole("button", { name: `Options for ${name}` }));
  await user.click(await screen.findByRole("menuitem", { name: "Remove from the team" }));
}

const emptyFailures: [string, () => unknown][] = [["an empty message", () => new Error("")], ["no error value", () => undefined]];

describe("summarizeTeam", () => {
  it("covers every state", () => {
    expect(summarizeTeam(null).key).toBe("local");
    expect(summarizeTeam(status({ team: null })).key).toBe("local");
    expect(summarizeTeam(status()).key).toBe("synced");
    expect(summarizeTeam(status({ peers: { direct: 0, relay: 1, connecting: 0, offline: 0 } })).key).toBe("relay");
    expect(summarizeTeam(status({ peers: { direct: 1, relay: 0, connecting: 1, offline: 0 } })).key).toBe("connecting");
    expect(summarizeTeam(status({ peers: { direct: 0, relay: 0, connecting: 0, offline: 2 } })).key).toBe("offline");
    expect(summarizeTeam(status({ peers: { direct: 0, relay: 0, connecting: 0, offline: 0 } })).key).toBe("alone");
    expect(summarizeTeam(status({ rejected: 2, lastRejectedReason: "bad" })).key).toBe("rejected");
  });
  it("formats the countdown", () => {
    expect(countdown(NOW + 3_552_000, NOW)).toEqual({ seconds: 3552, text: "59:12" });
    expect(countdown(NOW - 5, NOW).seconds).toBe(0);
  });
});

describe("TeamChip", () => {
  it("shows the summary and reports the click", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<TeamChip status={status()} onClick={onClick} />);
    await user.click(screen.getByRole("button", { name: "North Studio · 2 online · synced" }));
    expect(onClick).toHaveBeenCalledOnce();
  });
  it("says it is local without a team", () => {
    render(<TeamChip status={null} onClick={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Only on this device" })).toBeInTheDocument();
  });
});

describe("Team panel", () => {
  it("shows the connecting state without status", () => {
    setup({ status: null });
    expect(screen.getByText("Connecting to the team service…")).toBeInTheDocument();
  });

  it("shows name, summary, sync, people and their agents", () => {
    setup();
    expect(screen.getByRole("heading", { name: "North Studio" })).toBeInTheDocument();
    expect(screen.getByText("Team a3·f9 · 2 people · 3 agents")).toBeInTheDocument();
    const sync = screen.getByTestId("team-sync");
    expect(within(sync).getByText("Synced")).toBeInTheDocument();
    expect(within(sync).getByText("1 direct · 0 via relay")).toBeInTheDocument();
    expect(within(sync).getByText("workspace a4dsy2qnvp · 128 envelopes")).toBeInTheDocument();
    const people = screen.getAllByRole("listitem");
    expect(within(people[0] as HTMLElement).getByText("Leonardo (you)")).toBeInTheDocument();
    expect(within(people[0] as HTMLElement).getByText("this device")).toBeInTheDocument();
    expect(within(people[0] as HTMLElement).getByText("update_nodes")).toBeInTheDocument();
    expect(within(people[1] as HTMLElement).getByText("QUIC direct · 18 ms")).toBeInTheDocument();
    expect(screen.getByTestId("team-removed-count")).toHaveTextContent("1 removed: Rafa");
  });

  it("offers to share the workspace when it is not shared", async () => {
    const user = userEvent.setup();
    const { onShareWorkspace } = setup({ status: status({ workspace: { id: "w1", shared: false, envelopes: 0 } }) });
    expect(screen.getByText("Workspace not shared")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Share this workspace" }));
    expect(onShareWorkspace).toHaveBeenCalledOnce();
  });

  it("hides the member menu and the invite from people who are not admins", () => {
    setup({ status: status({ team: { ...(status().team as NonNullable<TeamStatus["team"]>), canRemove: false, canInvite: false, canChangeRoles: false, role: "editor" } }) });
    expect(screen.queryByRole("button", { name: "Options for Marina" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Invite" })).not.toBeInTheDocument();
    expect(screen.getByText("Only admins invite, change roles and remove people.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Team keys" })).toBeInTheDocument();
  });

  it("shows the role of each person and the founder label", () => {
    setup();
    const rows = screen.getAllByTestId("member-role").map((tag) => tag.textContent);
    expect(rows).toEqual(["Admin", "Editor"]);
    expect(screen.getAllByTestId("member-founder")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Options for Leonardo" })).not.toBeInTheDocument();
  });

  it("gives rights at once and asks before taking them away", async () => {
    const user = userEvent.setup();
    const { onSetRole } = setup();
    await user.click(screen.getByRole("button", { name: "Options for Marina" }));
    await user.click(await screen.findByRole("menuitemradio", { name: /Admin/ }));
    expect(onSetRole).toHaveBeenLastCalledWith("k2", "admin");
    await user.click(screen.getByRole("button", { name: "Options for Marina" }));
    await user.click(await screen.findByRole("menuitemradio", { name: /Viewer/ }));
    expect(onSetRole).toHaveBeenCalledTimes(1);
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent("Make Marina viewer?");
    await user.click(within(dialog).getAllByRole("button").at(-1) as HTMLElement);
    expect(onSetRole).toHaveBeenLastCalledWith("k2", "viewer");
  });

  it("hands the founding over only to an admin", async () => {
    const user = userEvent.setup();
    const team = status().team as NonNullable<TeamStatus["team"]>;
    const { onHandover, rerender } = setup();
    await user.click(screen.getByRole("button", { name: "Options for Marina" }));
    expect(await screen.findByRole("menuitem", { name: "Hand the founding over…" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText("Only to an admin. Make Marina admin first.")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    const admins = [members[0] as TeamMemberEntry, { ...(members[1] as TeamMemberEntry), role: "admin" as const }];
    const handlers = actions();
    rerender(<Team status={status({ team: { ...team, members: admins } })} now={NOW} {...handlers} />);
    await user.click(screen.getByRole("button", { name: "Options for Marina" }));
    await user.click(await screen.findByRole("menuitem", { name: "Hand the founding over…" }));
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent("Hand the founding over to Marina?");
    await user.click(within(dialog).getAllByRole("button").at(-1) as HTMLElement);
    expect(handlers.onHandover).toHaveBeenCalledWith("k2");
    expect(onHandover).not.toHaveBeenCalled();
  });

  it("caps the agents of this instance from your own row", async () => {
    const user = userEvent.setup();
    const { onSetAgentCap, rerender } = setup();
    const cap = screen.getByTestId("team-agent-cap");
    expect(within(cap).getByRole("radio", { name: /The same as you/ })).toBeChecked();
    await user.click(within(cap).getByRole("radio", { name: /Only comment/ }));
    expect(onSetAgentCap).toHaveBeenLastCalledWith("commenter");
    const team = status().team as NonNullable<TeamStatus["team"]>;
    rerender(<Team status={status({ team: { ...team, agentCap: "commenter" } })} now={NOW} {...actions()} />);
    expect(within(screen.getByTestId("team-agent-cap")).getByRole("radio", { name: /Only comment/ })).toBeChecked();
  });

  it("tells a commenter what the role allows and keeps leave in the footer", () => {
    const team = status().team as NonNullable<TeamStatus["team"]>;
    const mine = [{ ...(members[1] as TeamMemberEntry), role: "commenter" as const, you: true }, { ...(members[0] as TeamMemberEntry), you: false }];
    setup({ status: status({ team: { ...team, members: mine, role: "commenter", canRemove: false, canInvite: false, canChangeRoles: false } }) });
    expect(screen.getByTestId("team-limited")).toHaveTextContent("You are a commenter");
    expect(screen.getByRole("button", { name: "Leave the team" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Invite" })).not.toBeInTheDocument();
  });

  it("warns the person that was removed and hides the invite", () => {
    setup({ status: status({ team: { ...(status().team as NonNullable<TeamStatus["team"]>), member: false } }) });
    expect(screen.getByText("You are no longer in this team")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Invite" })).not.toBeInTheDocument();
  });

  it("creates a team from the empty state", async () => {
    const user = userEvent.setup();
    const { onCreateTeam } = setup({ status: status({ team: null }) });
    const create = screen.getByRole("button", { name: "Create team" });
    expect(create).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Studio");
    await user.click(create);
    expect(onCreateTeam).toHaveBeenCalledWith("Studio");
  });

  it("shows the error when creating the team fails", async () => {
    const user = userEvent.setup();
    setup({ status: status({ team: null }), onCreateTeam: vi.fn(() => Promise.reject(new Error("name taken"))) });
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Studio");
    await user.click(screen.getByRole("button", { name: "Create team" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not complete: name taken");
  });

  it.each(emptyFailures)("shows the generic text when creating the team fails with %s", async (_, make) => {
    const user = userEvent.setup();
    setup({ status: status({ team: null }), onCreateTeam: vi.fn(() => Promise.reject(make())) });
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Studio");
    await user.click(screen.getByRole("button", { name: "Create team" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not complete: Unknown error");
  });
});

describe("invite dialog", () => {
  it("creates one invite per opening, draws the QR and counts down", async () => {
    const user = userEvent.setup();
    const { onCreateInvite } = setup();
    await user.click(screen.getByRole("button", { name: "Invite" }));
    await screen.findByRole("img", { name: "Invite QR code" });
    expect(onCreateInvite).toHaveBeenCalledTimes(1);
    expect(onCreateInvite).toHaveBeenCalledWith(3600, "editor");
    expect(screen.getByRole("textbox", { name: "Invite link" })).toHaveValue("paprika://join/3600");
    expect(screen.getByText(/60:00 left · single use/)).toBeInTheDocument();
    expect(screen.getByText("7F3K · 92QA · LM0X")).toBeInTheDocument();
  });

  it("asks for a new invite when the validity changes and ignores a stale answer", async () => {
    const user = userEvent.setup();
    const resolvers: Array<(v: { link: string; expiresAt: number }) => void> = [];
    const onCreateInvite = vi.fn(() => new Promise<{ link: string; expiresAt: number }>((resolve) => resolvers.push(resolve)));
    setup({ onCreateInvite });
    await user.click(screen.getByRole("button", { name: "Invite" }));
    await user.click(screen.getByRole("radio", { name: "24 h" }));
    expect(onCreateInvite).toHaveBeenLastCalledWith(86400, "editor");
    await act(async () => {
      resolvers[1]?.({ link: "paprika://join/new", expiresAt: NOW + 86_400_000 });
      resolvers[0]?.({ link: "paprika://join/old", expiresAt: NOW + 3_600_000 });
    });
    expect(screen.getByRole("textbox", { name: "Invite link" })).toHaveValue("paprika://join/new");
  });

  it("shows the error when the invite cannot be created", async () => {
    const user = userEvent.setup();
    setup({ onCreateInvite: vi.fn(() => Promise.reject(new Error("no sidecar"))) });
    await user.click(screen.getByRole("button", { name: "Invite" }));
    expect(await screen.findByText("no sidecar")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy link" })).toBeDisabled();
  });

  it("copies with the clipboard", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    setup();
    await user.click(screen.getByRole("button", { name: "Invite" }));
    await screen.findByRole("img", { name: "Invite QR code" });
    await user.click(screen.getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledWith("paprika://join/3600");
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
  });

  it("falls back to selecting the field when the clipboard is missing", async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    document.execCommand = vi.fn(() => false);
    setup();
    await user.click(screen.getByRole("button", { name: "Invite" }));
    await screen.findByRole("img", { name: "Invite QR code" });
    await user.click(screen.getByRole("button", { name: "Copy invite link" }));
    expect(await screen.findByRole("status")).toHaveTextContent("press Ctrl+C");
    expect(document.execCommand).toHaveBeenCalledWith("copy");
  });

  it("revokes the links, closes and returns the focus to the panel", async () => {
    const user = userEvent.setup();
    const { onRevokeInvites } = setup();
    await user.click(screen.getByRole("button", { name: "Invite" }));
    await screen.findByRole("img", { name: "Invite QR code" });
    await user.click(screen.getByRole("button", { name: "Revoke links" }));
    expect(onRevokeInvites).toHaveBeenCalledOnce();
    await act(async () => {});
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Invite" })).toBeInTheDocument();
  });

  it("shows expiry and disables copying once the deadline passed", async () => {
    const user = userEvent.setup();
    const onCreateInvite = vi.fn(() => Promise.resolve({ link: "paprika://join/x", expiresAt: NOW - 1000 }));
    setup({ onCreateInvite });
    await user.click(screen.getByRole("button", { name: "Invite" }));
    expect(await screen.findByText(/has expired/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy link" })).toBeDisabled();
  });
});

describe("join dialog", () => {
  const open = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole("button", { name: "Join with an invite" }));
  };

  it("inspects the pasted link, shows who invites and joins", async () => {
    const user = userEvent.setup();
    const { onInspectInvite, onJoin } = setup({ status: status({ team: null }) });
    await open(user);
    const field = screen.getByRole("textbox", { name: "Invite link" });
    expect(field).toHaveFocus();
    expect(screen.getByRole("button", { name: "Join" })).toBeDisabled();
    await user.click(field);
    await user.paste("paprika://join/abc");
    expect(await screen.findByTestId("invite-preview")).toHaveTextContent("Studio");
    expect(onInspectInvite).toHaveBeenLastCalledWith("paprika://join/abc");
    expect(screen.getByText(/Your key: laptop · a3f9…0c1e/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Join" }));
    expect(onJoin).toHaveBeenCalledWith("paprika://join/abc");
    expect(await screen.findByText(/You joined the team/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Close" }).length).toBeGreaterThan(0);
  });

  it.each(emptyFailures)("shows the generic text when the invite cannot be inspected (%s)", async (_, make) => {
    const user = userEvent.setup();
    setup({ status: status({ team: null }), onInspectInvite: vi.fn(() => Promise.reject(make())) });
    await open(user);
    await user.click(screen.getByRole("textbox", { name: "Invite link" }));
    await user.paste("paprika://join/abc");
    expect(await screen.findByText("Unknown error")).toBeInTheDocument();
  });

  it("explains an expired invite and keeps Join disabled", async () => {
    const user = userEvent.setup();
    setup({ status: status({ team: null }), onInspectInvite: vi.fn(() => Promise.resolve({ name: "Studio", fingerprint: "x", expiresAt: NOW - 12 * 60_000, expired: true })) });
    await open(user);
    await user.click(screen.getByRole("textbox", { name: "Invite link" }));
    await user.paste("paprika://join/old");
    expect(await screen.findByText("Invite expired 12 min ago")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Join" })).toBeDisabled();
  });

  it("shows the error of an invalid invite and of a failed join", async () => {
    const user = userEvent.setup();
    setup({ status: status({ team: null }), onInspectInvite: vi.fn(() => Promise.reject(new Error("bad signature"))) });
    await open(user);
    await user.click(screen.getByRole("textbox", { name: "Invite link" }));
    await user.paste("nope");
    expect(await screen.findByText("bad signature")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Join" })).toBeDisabled();
  });

  it("shows the error when joining fails and keeps the dialog", async () => {
    const user = userEvent.setup();
    setup({ status: status({ team: null }), onJoin: vi.fn(() => Promise.reject(new Error("offline"))) });
    await open(user);
    await user.click(screen.getByRole("textbox", { name: "Invite link" }));
    await user.paste("paprika://join/abc");
    await screen.findByTestId("invite-preview");
    await user.click(screen.getByRole("button", { name: "Join" }));
    expect(await screen.findByText("Could not join")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("keeps the join dialog mounted and shows confirmation when team status arrives before onJoin resolves", async () => {
    const user = userEvent.setup();
    let resolveJoin!: () => void;
    const handlers = actions();
    handlers.onJoin = vi.fn(() => new Promise<void>((resolve) => { resolveJoin = resolve; }));
    const view = render(<Team status={status({ team: null })} now={NOW} {...handlers} />);
    await open(user);
    await user.click(screen.getByRole("textbox", { name: "Invite link" }));
    await user.paste("paprika://join/abc");
    await screen.findByTestId("invite-preview");
    await user.click(screen.getByRole("button", { name: "Join" }));
    // Simulate WebSocket delivering the new team status before the HTTP join promise resolves.
    view.rerender(<Team status={status()} now={NOW} {...handlers} />);
    await act(async () => {
      resolveJoin();
    });
    expect(await screen.findByText(i18n.t("frontends.team.joined"))).toBeInTheDocument();
  });

  it("cancels with Escape", async () => {
    const user = userEvent.setup();
    setup({ status: status({ team: null }) });
    await open(user);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("keys dialog and confirmations", () => {
  const openKeys = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole("button", { name: "Team keys" }));
    return screen.getByRole("dialog");
  };

  it("lists people, their agents and removed keys", async () => {
    const user = userEvent.setup();
    setup();
    const dialog = await openKeys(user);
    const table = within(dialog).getByRole("table", { name: "Team keys" });
    expect(within(table).getAllByRole("row")).toHaveLength(1 + 2 + 3 + 1);
    expect(within(table).getByText("ed25519 7f3k…92qa")).toBeInTheDocument();
    expect(within(table).getAllByText("derived from the key of Leonardo")).toHaveLength(2);
    expect(within(table).getByText("removed by Leonardo")).toBeInTheDocument();
    expect(within(table).getByText("Leonardo (invite)")).toBeInTheDocument();
  });

  it("shows the rejected operations", async () => {
    const user = userEvent.setup();
    setup({ status: status({ rejected: 2, lastRejectedReason: "bad signature" }) });
    const dialog = await openKeys(user);
    expect(within(dialog).getByText("2 operations or connections rejected")).toBeInTheDocument();
  });

  it("confirms the removal, returns to the keys and reports the member", async () => {
    const user = userEvent.setup();
    const { onRemoveMember } = setup();
    const keys = await openKeys(user);
    await user.click(within(keys).getByRole("button", { name: "Remove Marina" }));
    const alert = screen.getByRole("alertdialog");
    expect(alert).toHaveTextContent("Remove Marina from the team?");
    await user.click(within(alert).getAllByRole("button").at(-1) as HTMLElement);
    expect(onRemoveMember).toHaveBeenCalledWith("k2");
    expect(await screen.findByRole("table", { name: "Team keys" })).toBeInTheDocument();
  });

  it("keeps the confirmation open with the error when the removal fails", async () => {
    const user = userEvent.setup();
    setup({ onRemoveMember: vi.fn(() => Promise.reject(new Error("not founder"))) });
    await removeFromMenu(user, "Marina");
    await user.click(within(screen.getByRole("alertdialog")).getAllByRole("button").at(-1) as HTMLElement);
    expect(await screen.findByRole("alert")).toHaveTextContent("not founder");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("moves the focus to the panel when the removed row's button disappears", async () => {
    const user = userEvent.setup();
    const handlers = actions();
    const { rerender } = render(<Team status={status()} now={NOW} {...handlers} />);
    await removeFromMenu(user, "Marina");
    const dialog = screen.getByRole("alertdialog");
    const confirm = within(dialog).getAllByRole("button").at(-1) as HTMLElement;
    await user.click(confirm);
    const team = status();
    rerender(<Team status={{ ...team, team: { ...(team.team as NonNullable<TeamStatus["team"]>), members: members.slice(0, 1) } }} now={NOW} {...handlers} />);
    await act(async () => {});
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.getByTestId("team-panel").contains(document.activeElement)).toBe(true);
  });

  it("rotates the key and shows the new one", async () => {
    const user = userEvent.setup();
    const { onRotateKey } = setup();
    await openKeys(user);
    await user.click(screen.getByRole("button", { name: "Generate new key" }));
    expect(screen.getByText(/Current key: ed25519 a3f9…0c1e/)).toBeInTheDocument();
    const rotate = screen.getAllByRole("button", { name: "Generate new key" }).at(-1) as HTMLElement;
    await user.click(rotate);
    expect(onRotateKey).toHaveBeenCalledOnce();
    expect(await screen.findByText("New key: ed25519 9d2e…11aa")).toBeInTheDocument();
    expect(screen.getByText(/Old key: ed25519 a3f9…0c1e/)).toBeInTheDocument();
  });

  it("lets a non founder leave", async () => {
    const user = userEvent.setup();
    const team = status().team as NonNullable<TeamStatus["team"]>;
    const mine = [{ ...(members[1] as TeamMemberEntry), you: true }, { ...(members[0] as TeamMemberEntry), you: false }];
    const { onLeave } = setup({ status: status({ team: { ...team, members: mine, canRemove: false } }) });
    await user.click(screen.getByRole("button", { name: "Leave the team" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Leave the team?");
    const confirm = within(screen.getByRole("alertdialog")).getAllByRole("button").at(-1) as HTMLElement;
    await user.click(confirm);
    expect(onLeave).toHaveBeenCalledOnce();
  });
});

describe("Team elsewhere", () => {
  it("never writes to storage", async () => {
    const user = userEvent.setup();
    const set = vi.spyOn(Storage.prototype, "setItem");
    setup();
    await user.click(screen.getByRole("button", { name: "Invite" }));
    await screen.findByRole("img", { name: "Invite QR code" });
    expect(set).not.toHaveBeenCalled();
  });

  it("renders in pt-BR", async () => {
    await i18n.changeLanguage("pt-BR");
    try {
      setup();
      expect(screen.getByText("Time a3·f9 · 2 pessoas · 3 agentes")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Chaves do time" })).toBeInTheDocument();
      expect(screen.getByText("Fundador")).toBeInTheDocument();
      expect(screen.getByText("Seus agentes podem")).toBeInTheDocument();
      expect(screen.getByText("Leonardo (você)")).toBeInTheDocument();
    } finally {
      await i18n.changeLanguage("en");
    }
  });

  it("renders on the server", () => {
    const handlers = actions();
    expect(renderToString(<Team status={status()} now={NOW} {...handlers} />)).toContain("North Studio");
  });
});

describe("Team settings layout", () => {
  it("shows the unavailable state when team mode is not available", () => {
    setup({ layout: "settings", status: null, unavailable: true });
    expect(screen.getByTestId("team-unavailable")).toBeInTheDocument();
    expect(screen.getByText("paprika serve --team")).toBeInTheDocument();
  });

  it("lets a person create a team or join directly with an invite link in Settings", async () => {
    const user = userEvent.setup();
    const { onInspectInvite, onJoin } = setup({ layout: "settings", status: status({ team: null }) });
    expect(screen.getByTestId("team-create-card")).toBeInTheDocument();
    const joinCard = screen.getByTestId("team-join-card");
    const joinBtn = within(joinCard).getByRole("button", { name: "Join team" });
    expect(joinBtn).toBeDisabled();
    const field = within(joinCard).getByRole("textbox", { name: "Invite link" });
    await user.click(field);
    await user.paste("paprika://join/direct");
    expect(await within(joinCard).findByTestId("invite-preview")).toHaveTextContent("Studio");
    expect(onInspectInvite).toHaveBeenLastCalledWith("paprika://join/direct");
    await user.click(joinBtn);
    expect(onJoin).toHaveBeenCalledWith("paprika://join/direct");
    expect(await within(joinCard).findByText(/You joined the team/)).toBeInTheDocument();
  });

  it("toggles workspaces and libraries shared with the team and respects read-only libraries", async () => {
    const user = userEvent.setup();
    const onShareDoc = vi.fn(() => Promise.resolve());
    const onUnshareDoc = vi.fn(() => Promise.resolve());
    setup({
      layout: "settings",
      onShareDoc,
      onUnshareDoc,
      sharedItems: [
        { id: "w1", name: "Checkout", kind: "workspace", shared: true, envelopes: 12, nodes: 40 },
        { id: "w2", name: "Sandbox", kind: "workspace", shared: false, envelopes: 0, nodes: 10 },
        { id: "l1", name: "Design System", kind: "library", shared: false, envelopes: 0, components: 18, version: 2 },
        { id: "l2", name: "External Kit", kind: "library", shared: false, envelopes: 0, components: 6, version: 1, readOnly: true },
      ],
    });
    const card = screen.getByTestId("team-shared-card");
    expect(within(card).getByTestId("team-shared-count")).toHaveTextContent("1 of 3 shared");

    const ws1Switch = within(card).getByRole("switch", { name: "Share Checkout with the team" });
    const ws2Switch = within(card).getByRole("switch", { name: "Share Sandbox with the team" });
    const lib1Switch = within(card).getByRole("switch", { name: "Share Design System with the team" });
    const extSwitch = within(card).getByRole("switch", { name: "Share External Kit with the team" });

    expect(ws1Switch).toBeChecked();
    expect(ws2Switch).not.toBeChecked();
    expect(lib1Switch).not.toBeChecked();
    expect(extSwitch).toBeDisabled();

    await user.click(ws1Switch);
    expect(onUnshareDoc).toHaveBeenCalledWith("w1");

    await user.click(ws2Switch);
    expect(onShareDoc).toHaveBeenCalledWith("w2");

    await user.click(lib1Switch);
    expect(onShareDoc).toHaveBeenCalledWith("l1");
  });

  it("disables sharing switches for viewers and commenters", () => {
    const team = status().team as NonNullable<TeamStatus["team"]>;
    setup({
      layout: "settings",
      status: status({ team: { ...team, role: "viewer", canInvite: false, canRemove: false, canChangeRoles: false } }),
      onShareDoc: vi.fn(() => Promise.resolve()),
      onUnshareDoc: vi.fn(() => Promise.resolve()),
      sharedItems: [{ id: "w1", name: "Checkout", kind: "workspace", shared: true, envelopes: 5, nodes: 20 }],
    });
    const card = screen.getByTestId("team-shared-card");
    expect(within(card).getByRole("switch", { name: "Share Checkout with the team" })).toBeDisabled();
    expect(within(card).getByText("Only editors and admins can change what is shared with the team.")).toBeInTheDocument();
  });
});
