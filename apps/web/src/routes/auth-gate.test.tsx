import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Notifications } from "@/components/notifications";
import { dismissToasts } from "@/lib/notify";
import { AuthGate } from "./-auth-gate";

type Reply = { status?: number; body: unknown; headers?: Record<string, string> };

const codes = ["7KQ2M-X9D4F-R8T1V-H3NCP", "B5W8Z-0QJ6K-M2R7X-T4YVA", "N3F9C-K1P5H-W7D2Q-G8ZXM", "Q6T4V-R2M8B-Y5K1J-C9WHD", "H8X1Z-D4N7Q-P3V6F-K2BTR", "M2C5Y-W9G3T-J7R4K-X1QNE"];

function serve(routes: Record<string, (init?: RequestInit) => Reply>) {
  const calls: { path: string; body?: unknown }[] = [];
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const route = routes[path];
    const reply = route ? route(init) : { status: 404, body: { error: "not found" } };
    return Promise.resolve(
      new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { "content-type": "application/json", ...reply.headers } }),
    );
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AuthGate>
        <p>the app</p>
      </AuthGate>
      <Notifications />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  dismissToasts();
});

describe("AuthGate", () => {
  it("renders the app when the server runs without login", async () => {
    serve({ "/api/auth/state": () => ({ body: { login: false } }) });
    mount();
    expect(await screen.findByText("the app")).toBeInTheDocument();
  });

  it("walks the first setup: profile, codes, the optional steps, then the app", async () => {
    const user = userEvent.setup();
    let state: unknown = {
      login: true,
      state: "setup",
      authenticated: false,
      setup: { claimed: true, expired: false, mine: true, from: "127.0.0.1", expiresAt: "2026-12-04T21:34:00Z", pending: false, minPassword: 12 },
    };
    const calls = serve({
      "/api/auth/state": () => ({ body: state }),
      "/api/auth/setup": () => ({ body: { codes, next: "/api/auth/setup/confirm" } }),
      "/api/auth/setup/confirm": () => {
        state = { login: true, state: "unlocked", authenticated: true, recoveryCodesLeft: 6 };
        return { body: { state: "unlocked", recoveryCodesLeft: 6 } };
      },
      "/api/auth/2fa/setup": () => ({ body: { secret: "AAAABBBBCCCCDDDD", uri: "otpauth://totp/Paprika:Leo" } }),
      "/api/backup/status": () => ({ body: { configured: false } }),
    });
    mount();
    expect(await screen.findByRole("heading", { name: "Create the owner profile" })).toBeInTheDocument();
    expect(screen.queryByText("the app")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Your name"), "Leo");
    await user.type(screen.getByLabelText("Password"), "correct horse battery");
    await user.type(screen.getByLabelText("Repeat the password"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("heading", { name: "Save the recovery codes" })).toBeInTheDocument();
    await user.type(screen.getByLabelText("Type one of the codes to continue"), codes[2] as string);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("heading", { name: "Two-step verification" })).toBeInTheDocument();
    expect(screen.queryByText("the app")).not.toBeInTheDocument();
    expect(await screen.findByText("AAAA BBBB CCCC DDDD")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Skip" }));
    expect(await screen.findByRole("heading", { name: "Automatic backup" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("heading", { name: "Connect an agent (optional)" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Skip" }));
    expect(await screen.findByText("the app")).toBeInTheDocument();
    expect(calls.find((call) => call.path === "/api/auth/setup")?.body).toEqual({ name: "Leo", password: "correct horse battery" });
    expect(calls.find((call) => call.path === "/api/auth/setup/confirm")?.body).toEqual({ code: codes[2] });
  });

  it("encrypts an old plain database at the end of the setup with the password typed in the profile", async () => {
    const user = userEvent.setup();
    let state: unknown = {
      login: true,
      state: "setup",
      authenticated: false,
      setup: { claimed: true, expired: false, mine: true, from: "127.0.0.1", expiresAt: "2026-12-04T21:34:00Z", pending: false, minPassword: 12, plainDatabase: true },
    };
    const calls = serve({
      "/api/auth/state": () => ({ body: state }),
      "/api/auth/setup": () => ({ body: { codes } }),
      "/api/auth/setup/confirm": () => {
        state = { login: true, state: "unlocked", authenticated: true, recoveryCodesLeft: 6, encryption: { state: "plain", canEncrypt: true, plainCopy: null } };
        return { body: { state: "unlocked", recoveryCodesLeft: 6 } };
      },
      "/api/auth/2fa/setup": () => ({ body: { secret: "AAAABBBBCCCCDDDD", uri: "otpauth://totp/Paprika:Leo" } }),
      "/api/backup/status": () => ({ body: { configured: false } }),
      "/api/auth/encrypt": () => ({ body: { encryption: { state: "encrypted", canEncrypt: false, plainCopy: "paprika.db.plain-20261205T140200Z.bak" }, importedAgent: true } }),
      "/api/auth/plain-copy/delete": () => ({ body: { removed: ["paprika.db.plain-20261205T140200Z.bak"] } }),
    });
    mount();
    expect(await screen.findByRole("heading", { name: "Protect this Paprika" })).toBeInTheDocument();
    await user.type(screen.getByLabelText("Your name"), "Leo");
    await user.type(screen.getByLabelText("Password"), "correct horse battery");
    await user.type(screen.getByLabelText("Repeat the password"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(await screen.findByLabelText("Type one of the codes to continue"), codes[0] as string);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(await screen.findByRole("button", { name: "Skip" }));
    await user.click(await screen.findByRole("button", { name: "Continue" }));
    await user.click(await screen.findByRole("button", { name: "Skip" }));
    expect(await screen.findByRole("heading", { name: "Encrypt the data" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Encrypt now" }));
    expect(await screen.findByRole("heading", { name: "Data encrypted" })).toBeInTheDocument();
    expect(calls.find((call) => call.path === "/api/auth/encrypt")?.body).toEqual({ password: "correct horse battery" });
    await user.click(screen.getByRole("button", { name: "Delete the plain copy" }));
    expect(await screen.findByText("Deleted")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open the workspaces" }));
    expect(await screen.findByText("the app")).toBeInTheDocument();
  });

  it("asks for the authenticator code after the right password", async () => {
    const user = userEvent.setup();
    let state: unknown = { login: true, state: "locked", authenticated: false };
    const calls = serve({
      "/api/auth/state": () => ({ body: state }),
      "/api/auth/unlock": (init) => {
        const body = JSON.parse(String(init?.body)) as { totp?: string };
        if (!body.totp) return { status: 401, body: { error: "two-factor code required", twoFactor: true } };
        if (body.totp !== "123456") return { status: 401, body: { error: "wrong two-factor code" } };
        state = { login: true, state: "unlocked", authenticated: true, recoveryCodesLeft: 6 };
        return { body: { state: "unlocked", recoveryCodesLeft: 6 } };
      },
    });
    mount();
    await user.type(await screen.findByLabelText("Password"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Unlock" }));
    expect(await screen.findByRole("heading", { name: "Authenticator app code" })).toBeInTheDocument();
    await user.type(screen.getByLabelText("6-digit code"), "000000");
    await user.click(screen.getByRole("button", { name: "Unlock" }));
    expect(await screen.findByText(/Wrong or expired code/)).toBeInTheDocument();
    await user.clear(screen.getByLabelText("6-digit code"));
    await user.type(screen.getByLabelText("6-digit code"), "123456");
    await user.click(screen.getByRole("button", { name: "Unlock" }));
    expect(await screen.findByText("the app")).toBeInTheDocument();
    expect(calls.filter((call) => call.path === "/api/auth/unlock").at(-1)?.body).toEqual({ password: "correct horse battery", totp: "123456" });
  });

  it("keeps Remember on this computer through the authenticator code and warns when the keychain refuses", async () => {
    const user = userEvent.setup();
    let state: unknown = { login: true, state: "locked", authenticated: false, desktop: { keychain: "secret-service", remembered: false, rememberFailed: false } };
    const calls = serve({
      "/api/auth/state": () => ({ body: state }),
      "/api/auth/unlock": (init) => {
        const body = JSON.parse(String(init?.body)) as { totp?: string };
        if (!body.totp) return { status: 401, body: { error: "two-factor code required", twoFactor: true } };
        state = { login: true, state: "unlocked", authenticated: true, recoveryCodesLeft: 6 };
        return { body: { state: "unlocked", recoveryCodesLeft: 6, remembered: false } };
      },
    });
    mount();
    await user.type(await screen.findByLabelText("Password"), "correct horse battery");
    await user.click(screen.getByRole("checkbox", { name: "Remember on this computer" }));
    await user.click(screen.getByRole("button", { name: "Unlock" }));
    await user.type(await screen.findByLabelText("6-digit code"), "123456");
    await user.click(screen.getByRole("button", { name: "Unlock" }));
    expect(await screen.findByText("the app")).toBeInTheDocument();
    expect(calls.filter((call) => call.path === "/api/auth/unlock").at(-1)?.body).toEqual({ password: "correct horse battery", totp: "123456", remember: true });
    expect(await screen.findByText(/did not keep the key/)).toBeInTheDocument();
  });

  it("shows the busy screen to a browser that did not claim the setup", async () => {
    serve({
      "/api/auth/state": () => ({
        body: { login: true, state: "setup", authenticated: false, setup: { claimed: true, expired: false, mine: false, from: "127.0.0.1", expiresAt: "2026-12-04T21:34:00Z", pending: false, minPassword: 12 } },
      }),
    });
    mount();
    expect(await screen.findByRole("heading", { name: "Setup in progress" })).toBeInTheDocument();
  });

  it("shows the expired screen after the window", async () => {
    serve({
      "/api/auth/state": () => ({ body: { login: true, state: "setup", authenticated: false, setup: { claimed: true, expired: true, mine: true, pending: false, minPassword: 12 } } }),
    });
    mount();
    expect(await screen.findByRole("heading", { name: "The setup time ran out" })).toBeInTheDocument();
  });

  it("unlocks with the password, and counts the wait of a 429", async () => {
    const user = userEvent.setup();
    let state: unknown = { login: true, state: "locked", authenticated: false };
    let tries = 0;
    serve({
      "/api/auth/state": () => ({ body: state }),
      "/api/auth/unlock": () => {
        tries++;
        if (tries === 1) return { status: 401, body: { error: "wrong password" } };
        if (tries === 2) return { status: 429, body: { error: "too many attempts", retryAfter: 32 }, headers: { "retry-after": "32" } };
        state = { login: true, state: "unlocked", authenticated: true, recoveryCodesLeft: 6 };
        return { body: { state: "unlocked", recoveryCodesLeft: 6 } };
      },
    });
    mount();
    expect(await screen.findByRole("heading", { name: "This Paprika is locked" })).toBeInTheDocument();
    await user.type(screen.getByLabelText("Password"), "wrong wrong wrong");
    await user.click(screen.getByRole("button", { name: "Unlock" }));
    expect(await screen.findByText("Wrong password.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Unlock" }));
    expect(await screen.findByRole("button", { name: "Unlock in 0:32" })).toBeDisabled();
  });

  it("unlocks with a recovery code and warns how many are left", async () => {
    const user = userEvent.setup();
    let state: unknown = { login: true, state: "locked", authenticated: false };
    const calls = serve({
      "/api/auth/state": () => ({ body: state }),
      "/api/auth/unlock": () => {
        state = { login: true, state: "unlocked", authenticated: true, recoveryCodesLeft: 5 };
        return { body: { state: "unlocked", recoveryCodesLeft: 5 } };
      },
    });
    mount();
    await user.click(await screen.findByRole("button", { name: "Forgot the password: use a recovery code" }));
    await user.type(screen.getByLabelText("Recovery code"), codes[4] as string);
    await user.type(screen.getByLabelText("New password"), "a brand new phrase");
    await user.type(screen.getByLabelText("Repeat the new password"), "a brand new phrase");
    await user.click(screen.getByRole("button", { name: "Change the password and unlock" }));
    expect(await screen.findByText("the app")).toBeInTheDocument();
    expect(await screen.findByText("5 recovery codes left")).toBeInTheDocument();
    expect(calls.find((call) => call.path === "/api/auth/unlock")?.body).toEqual({ code: codes[4], newPassword: "a brand new phrase" });
  });

  it("asks an open server for the password when this browser has no session", async () => {
    serve({ "/api/auth/state": () => ({ body: { login: true, state: "unlocked", authenticated: false } }) });
    mount();
    expect(await screen.findByRole("heading", { name: "Sign in to this Paprika" })).toBeInTheDocument();
  });

  it("offers the localhost link when setup is unclaimed outside Docker", async () => {
    serve({
      "/api/auth/state": () => ({
        body: { login: true, state: "setup", authenticated: false, setup: { claimed: false, expired: false, pending: false, minPassword: 12, docker: false } },
      }),
    });
    mount();
    const link = await screen.findByRole("link", { name: "Open in localhost" });
    expect(link).toHaveAttribute("href", expect.stringMatching(/^http:\/\/localhost:\d+\/$/));
    expect(link).toHaveAttribute("target", "_blank");
  });
});
