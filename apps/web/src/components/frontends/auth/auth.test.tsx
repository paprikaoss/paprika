import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RecoveryScreen, SetupBusyScreen, SetupCodesScreen, SetupExpiredScreen, SetupProfileScreen, UnlockScreen } from "./auth-screens";
import { codesFile, countdown, isShownCode, normalizeCode, onboardingSteps, passwordStrength } from "./model";
import { AgentStepScreen, BackupStepScreen, EncryptDoneScreen, EncryptFailedScreen, EncryptStepScreen, TwoFactorCodeScreen, TwoFactorStepScreen } from "./onboarding-screens";
import type { AuthFailure } from "./types";

const codes = ["7KQ2M-X9D4F-R8T1V-H3NCP", "B5W8Z-0QJ6K-M2R7X-T4YVA", "N3F9C-K1P5H-W7D2Q-G8ZXM", "Q6T4V-R2M8B-Y5K1J-C9WHD", "H8X1Z-D4N7Q-P3V6F-K2BTR", "M2C5Y-W9G3T-J7R4K-X1QNE"];

describe("auth model", () => {
  it("reads codes as the server does", () => {
    expect(normalizeCode(" b5w8z-oqj6k m2r7x-t4yva ")).toBe("B5W8Z0QJ6KM2R7XT4YVA");
    expect(normalizeCode("il")).toBe("11");
    expect(isShownCode(codes, "q6t4vr2m8by5k1jc9whd")).toBe(true);
    expect(isShownCode(codes, "Q6T4V-R2M8B-Y5K1J-C9WHE")).toBe(false);
    expect(isShownCode(codes, "")).toBe(false);
  });

  it("grades the password by length from the server's minimum", () => {
    expect(passwordStrength("", 12).key).toBe("empty");
    expect(passwordStrength("a".repeat(11), 12)).toMatchObject({ level: 1, key: "short" });
    expect(passwordStrength("a".repeat(12), 12)).toMatchObject({ level: 2, key: "fair" });
    expect(passwordStrength("a".repeat(16), 12)).toMatchObject({ level: 3, key: "good" });
    expect(passwordStrength("a".repeat(20), 12)).toMatchObject({ level: 4, key: "great" });
  });

  it("formats the wait and the codes file", () => {
    expect(countdown(32)).toBe("0:32");
    expect(countdown(900)).toBe("15:00");
    expect(codesFile(codes.slice(0, 2), "T")).toBe("T\n\n1. 7KQ2M-X9D4F-R8T1V-H3NCP\n2. B5W8Z-0QJ6K-M2R7X-T4YVA\n");
  });
});

