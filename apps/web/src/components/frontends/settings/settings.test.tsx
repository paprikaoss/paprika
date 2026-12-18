import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { backupEvery, backupSize, deviceLabel, httpConfig, initialsOf, nearDay, stdioConfig, validAgentName } from "./model";
import { Settings } from "./settings";
import type { AgentTokenEntry, Outcome, SessionEntry, SettingsProps } from "./types";

const now = Date.parse("2026-12-04T20:00:00Z");
const ok = <T,>(value: T): Promise<Outcome<T>> => Promise.resolve({ ok: true, value });
const fine = () => ok(undefined);

const agents: AgentTokenEntry[] = [
  { id: "a1", name: "Claude no notebook", hint: "ppk_4QH7…M2XC", scope: "editor", createdAt: "2026-12-04T10:00:00Z", expiresAt: "2027-03-04T10:00:00Z", lastUsedAt: "2026-12-04T19:58:00Z", active: true },
  { id: "a2", name: "Script antigo", hint: "ppk_ab12…cd34", scope: "viewer", createdAt: "2026-11-02T10:00:00Z", revokedAt: "2026-11-03T10:00:00Z", active: false },
];

const sessions: SessionEntry[] = [
  { id: "s1", agent: "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0", from: "127.0.0.1", createdAt: "2026-12-04T19:00:00Z", lastSeenAt: "2026-12-04T20:00:00Z", current: true },
  { id: "s2", agent: "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36", from: "192.168.0.12", createdAt: "2026-12-04T16:00:00Z", lastSeenAt: "2026-12-04T17:00:00Z", current: false },
];

function setup(overrides: Partial<SettingsProps> = {}) {
  const props: SettingsProps = {
    section: "profile",
    onSectionChange: vi.fn(),
    onBack: vi.fn(),
    profileName: "Leonardo",
    onRenameProfile: vi.fn(fine),
    minPassword: 12,
    recoveryCodesLeft: 5,
    recoveryCodesTotal: 6,
    onChangePassword: vi.fn(fine),
    onRegenerateCodes: vi.fn(() => ok(["AAAAA-BBBBB-CCCCC-DDDDD", "EEEEE-FFFFF-GGGGG-HHHHH"])),
    sessions,
    onEndSession: vi.fn(fine),
    onEndOtherSessions: vi.fn(fine),
    onLockNow: vi.fn(fine),
    twoFactor: false,
    onStartTwoFactor: vi.fn(() => ok({ secret: "AAAABBBBCCCCDDDD", uri: "otpauth://totp/Paprika:Leonardo?issuer=Paprika" })),
    onEnableTwoFactor: vi.fn(fine),
    onDisableTwoFactor: vi.fn(fine),
    onEncrypt: vi.fn(fine),
    onDeletePlainCopy: vi.fn(fine),
    onRememberHere: vi.fn(fine),
    onForgetHere: vi.fn(fine),
    agents,
    onCreateAgent: vi.fn((name: string, scope: AgentTokenEntry["scope"]) =>
      ok({ token: "ppk_SECRETSECRETSECRETSECRET", agent: { id: "a3", name, hint: "ppk_SECR…CRET", scope, createdAt: "2026-12-04T20:00:00Z", active: true } }),
    ),
    onRevokeAgent: vi.fn(fine),
    mcpUrl: "http://127.0.0.1:4777/mcp",
    team: null,
    onOpenWorkspaces: vi.fn(),
    backup: { configured: false, running: false },
    onBackupNow: vi.fn(fine),
    backupDocsUrl: "https://example.test/backups",
    onCommunityTurnOn: vi.fn(),
    onCommunityTurnOff: vi.fn(fine),
    now,
    ...overrides,
  };
  render(<Settings {...props} />);
  return props;
}

describe("settings model", () => {
  it("checks agent names like the server", () => {
    expect(validAgentName("Claude no notebook")).toBe(true);
    expect(validAgentName("ci@build:1/2+x-y_z.")).toBe(true);
    expect(validAgentName("  ")).toBe(false);
    expect(validAgentName("bad;name")).toBe(false);
    expect(validAgentName("x".repeat(65))).toBe(false);
  });

  it("builds the configurations and labels", () => {
    expect(JSON.parse(httpConfig("http://h/mcp", "ppk_x"))).toEqual({ mcpServers: { paprika: { type: "http", url: "http://h/mcp", headers: { Authorization: "Bearer ppk_x" } } } });
    expect(JSON.parse(stdioConfig("ppk_x")).mcpServers.paprika.env).toEqual({ PAPRIKA_AGENT_TOKEN: "ppk_x" });
    expect(initialsOf("Leonardo Moraes")).toBe("LM");
    expect(initialsOf(" ")).toBe("?");
    expect(deviceLabel(sessions[0]!.agent)).toBe("Firefox · Linux");
    expect(deviceLabel(sessions[1]!.agent)).toBe("Chrome · Windows");
    expect(deviceLabel("curl/8")).toBe("curl/8");
  });
});

describe("backup model", () => {
  it("formats sizes, intervals and nearby days", () => {
    expect(backupSize(512, "en")).toBe("512 B");
    expect(backupSize(9900, "en")).toBe("9.7 KiB");
    expect(backupSize(3 * 1024 * 1024, "en")).toBe("3.0 MiB");
    expect(backupEvery(86_400)).toEqual({ unit: "hours", count: 24 });
    expect(backupEvery(1800)).toEqual({ unit: "minutes", count: 30 });
    const noon = new Date(2026, 11, 5, 12).getTime();
    expect(nearDay(new Date(2026, 11, 5, 3).getTime(), noon)).toBe("today");
    expect(nearDay(new Date(2026, 11, 6, 3).getTime(), noon)).toBe("tomorrow");
    expect(nearDay(new Date(2026, 11, 4, 23).getTime(), noon)).toBe("yesterday");
    expect(nearDay(new Date(2026, 11, 1, 3).getTime(), noon)).toBeNull();
  });
});

describe("Settings", () => {
  it("navigates between sections and goes back", async () => {
    const user = userEvent.setup();
    const props = setup();
    const nav = screen.getByRole("navigation", { name: "Settings sections" });
    expect(within(nav).getByRole("button", { name: /Profile/ })).toHaveAttribute("aria-current", "page");
    await user.click(within(nav).getByRole("button", { name: /Agents/ }));
    expect(props.onSectionChange).toHaveBeenCalledWith("agents");
    await user.click(screen.getByRole("button", { name: "Workspaces" }));
    expect(props.onBack).toHaveBeenCalled();
  });

  it("saves a new profile name only when it changed", async () => {
    const user = userEvent.setup();
    const props = setup();
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    const field = screen.getByRole("textbox", { name: "Name" });
    await user.clear(field);
    await user.type(field, "Leo");
    await user.click(save);
    expect(props.onRenameProfile).toHaveBeenCalledWith("Leo");
    expect(await screen.findByText("Name saved.")).toBeInTheDocument();
  });

  it("changes the password after both new fields match and shows a wrong current password on its field", async () => {
    const user = userEvent.setup();
    const onChangePassword = vi.fn(() => Promise.resolve<Outcome>({ ok: false, failure: { kind: "wrong-password" } }));
    setup({ section: "security", onChangePassword });
    const submit = screen.getByRole("button", { name: "Change password" });
    await user.type(screen.getByLabelText("Current password"), "old password!!");
    await user.type(screen.getByLabelText("New password"), "a new long phrase");
    await user.type(screen.getByLabelText("Repeat the new password"), "a new long phrasX");
    expect(submit).toBeDisabled();
    expect(screen.getByLabelText("Repeat the new password")).toHaveAccessibleDescription(/The passwords are not the same/);
    await user.clear(screen.getByLabelText("Repeat the new password"));
    await user.type(screen.getByLabelText("Repeat the new password"), "a new long phrase");
    await user.click(submit);
    expect(onChangePassword).toHaveBeenCalledWith("old password!!", "a new long phrase");
    expect(screen.getByLabelText("Current password")).toHaveAccessibleDescription(/Wrong password/);
  });

  it("generates new recovery codes after the password and shows them once", async () => {
    const user = userEvent.setup();
    const props = setup({ section: "security" });
    expect(screen.getByText("5 of 6 left")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Generate new codes" }));
    const dialog = await screen.findByRole("dialog", { name: "Generate new codes" });
    await user.type(within(dialog).getByLabelText("Password"), "owner password!");
    await user.click(within(dialog).getByRole("button", { name: "Generate" }));
    expect(props.onRegenerateCodes).toHaveBeenCalledWith("owner password!");
    const shown = await screen.findByRole("dialog", { name: "Save the new recovery codes" });
    expect(within(shown).getByText("AAAAA-BBBBB-CCCCC-DDDDD")).toBeInTheDocument();
    await user.click(within(shown).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("turns two-step verification on after a code from the app", async () => {
    const user = userEvent.setup();
    const props = setup({ section: "security" });
    expect(screen.getByText("Off")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Turn on" }));
    expect(await screen.findByText("AAAA BBBB CCCC DDDD")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "QR code to add Paprika to the authenticator app" })).toBeInTheDocument();
    const enable = screen.getByRole("button", { name: "Turn on" });
    expect(enable).toBeDisabled();
    await user.type(screen.getByLabelText("6-digit code"), "12a3456");
    expect(screen.getByLabelText("6-digit code")).toHaveValue("123456");
    await user.click(enable);
    expect(props.onEnableTwoFactor).toHaveBeenCalledWith("123456");
    await waitFor(() => expect(screen.queryByLabelText("6-digit code")).not.toBeInTheDocument());
  });

  it("shows a wrong code on the field and turns it off only with the password", async () => {
    const user = userEvent.setup();
    const onEnableTwoFactor = vi.fn(() => Promise.resolve<Outcome>({ ok: false, failure: { kind: "wrong-code" } }));
    setup({ section: "security", onEnableTwoFactor });
    await user.click(screen.getByRole("button", { name: "Turn on" }));
    await user.type(await screen.findByLabelText("6-digit code"), "000000");
    await user.click(screen.getByRole("button", { name: "Turn on" }));
    expect(screen.getByLabelText("6-digit code")).toHaveAccessibleDescription(/Wrong or expired code/);
  });

  it("turns two-step verification off with the password", async () => {
    const user = userEvent.setup();
    const props = setup({ section: "security", twoFactor: true });
    expect(screen.getByText("On")).toBeInTheDocument();
    const off = screen.getByRole("button", { name: "Turn off" });
    expect(off).toBeDisabled();
    await user.type(screen.getByLabelText("Current password, to turn it off"), "owner password!");
    await user.click(off);
    expect(props.onDisableTwoFactor).toHaveBeenCalledWith("owner password!");
  });

  it("encrypts a plain database with the password and deletes the plain copy afterwards", async () => {
    const user = userEvent.setup();
    const props = setup({ section: "security", encryption: { state: "plain", canEncrypt: true } });
    expect(screen.getByText("Plain text")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Password, to encrypt"), "owner password!");
    await user.click(screen.getByRole("button", { name: "Encrypt now" }));
    expect(props.onEncrypt).toHaveBeenCalledWith("owner password!");
  });

  it("offers to delete the plain copy once the database is encrypted", async () => {
    const user = userEvent.setup();
    const props = setup({ section: "security", encryption: { state: "encrypted", canEncrypt: false, plainCopy: "paprika.db.plain-20261205T140200Z.bak" } });
    expect(screen.getByText("Encrypted")).toBeInTheDocument();
    expect(screen.getByText(/paprika\.db\.plain-20261205T140200Z\.bak/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete the plain copy" }));
    expect(props.onDeletePlainCopy).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Encrypt now" })).not.toBeInTheDocument();
  });

  it("shows This computer only in the desktop app, remembers with the password and forgets", async () => {
    const user = userEvent.setup();
    setup({ section: "security" });
    expect(screen.queryByRole("heading", { name: "This computer" })).not.toBeInTheDocument();
    cleanup();
    const off = setup({ section: "security", computer: { keychain: "windows", remembered: false } });
    expect(screen.getByText(/Windows Credential Manager/)).toBeInTheDocument();
    const card = screen.getByRole("region", { name: "This computer" });
    await user.type(within(card).getByLabelText("Current password"), "a long owner password");
    await user.click(within(card).getByRole("button", { name: "Remember on this computer" }));
    expect(off.onRememberHere).toHaveBeenCalledWith("a long owner password");
    cleanup();
    const on = setup({ section: "security", computer: { keychain: "macos", remembered: true } });
    expect(screen.getByText("Remembered")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Forget on this computer" }));
    expect(on.onForgetHere).toHaveBeenCalled();
    cleanup();
    setup({ section: "security", computer: { keychain: "none", remembered: false } });
    expect(screen.getByText("Unavailable")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remember on this computer" })).toBeDisabled();
  });

  it("lists the sessions, ends one and locks after confirming", async () => {
    const user = userEvent.setup();
    const props = setup({ section: "security" });
    expect(screen.getByText("Firefox · Linux")).toBeInTheDocument();
    expect(screen.getByText("you")).toBeInTheDocument();
    expect(screen.getByText("192.168.0.12 · 3 h ago")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "End" }));
    expect(props.onEndSession).toHaveBeenCalledWith("s2");
    await waitFor(() => expect(screen.getByRole("button", { name: "Lock now" })).toHaveFocus());
    await user.click(screen.getByRole("button", { name: "Lock now" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Lock this Paprika now?" });
    await user.click(within(confirm).getByRole("button", { name: "Lock" }));
    expect(props.onLockNow).toHaveBeenCalled();
  });

  it("lists agent tokens without a revoke button on a revoked one", () => {
    setup({ section: "agents" });
    expect(screen.getByRole("heading", { name: "1 active token" })).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Agent tokens" });
    const rows = within(table).getAllByRole("row");
    expect(within(rows[1]!).getByText("Editor")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("2 min ago")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("revoked")).toBeInTheDocument();
    expect(within(rows[2]!).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Revoke the token of Claude no notebook" })).toBeInTheDocument();
  });

  it("creates a token and shows it once with the HTTP and stdio configuration", async () => {
    const user = userEvent.setup();
    const props = setup({ section: "agents" });
    await user.click(screen.getByRole("button", { name: "New agent" }));
    const dialog = await screen.findByRole("dialog", { name: "New agent" });
    const create = within(dialog).getByRole("button", { name: "Create token" });
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await user.type(name, "bad;name");
    expect(create).toBeDisabled();
    await user.clear(name);
    await user.type(name, "Revisor de PR");
    await user.click(within(dialog).getByRole("radio", { name: "Commenter" }));
    await user.click(within(dialog).getByRole("radio", { name: "Never" }));
    await user.click(create);
    expect(props.onCreateAgent).toHaveBeenCalledWith("Revisor de PR", "commenter", 0);
    const token = await screen.findByRole("dialog", { name: "Token for Revisor de PR" });
    expect(within(token).getByText("ppk_SECRETSECRETSECRETSECRET")).toBeInTheDocument();
    expect(within(token).getByLabelText("Configuration")).toHaveTextContent('"url": "http://127.0.0.1:4777/mcp"');
    await user.click(within(token).getByRole("radio", { name: "stdio" }));
    expect(within(token).getByLabelText("Configuration")).toHaveTextContent('"PAPRIKA_AGENT_TOKEN": "ppk_SECRETSECRETSECRETSECRET"');
    await user.click(within(token).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("shows a name conflict from the server on the name field", async () => {
    const user = userEvent.setup();
    const onCreateAgent = vi.fn(() => Promise.resolve({ ok: false as const, failure: { kind: "conflict" as const } }));
    setup({ section: "agents", onCreateAgent });
    await user.click(screen.getByRole("button", { name: "New agent" }));
    const dialog = await screen.findByRole("dialog", { name: "New agent" });
    await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Claude no notebook");
    await user.click(within(dialog).getByRole("button", { name: "Create token" }));
    expect(within(dialog).getByRole("textbox", { name: "Name" })).toHaveAccessibleDescription(/already in use/);
  });

  it("renders the consistent EmptyState when there are no agent tokens", () => {
    setup({ section: "agents", agents: [] });
    const empty = document.querySelector<HTMLElement>("[data-empty-state]")!;
    expect(empty).toHaveAttribute("role", "status");
    expect(empty.className).toContain("w-full");
    expect(empty.querySelector("svg[data-kind=first-use]")).toBeInTheDocument();
  });

  it("revokes after confirming", async () => {
    const user = userEvent.setup();
    const props = setup({ section: "agents" });
    await user.click(screen.getByRole("button", { name: "Revoke the token of Claude no notebook" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Revoke the token of Claude no notebook?" });
    await user.click(within(confirm).getByRole("button", { name: "Revoke" }));
    expect(props.onRevokeAgent).toHaveBeenCalledWith("a1");
  });

  it("shows the team summary", async () => {
    const user = userEvent.setup();
    const props = setup({ section: "team", team: { team: { name: "Estúdio Leo", founder: true, role: "admin", members: 4, online: 2, agentCap: null } } });
    expect(screen.getByRole("heading", { name: "Estúdio Leo" })).toBeInTheDocument();
    expect(screen.getByText("Admin · Founder")).toBeInTheDocument();
    expect(screen.getByText("4 people · 2 connected")).toBeInTheDocument();
    expect(screen.getByText("Do what you do")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open workspaces" }));
    expect(props.onOpenWorkspaces).toHaveBeenCalled();
  });

  it("tells when there is no team mode and shows the CLI command, plus empty and capped team states", async () => {
    const user = userEvent.setup();
    setup({ section: "team", team: null });
    expect(screen.getByRole("heading", { name: "This Paprika runs without team mode" })).toBeInTheDocument();
    expect(screen.getByText("paprika serve --team")).toBeInTheDocument();
    cleanup();
    const emptyProps = setup({ section: "team", team: { team: null } });
    expect(screen.getByRole("heading", { name: "No team yet" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open workspaces" }));
    expect(emptyProps.onOpenWorkspaces).toHaveBeenCalledOnce();
    cleanup();
    setup({ section: "team", team: { team: { name: "Estúdio Leo", founder: false, role: "editor", members: 4, online: 2, agentCap: "commenter" } } });
    expect(screen.getByText("Editor")).toBeInTheDocument();
    expect(screen.getByText("Commenter")).toBeInTheDocument();
  });

  it("explains how to turn backups on when there is no schedule", () => {
    setup({ section: "backups" });
    expect(screen.getByRole("heading", { name: "Automatic backup is off" })).toBeInTheDocument();
    expect(screen.getByText(/PAPRIKA_BACKUP_TO=/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /How to set it up/ })).toHaveAttribute("href", "https://example.test/backups");
    expect(screen.getByRole("button", { name: "Back up now" })).toBeDisabled();
    expect(screen.getByText(/paprika restore <file>\.paprika-backup/)).toBeInTheDocument();
  });

  it("shows the schedule and runs a backup now", async () => {
    const user = userEvent.setup();
    const props = setup({
      section: "backups",
      backup: {
        configured: true,
        destination: "s3://estudio/paprika (r2.example.com)",
        everySeconds: 86_400,
        retention: { daily: 7, weekly: 4 },
        running: false,
        next: "2026-12-05T20:00:00Z",
        last: { at: "2026-12-04T19:00:00Z", ok: true, file: "paprika-20261204T190000Z.paprika-backup", size: 9900 },
      },
    });
    expect(screen.getByText("Up to date")).toBeInTheDocument();
    expect(screen.getByText("s3://estudio/paprika (r2.example.com)")).toBeInTheDocument();
    expect(screen.getByText(/9\.7 KiB/)).toBeInTheDocument();
    expect(screen.getByText("every 24 h")).toBeInTheDocument();
    expect(screen.getByText("The newest, 1 a day for 7 days and 1 a week for 4 weeks")).toBeInTheDocument();
    expect(screen.getByText(/paprika restore paprika-20261204T190000Z\.paprika-backup/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back up now" }));
    expect(props.onBackupNow).toHaveBeenCalledTimes(1);
  });

  it("shows a failed backup with its error and marks the menu", () => {
    setup({
      section: "backups",
      backup: { configured: true, destination: "s3://b/p (h)", everySeconds: 86_400, running: false, next: "2026-12-04T20:15:00Z", last: { at: "2026-12-04T20:00:00Z", ok: false, error: "Access Denied" } },
    });
    expect(screen.getAllByText("Failed").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole("alert")).toHaveTextContent("The backup failed: Access Denied.");
    expect(screen.getByText("retried 15 min after a failure")).toBeInTheDocument();
  });

  it("disables the button while a backup runs and shows a refusal", async () => {
    const user = userEvent.setup();
    setup({ section: "backups", backup: { configured: true, running: true } });
    expect(screen.getByRole("button", { name: "Backing up…" })).toBeDisabled();
    document.body.innerHTML = "";
    setup({ section: "backups", backup: { configured: true, running: false }, onBackupNow: vi.fn(() => Promise.resolve<Outcome>({ ok: false, failure: { kind: "other", message: "busy" } })) });
    await user.click(screen.getByRole("button", { name: "Back up now" }));
    expect(await screen.findByText("busy")).toBeInTheDocument();
  });

  it("lists versioned update and migration backups with rollback status and desktop folder action", async () => {
    const user = userEvent.setup();
    const onOpenBackupsFolder = vi.fn();
    setup({
      section: "backups",
      backup: {
        configured: false,
        running: false,
        versioned: [
          {
            file: "paprika.db.pre-update-v1.4.0-to-v1.5.0.20261216T110500Z.bak",
            fromVersion: "1.4.0",
            toVersion: "1.5.0",
            kind: "pre-update",
            createdAt: "2026-12-16T11:05:00Z",
            sizeBytes: 4_200_000,
            usedForRollback: true,
          },
          {
            file: "paprika.db.v16-to-v17.20261215T174200Z.bak",
            fromVersion: "v16",
            toVersion: "v17",
            kind: "migration",
            createdAt: "2026-12-15T17:42:00Z",
            sizeBytes: 3_900_000,
          },
        ],
      },
      onOpenBackupsFolder,
    });

    expect(screen.getByText("Versioned update backups")).toBeInTheDocument();
    expect(screen.getByText("2 snapshots")).toBeInTheDocument();
    expect(screen.getByText("1.4.0 → 1.5.0")).toBeInTheDocument();
    expect(screen.getByText("Used in rollback")).toBeInTheDocument();
    expect(screen.getByText("Restorable")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Open backups folder" }));
    expect(onOpenBackupsFolder).toHaveBeenCalledTimes(1);
  });

  it("shows Community: who turned federation on, and turning it on or off", async () => {
    const user = userEvent.setup();
    const props = setup({
      section: "community",
      community: { federation: { on: true, canChange: true, consent: { by: "app", at: Date.UTC(2026, 11, 8, 21, 40), version: 2, current: true }, listening: "127.0.0.1:4778" } },
    });
    expect(screen.getByText(/Turned on by app on .* · terms v2/)).toBeInTheDocument();
    expect(screen.getByText("Listener on 127.0.0.1:4778")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Turn off" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Turn off" }));
    await waitFor(() => expect(props.onCommunityTurnOff).toHaveBeenCalledWith("federation"));
    cleanup();
    const off = setup({ section: "community", community: { federation: { on: false, canChange: true, consent: null } } });
    await user.click(screen.getByRole("button", { name: "See the risks and turn on…" }));
    expect(off.onCommunityTurnOn).toHaveBeenCalledWith("federation");
  });

  it("shows Explore's block lists and own blocks, adds and removes them", async () => {
    const user = userEvent.setup();
    const onBlocklistAdd = vi.fn(fine);
    const onBlocklistRemove = vi.fn(fine);
    const onExploreUnblock = vi.fn(fine);
    setup({
      section: "community",
      community: {
        explore: {
          on: true,
          canChange: true,
          consent: { by: "app", at: 1, version: 1, current: true },
          announced: 1,
          peers: 14,
          blocklists: [{ url: "https://lista.paprikaspice.org/p.json", name: "lista.paprikaspice.org", entries: 12, fetchedAt: Date.UTC(2026, 11, 7) }],
          blocks: [{ kind: "publisher", value: "ed25519:abc" }],
        },
      },
      onBlocklistAdd,
      onBlocklistRemove,
      onExploreUnblock,
    });
    expect(screen.getByText("Announcing 1 library · 14 peers")).toBeInTheDocument();
    expect(screen.getByText("lista.paprikaspice.org · 12 entries")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(onBlocklistRemove).toHaveBeenCalledWith("https://lista.paprikaspice.org/p.json"));
    await user.click(screen.getByRole("button", { name: "Unblock" }));
    await waitFor(() => expect(onExploreUnblock).toHaveBeenCalledWith("publisher", "ed25519:abc"));
    await user.click(screen.getByRole("button", { name: "Add list…" }));
    const dialog = screen.getByRole("dialog", { name: "Follow a block list" });
    const follow = within(dialog).getByRole("button", { name: "Follow" });
    expect(follow).toBeDisabled();
    await user.type(within(dialog).getByRole("textbox", { name: "List address (https)" }), "https://lists.example.org/l.json");
    await user.type(within(dialog).getByRole("textbox", { name: "Signing key (ed25519:…)" }), "ed25519:W33l7xOiLJXO");
    await user.click(follow);
    await waitFor(() => expect(onBlocklistAdd).toHaveBeenCalledWith("https://lists.example.org/l.json", "ed25519:W33l7xOiLJXO"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Follow a block list" })).not.toBeInTheDocument());
  });

  it("keeps Community read only for a member who is not an admin", () => {
    setup({ section: "community", community: { federation: { on: false, canChange: false, consent: null } } });
    expect(screen.getByText("Only a team admin changes this.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "See the risks and turn on…" })).not.toBeInTheDocument();
  });

  it("saves Federation and Explore configuration in Community settings", async () => {
    const user = userEvent.setup();
    const onSaveFederationConfig = vi.fn(fine);
    const onSaveExploreConfig = vi.fn(fine);
    setup({
      section: "community",
      community: {
        explore: { on: true, canChange: true, consent: null, announced: 0, peers: 0, bootstrap: "" },
        federation: { on: true, canChange: true, consent: null, listening: "", publicUrl: "", listenAddr: "", defaultListenAddr: "127.0.0.1:4778" },
      },
      onSaveFederationConfig,
      onSaveExploreConfig,
    });
    await user.type(screen.getByRole("textbox", { name: /Bootstrap addresses/ }), "node1@127.0.0.1:4000");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaveExploreConfig).toHaveBeenCalledWith("node1@127.0.0.1:4000"));

    await user.type(screen.getByRole("textbox", { name: "Public HTTPS address" }), "https://design.example.org");
    await user.type(screen.getByRole("textbox", { name: /ActivityPub listener address/ }), "127.0.0.1:4779");
    await user.click(screen.getByRole("button", { name: "Save configuration" }));
    await waitFor(() => expect(onSaveFederationConfig).toHaveBeenCalledWith("https://design.example.org", "127.0.0.1:4779"));
  });

  it("toggles Google Fonts preference in Settings > Fonts", async () => {
    const user = userEvent.setup();
    const onWebFontsChange = vi.fn(fine);
    setup({
      section: "fonts",
      webFonts: { enabled: true, canChange: true },
      onWebFontsChange,
      fonts: [],
    });
    const toggle = screen.getByRole("switch", { name: "Download Google Fonts automatically" });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    await user.click(toggle);
    await waitFor(() => expect(onWebFontsChange).toHaveBeenCalledWith(false));
  });

  it("shows empty moderation states, terms-changed notice, and restores focus after removing a list", async () => {
    const user = userEvent.setup();
    const onBlocklistAdd = vi.fn(fine);
    const onBlocklistRemove = vi.fn(fine);
    setup({
      section: "community",
      community: {
        explore: {
          on: true,
          canChange: true,
          consent: { by: "app", at: 1, version: 1, current: true },
          announced: 1,
          peers: 0,
          blocklists: [{ url: "https://lista.paprikaspice.org/p.json", name: "lista.paprikaspice.org", entries: 5 }],
          blocks: [],
        },
        federation: {
          on: false,
          canChange: true,
          consent: { by: "app", at: 1, version: 1, current: false },
        },
      },
      onBlocklistAdd,
      onBlocklistRemove,
    });
    expect(screen.getByText("You blocked nothing.")).toBeInTheDocument();
    expect(screen.getByText("The terms changed in this version: federation stays off until you accept them again.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(onBlocklistRemove).toHaveBeenCalledWith("https://lista.paprikaspice.org/p.json"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Add list…" })).toHaveFocus());
  });

  it("shows the member public key in Profile and empty other-sessions note in Security", () => {
    setup({ section: "profile", deviceFingerprint: "4D07 · 2D38 · DF9B · 5168" });
    expect(screen.getByRole("heading", { name: "Member public key" })).toBeInTheDocument();
    expect(screen.getByText("4D07 · 2D38 · DF9B · 5168")).toBeInTheDocument();
    cleanup();
    setup({ section: "security", sessions: [sessions[0]!] });
    expect(screen.getByText("No other session is open.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "End the others" })).toBeDisabled();
  });

  describe("Fonts section (PAP-A-226)", () => {
    const sampleFont = {
      id: "f1",
      family: "Inter Display",
      weight: 400,
      italic: false,
      format: "ttf",
      fileName: "InterDisplay-Regular.ttf",
      bytes: 319488,
      sha256: "abc123",
      glyphCount: 3,
      upem: 2048,
      warnings: [] as string[],
      createdAt: "2026-12-17T10:00:00Z",
    };
    const restrictedFont = {
      id: "f2",
      family: "Brand Serif",
      weight: 700,
      italic: true,
      format: "woff2",
      fileName: "BrandSerif-BoldItalic.woff2",
      bytes: 92160,
      sha256: "def456",
      fsType: 0x0002,
      embedding: "restricted",
      noSubsetting: false,
      glyphCount: 0,
      upem: 0,
      warnings: ["Restricted license embedding"],
      createdAt: "2026-12-17T11:00:00Z",
    };
    const glyphsPayload = {
      font: sampleFont,
      glyphInspectionSupported: true,
      metrics: {
        upem: 2048,
        glyphCount: 3,
        isMonospace: false,
        ascender: 1984,
        descender: -494,
        lineGap: 0,
        xHeight: 1118,
        capHeight: 1490,
        underlinePosition: -150,
        underlineThickness: 100,
      },
      features: ["kern", "liga", "tnum"],
      axes: [{ tag: "wght", min: 100, default: 400, max: 900 }],
      glyphs: [
        { gid: 0, name: ".notdef", advance: 1024, hasOutline: true },
        { gid: 36, codepoints: [0x0041], name: "A", advance: 1366, hasOutline: true },
        { gid: 99, codepoints: [0x2192], name: "arrowright", advance: 1200, hasOutline: true },
      ],
    };
    const glyphDetailA = {
      gid: 36,
      codepoints: [0x0041],
      name: "A",
      hasOutline: true,
      advance: 1366,
      lsb: 42,
      rsb: 42,
      width: 1282,
      height: 1490,
      xMin: 42,
      yMin: 0,
      xMax: 1324,
      yMax: 1490,
      path: "M42 0 L683 -1490 L1324 0 Z",
    };

    it("imports fonts, shows empty state, surfaces duplicate conflicts, and renders export + delete confirmation", async () => {
      const user = userEvent.setup();
      const onImportFont = vi.fn(async () => ({ ok: false as const, failure: { kind: "conflict" as const } }));
      const onDeleteFont = vi.fn(fine);
      setup({
        section: "fonts",
        fonts: [],
        onImportFont,
        onDeleteFont,
      });
      expect(screen.getByText("No fonts imported yet")).toBeInTheDocument();
      const fontEmpty = document.querySelector<HTMLElement>("[data-empty-state]")!;
      expect(fontEmpty).toHaveAttribute("role", "status");
      expect(fontEmpty.className).toContain("w-full");
      expect(fontEmpty.querySelector("svg[data-kind=first-use]")).toBeInTheDocument();
      const input = screen.getByLabelText("Choose font files to import");
      await user.upload(input, new File(["ttf"], "Test.ttf", { type: "font/ttf" }));
      expect(onImportFont).toHaveBeenCalledTimes(1);
      expect(await screen.findByRole("alert")).toHaveTextContent("This font is already in your library.");

      cleanup();
      setup({
        section: "fonts",
        fonts: [sampleFont, restrictedFont],
        getFontExportUrl: (id) => `/api/user-fonts/${id}/file`,
        onDeleteFont,
        onLoadFontGlyphs: vi.fn(async () => ({ ok: true as const, value: glyphsPayload })),
        onLoadGlyphDetail: vi.fn(async () => ({ ok: true as const, value: glyphDetailA })),
      });
      const exportLink = screen.getByRole("link", { name: "Export Inter Display" });
      expect(exportLink).toHaveAttribute("href", "/api/user-fonts/f1/file");
      expect(exportLink).toHaveAttribute("download", "InterDisplay-Regular.ttf");
      expect(screen.getByText("Restricted")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Remove Inter Display" }));
      const dialog = await screen.findByRole("alertdialog");
      await user.click(within(dialog).getByRole("button", { name: "Remove font" }));
      await waitFor(() => expect(onDeleteFont).toHaveBeenCalledWith("f1"));
    });

    it("loads OpenType metrics, filters glyphs, renders SVG outline with parameters, and falls back gracefully on WOFF2", async () => {
      const user = userEvent.setup();
      const onLoadFontGlyphs = vi.fn(async (id: string) => ({
        ok: true as const,
        value: id === "f1" ? glyphsPayload : { ...glyphsPayload, font: restrictedFont, glyphInspectionSupported: false, features: [], axes: [], glyphs: [] },
      }));
      const onLoadGlyphDetail = vi.fn(async (_fontId: string, gid: number) => ({
        ok: true as const,
        value: { ...glyphDetailA, gid, name: gid === 99 ? "arrowright" : "A", codepoints: gid === 99 ? [0x2192] : [0x0041] },
      }));

      setup({
        section: "fonts",
        fonts: [sampleFont, restrictedFont],
        onLoadFontGlyphs,
        onLoadGlyphDetail,
      });

      await waitFor(() => expect(screen.getByLabelText("Font metrics")).toHaveTextContent("UPEM 2048"));
      expect(screen.getByLabelText("OpenType features")).toHaveTextContent("liga");
      expect(screen.getByLabelText("Variable axes")).toHaveTextContent("wght 100–900 (400)");
      await waitFor(() => expect(screen.getByRole("img", { name: "Outline preview for glyph #36" })).toBeInTheDocument());
      expect(screen.getByLabelText("Glyph parameters")).toHaveTextContent("U+0041");
      expect(screen.getByLabelText("Glyph parameters")).toHaveTextContent("1366 u");
      expect(screen.getByLabelText("Glyph parameters")).toHaveTextContent("42 u / 42 u");

      // Filter to Symbols and select U+2192
      await user.click(screen.getByRole("button", { name: "Symbols" }));
      await user.click(screen.getByRole("option", { name: /U\+2192/ }));
      await waitFor(() => expect(onLoadGlyphDetail).toHaveBeenCalledWith("f1", 99));

      // Switch to WOFF2 font -> shows graceful fallback message
      await user.click(within(screen.getByRole("list", { name: "User fonts" }).querySelector('[data-font-id="f2"]') as HTMLElement).getByRole("button", { name: "Glyphs" }));
      expect(await screen.findByText(/WOFF2 files can be stored and exported here/)).toBeInTheDocument();
    });
  });
});