describe("SetupProfileScreen", () => {
  it("continues only with a name, a long enough password and the same password twice", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(() => Promise.resolve(undefined));
    render(<SetupProfileScreen minPassword={12} expiresAt="2026-12-04T21:34:00Z" onSubmit={onSubmit} />);
    expect(screen.getByRole("heading", { name: "Create the owner profile" })).toBeInTheDocument();
    expect(screen.getByText(/Setup reserved for this browser until/)).toBeInTheDocument();
    const next = screen.getByRole("button", { name: "Continue" });
    expect(next).toBeDisabled();
    await user.type(screen.getByLabelText("Your name"), "  Leo  ");
    await user.type(screen.getByLabelText("Password"), "short");
    expect(screen.getByText("Too short: 5 characters. Use 12 or more.")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Password"), " but now a phrase");
    await user.type(screen.getByLabelText("Repeat the password"), "short but now a phras");
    expect(screen.getByLabelText("Repeat the password")).toHaveAccessibleDescription("The passwords are not the same.");
    expect(next).toBeDisabled();
    await user.type(screen.getByLabelText("Repeat the password"), "e");
    expect(next).toBeEnabled();
    await user.click(next);
    expect(onSubmit).toHaveBeenCalledWith("Leo", "short but now a phrase");
  });

  it("shows the server's refusal", async () => {
    const user = userEvent.setup();
    render(<SetupProfileScreen minPassword={12} onSubmit={() => Promise.resolve({ kind: "busy" })} />);
    await user.type(screen.getByLabelText("Your name"), "Leo");
    await user.type(screen.getByLabelText("Password"), "correct horse battery");
    await user.type(screen.getByLabelText("Repeat the password"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Another browser is already setting up this Paprika.");
  });
});

describe("SetupCodesScreen", () => {
  it("lists the six codes and continues only with one of them", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn(() => Promise.resolve(undefined));
    render(<SetupCodesScreen codes={codes} onConfirm={onConfirm} />);
    const list = screen.getByRole("list", { name: "Recovery codes" });
    expect(list.querySelectorAll("li")).toHaveLength(6);
    expect(screen.getByText("Without the password and the codes, nothing opens")).toBeInTheDocument();
    const next = screen.getByRole("button", { name: "Continue" });
    const field = screen.getByLabelText("Type one of the codes to continue");
    await user.type(field, "Q6T4V-R2M8B-Y5K1J-C9WHE");
    expect(next).toBeDisabled();
    await user.clear(field);
    await user.type(field, "q6t4v r2m8b y5k1j c9whd");
    expect(next).toBeEnabled();
    await user.click(next);
    expect(onConfirm).toHaveBeenCalledWith("q6t4v r2m8b y5k1j c9whd");
  });

  it("copies the codes", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<SetupCodesScreen codes={codes} onConfirm={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith(codesFile(codes, "Paprika recovery codes. Each one works once."));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
  });
});

describe("UnlockScreen", () => {
  it("unlocks with the password and says when it is wrong", async () => {
    const user = userEvent.setup();
    const onUnlock = vi.fn(() => Promise.resolve({ kind: "wrong-password" as const }));
    render(<UnlockScreen variant="locked" onUnlock={onUnlock} onUseCode={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "This Paprika is locked" })).toBeInTheDocument();
    await user.type(screen.getByLabelText("Password"), "nope nope nope");
    await user.click(screen.getByRole("button", { name: "Unlock" }));
    expect(onUnlock).toHaveBeenCalledWith("nope nope nope");
    expect(await screen.findByText("Wrong password.")).toBeInTheDocument();
  });

  it("offers Remember on this computer only in the desktop app and sends the choice", async () => {
    const user = userEvent.setup();
    const onUnlock = vi.fn(() => Promise.resolve(undefined));
    const { rerender } = render(<UnlockScreen variant="locked" remember={{ keychain: "macos", checked: false, failed: false }} onUnlock={onUnlock} onUseCode={vi.fn()} />);
    const box = screen.getByRole("checkbox", { name: "Remember on this computer" });
    expect(box).not.toBeChecked();
    expect(screen.getByText(/macOS Keychain/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Password"), "a long owner password");
    await user.click(box);
    expect(box).toBeChecked();
    expect(box).toHaveAttribute("data-checked");
    await user.click(screen.getByRole("button", { name: "Unlock" }));
    expect(onUnlock).toHaveBeenCalledWith("a long owner password", true);
    rerender(<UnlockScreen variant="locked" remember={{ keychain: "none", checked: false, failed: true }} onUnlock={onUnlock} onUseCode={vi.fn()} />);
    expect(screen.getByRole("checkbox", { name: "Remember on this computer" })).toBeDisabled();
    expect(screen.getByText("The remembered key did not work")).toBeInTheDocument();
    expect(screen.getByText(/no Secret Service running/)).toBeInTheDocument();
  });

  it("has no Remember box in a browser", () => {
    render(<UnlockScreen variant="signin" onUnlock={vi.fn()} onUseCode={vi.fn()} />);
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("counts down a 429 and gives the button back at zero", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<UnlockScreen variant="signin" onUnlock={() => Promise.resolve({ kind: "rate-limited", retryAfter: 3 })} onUseCode={vi.fn()} />);
      expect(screen.getByRole("heading", { name: "Sign in to this Paprika" })).toBeInTheDocument();
      await user.type(screen.getByLabelText("Password"), "again and again");
      await user.click(screen.getByRole("button", { name: "Unlock" }));
      expect(await screen.findByText("Too many attempts")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Unlock in 0:03" })).toBeDisabled();
      await act(async () => {
        vi.advanceTimersByTime(4500);
      });
      expect(screen.getByRole("button", { name: "Unlock" })).toBeEnabled();
      expect(screen.queryByText("Too many attempts")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("goes to the recovery code", async () => {
    const user = userEvent.setup();
    const onUseCode = vi.fn();
    render(<UnlockScreen variant="locked" onUnlock={vi.fn()} onUseCode={onUseCode} />);
    await user.click(screen.getByRole("button", { name: "Forgot the password: use a recovery code" }));
    expect(onUseCode).toHaveBeenCalled();
  });
});

describe("RecoveryScreen", () => {
  it("sends the code with a new password and shows a wrong code on the code field", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(() => Promise.resolve({ kind: "wrong-code" as const }));
    const onBack = vi.fn();
    render(<RecoveryScreen minPassword={12} onSubmit={onSubmit} onBack={onBack} />);
    const next = screen.getByRole("button", { name: "Change the password and unlock" });
    await user.type(screen.getByLabelText("Recovery code"), "H8X1Z-D4N7Q-P3V6F-K2BTR");
    await user.type(screen.getByLabelText("New password"), "a brand new phrase");
    expect(next).toBeDisabled();
    await user.type(screen.getByLabelText("Repeat the new password"), "a brand new phrase");
    await user.click(next);
    expect(onSubmit).toHaveBeenCalledWith("H8X1Z-D4N7Q-P3V6F-K2BTR", "a brand new phrase");
    expect(await screen.findByText("That code does not open this Paprika, or it was already used.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back to the password" }));
    expect(onBack).toHaveBeenCalled();
  });
});

describe("setup states", () => {
  it("tells another browser where the setup is happening", () => {
    render(<SetupBusyScreen from="127.0.0.1" startedAt="2026-12-04T21:04:00Z" expiresAt="2026-12-04T21:34:00Z" />);
    expect(screen.getByRole("heading", { name: "Setup in progress" })).toBeInTheDocument();
    expect(screen.getByText(/from 127.0.0.1/)).toBeInTheDocument();
    expect(screen.getByText(/restart Paprika to start over/)).toBeInTheDocument();
  });

  it("asks a remote browser to use the computer that runs Paprika and links to localhost", () => {
    render(<SetupBusyScreen localUrl="http://localhost:4777/" />);
    expect(screen.getByRole("heading", { name: "Set up on this computer" })).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Open in localhost" });
    expect(link).toHaveAttribute("href", "http://localhost:4777/");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText("http://localhost:4777/")).toBeInTheDocument();
    expect(screen.getByText("paprika setup-link")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy the command" })).toBeInTheDocument();
  });

  it("points a Docker install to the setup link command", async () => {
    const user = userEvent.setup();
    render(<SetupBusyScreen docker localUrl="http://localhost:4777/" />);
    expect(screen.getByRole("heading", { name: "Set up from the terminal" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open in localhost" })).not.toBeInTheDocument();
    expect(screen.getByText("docker compose exec paprika /app/paprika setup-link")).toBeInTheDocument();
    expect(screen.getByText(/works once, lasts 10 minutes/)).toBeInTheDocument();
    expect(screen.queryByText(/docker compose restart/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Copy the command" }));
    expect(await navigator.clipboard.readText()).toBe("docker compose exec paprika /app/paprika setup-link");
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("keeps the setup in progress screen when another browser holds it, even in Docker", () => {
    render(<SetupBusyScreen docker from="172.17.0.1" startedAt="2026-12-04T21:04:00Z" expiresAt="2026-12-04T21:34:00Z" />);
    expect(screen.getByRole("heading", { name: "Setup in progress" })).toBeInTheDocument();
    expect(screen.queryByText(/setup-link/)).not.toBeInTheDocument();
  });

  it("reloads after the window expired", async () => {
    const user = userEvent.setup();
    const onReload = vi.fn();
    render(<SetupExpiredScreen onReload={onReload} />);
    await user.click(screen.getByRole("button", { name: "I restarted it: reload" }));
    expect(onReload).toHaveBeenCalled();
  });
});

const steps = onboardingSteps(true);

describe("onboarding steps", () => {
  it("adds the optional steps, and the encryption last for an old plain database", () => {
    expect(onboardingSteps(false)).toEqual(["profile", "codes", "twoFactor", "backup", "agent"]);
    expect(steps.at(-1)).toBe("encrypt");
  });

  it("welcomes an old plain database with the migration text and the encrypt step", () => {
    render(<SetupProfileScreen minPassword={12} steps={steps} variant="migration" onSubmit={vi.fn(() => Promise.resolve(undefined))} />);
    expect(screen.getByRole("heading", { name: "Protect this Paprika" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Setup steps" }).children).toHaveLength(6);
    expect(screen.getByText("Encrypt")).toBeInTheDocument();
  });

  it("turns on two-step verification with six digits, or skips it", async () => {
    const user = userEvent.setup();
    const onEnable = vi.fn(() => Promise.resolve<AuthFailure | undefined>({ kind: "wrong-totp" }));
    const onSkip = vi.fn();
    render(<TwoFactorStepScreen steps={steps} secret="AAAABBBBCCCCDDDD" uri="otpauth://totp/Paprika:Leonardo" onEnable={onEnable} onSkip={onSkip} />);
    expect(screen.getByText("AAAA BBBB CCCC DDDD")).toBeInTheDocument();
    const enable = screen.getByRole("button", { name: "Turn on and continue" });
    await user.type(screen.getByLabelText("6-digit code"), "48210");
    expect(enable).toBeDisabled();
    await user.type(screen.getByLabelText("6-digit code"), "5");
    await user.click(enable);
    expect(onEnable).toHaveBeenCalledWith("482105");
    expect(screen.getByLabelText("6-digit code")).toHaveAccessibleDescription(/Wrong or expired code/);
    await user.click(screen.getByRole("button", { name: "Skip" }));
    expect(onSkip).toHaveBeenCalled();
  });

  it("runs the first backup when a destination is set and explains how to set one otherwise", async () => {
    const user = userEvent.setup();
    const onRun = vi.fn(() => Promise.resolve(undefined));
    const { unmount } = render(<BackupStepScreen steps={steps} destination="s3://estudio/paprika" docsUrl="https://example.test" onRun={onRun} onSkip={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Make the first backup" }));
    expect(onRun).toHaveBeenCalled();
    unmount();
    render(<BackupStepScreen steps={steps} docsUrl="https://example.test" onRun={onRun} onSkip={vi.fn()} />);
    expect(screen.getByRole("link", { name: "How to set it up" })).toHaveAttribute("href", "https://example.test");
    expect(screen.queryByRole("button", { name: "Make the first backup" })).not.toBeInTheDocument();
  });

  it("creates the first agent token and shows its configuration once", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn(() => Promise.resolve({ token: "ppk_TESTTOKEN" }));
    const onFinish = vi.fn();
    render(<AgentStepScreen steps={steps} mcpUrl="http://127.0.0.1:4777/mcp" onCreate={onCreate} onFinish={onFinish} />);
    await user.type(screen.getByLabelText("Agent name"), "Claude");
    await user.click(screen.getByRole("button", { name: "Create the token" }));
    expect(onCreate).toHaveBeenCalledWith("Claude");
    expect(screen.getByText(/Bearer ppk_TESTTOKEN/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Finish" }));
    expect(onFinish).toHaveBeenCalled();
  });

  it("encrypts, then offers to open the workspaces and delete the plain copy", async () => {
    const user = userEvent.setup();
    const onEncrypt = vi.fn();
    const { unmount } = render(<EncryptStepScreen steps={steps} onEncrypt={onEncrypt} />);
    await user.click(screen.getByRole("button", { name: "Encrypt now" }));
    expect(onEncrypt).toHaveBeenCalled();
    unmount();
    const onDeleteCopy = vi.fn(() => Promise.resolve(undefined));
    render(<EncryptDoneScreen plainCopy="paprika.db.plain-20261205T140200Z.bak" importedAgent onOpen={vi.fn()} onDeleteCopy={onDeleteCopy} />);
    expect(screen.getByText("Agent imported")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete the plain copy" }));
    expect(onDeleteCopy).toHaveBeenCalled();
    expect(screen.getByText("Deleted")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete the plain copy" })).not.toBeInTheDocument();
  });

  it("shows where the migration stopped and that nothing was lost", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    render(<EncryptFailedScreen error="disk full" onRetry={onRetry} />);
    expect(screen.getByText("disk full")).toBeInTheDocument();
    expect(screen.getByText("Nothing was lost")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalled();
  });
});

describe("TwoFactorCodeScreen", () => {
  it("unlocks with the code and offers a recovery code for a lost phone", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(() => Promise.resolve<AuthFailure | undefined>({ kind: "wrong-totp" }));
    const onUseCode = vi.fn();
    render(<TwoFactorCodeScreen onSubmit={onSubmit} onUseCode={onUseCode} />);
    await user.type(screen.getByLabelText("6-digit code"), "123456");
    await user.click(screen.getByRole("button", { name: "Unlock" }));
    expect(onSubmit).toHaveBeenCalledWith("123456");
    expect(screen.getByLabelText("6-digit code")).toHaveAccessibleDescription(/Wrong or expired code/);
    await user.click(screen.getByRole("button", { name: "Lost the phone: use a recovery code" }));
    expect(onUseCode).toHaveBeenCalled();
  });
});
