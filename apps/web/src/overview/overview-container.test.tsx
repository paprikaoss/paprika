import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Notifications } from "@/components/notifications";
import { LiveProvider } from "@/data/live";
import { createLiveRig, type LiveRig } from "@/test/live-harness";
import { createQueryClient } from "@/data/query-client";
import { dismissToasts } from "@/lib/notify";
import i18n from "@/i18n";
import { themeStorageKey } from "@/lib/theme";
import { OverviewContainer } from "./overview-container";

const workspace = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  nodes: 12,
  updatedAt: Date.now(),
  active: false,
  cover: null,
  archived: false,
  folderId: "",
  preview: [],
  ...extra,
});

const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

type Handler = (url: string, init?: RequestInit) => Promise<Response>;

function mount(handler: Handler, rig: LiveRig = createLiveRig(), editorLoader?: (workspaceId: string) => Promise<void> | undefined) {
  const fetchMock = vi.fn(handler);
  vi.stubGlobal("fetch", fetchMock);
  window.scrollTo = () => {};
  const queryClient = createQueryClient();
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <LiveProvider client={rig.client}>
          <Outlet />
          <Notifications />
        </LiveProvider>
      </QueryClientProvider>
    ),
  });
  const home = createRoute({ getParentRoute: () => root, path: "/", component: OverviewContainer });
  const editor = createRoute({ getParentRoute: () => root, path: "/w/$workspaceId", loader: ({ params }) => editorLoader?.(params.workspaceId), component: () => <div data-testid="editor-route">{editor.useParams().workspaceId}</div> });
  const settings = createRoute({ getParentRoute: () => root, path: "/settings", component: () => <div data-testid="settings-route">settings</div> });
  const router = createRouter({ routeTree: root.addChildren([home, editor, settings]), history: createMemoryHistory({ initialEntries: ["/"] }) });
  render(<RouterProvider router={router} />);
  return { fetchMock, router, rig, queryClient };
}

afterEach(() => {
  dismissToasts();
  vi.unstubAllGlobals();
});

describe("/ (overview)", () => {
  it("lists the workspaces the server returns", async () => {
    mount((url) => (url.startsWith("/api/workspaces?") || url === "/api/workspaces" ? reply({ active: "a", workspaces: [workspace("a", "Demo Paprika", { active: true }), workspace("b", "Checkout")], folders: [] }) : reply({}, 404)));
    expect(await screen.findByText("Demo Paprika")).toBeInTheDocument();
    expect(screen.getByText("Checkout")).toBeInTheDocument();
    const xLink = screen.getByRole("link", { name: "Follow @paprikaoss on X" });
    expect(xLink).toHaveAttribute("href", "https://x.com/paprikaoss");
    expect(xLink).toHaveAttribute("target", "_blank");
    expect(xLink).toHaveAttribute("rel", "noopener noreferrer");
    const ytLink = screen.getByRole("link", { name: "Watch @paprikaoss on YouTube" });
    expect(ytLink).toHaveAttribute("href", "https://www.youtube.com/@paprikaoss");
    expect(ytLink).toHaveAttribute("target", "_blank");
    expect(ytLink).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("opens a workspace: navigates first, then tells the server to make it the active one", async () => {
    const user = userEvent.setup();
    const { fetchMock, router } = mount((url, init) => {
      if (url.startsWith("/api/workspaces?") || url === "/api/workspaces") return reply({ active: "a", workspaces: [workspace("a", "Demo Paprika", { active: true }), workspace("b", "Checkout")], folders: [] });
      if (url === "/api/workspaces/b/open" && init?.method === "POST") return reply({ workspace: workspace("b", "Checkout", { active: true }), version: 3 });
      return reply({}, 404);
    });
    await user.click(await screen.findByRole("button", { name: /Checkout/ }));
    expect(await screen.findByTestId("editor-route")).toHaveTextContent("b");
    expect(router.state.location.pathname).toBe("/w/b");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/workspaces/b/open", expect.objectContaining({ method: "POST" })));
  });

  it("opens another card after the person came back while the canvas was still loading", async () => {
    Object.defineProperty(navigator, "gpu", { value: {}, configurable: true });
    let finish = () => {};
    const finished = new Promise<void>((resolve) => (finish = resolve));
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
    Object.defineProperty(document, "startViewTransition", {
      configurable: true,
      value: (update: () => Promise<void>) => {
        void update();
        return { finished };
      },
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const { router } = mount(
        (url, init) => {
          if (url.startsWith("/api/workspaces?") || url === "/api/workspaces") return reply({ active: "a", workspaces: [workspace("a", "Demo Paprika", { active: true }), workspace("b", "Checkout"), workspace("c", "Landing")], folders: [] });
          const open = /^\/api\/workspaces\/(\w)\/open$/.exec(url);
          if (open && init?.method === "POST") return reply({ workspace: workspace(open[1]!, open[1]!, { active: true }), version: 3 });
          return reply({}, 404);
        },
        createLiveRig(),
        (workspaceId) => (workspaceId === "b" ? new Promise<void>(() => {}) : undefined),
      );
      await user.click(await screen.findByRole("button", { name: /Checkout/ }));
      await vi.advanceTimersByTimeAsync(6000);
      expect(router.latestLocation.pathname).toBe("/w/b");
      router.history.back();
      await vi.advanceTimersByTimeAsync(100);
      expect(router.latestLocation.pathname).toBe("/");
      await user.click(await screen.findByRole("button", { name: /Landing/ }));
      await vi.advanceTimersByTimeAsync(6000);
      expect(await screen.findByTestId("editor-route")).toHaveTextContent("c");
    } finally {
      vi.useRealTimers();
      finish();
      Reflect.deleteProperty(document, "startViewTransition");
      Reflect.deleteProperty(navigator, "gpu");
    }
  });

  it("tells the user when the open request is refused (one warning, the app's own sentence, the server's text only in the console)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const user = userEvent.setup();
    mount((url) => {
      if (url.startsWith("/api/workspaces?") || url === "/api/workspaces") return reply({ active: "a", workspaces: [workspace("a", "Demo Paprika"), workspace("b", "Checkout")], folders: [] });
      return reply({ error: 'workspace "b" does not exist. Workspaces: a "Demo Paprika", b "Checkout"' }, 404);
    });
    await user.click(await screen.findByRole("button", { name: /Checkout/ }));
    expect(await screen.findByText("This workspace does not exist or was deleted.")).toBeInTheDocument();
    expect(screen.getAllByText("Could not open the workspace")).toHaveLength(1);
    expect(screen.queryByText(/Workspaces: a/)).not.toBeInTheDocument();
    expect(warn).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('workspace "b" does not exist'));
    warn.mockRestore();
  });

  it("says a workspace that is invalid in the database is damaged, without the validator's JSON (422)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const user = userEvent.setup();
    mount((url) => {
      if (url.startsWith("/api/workspaces?") || url === "/api/workspaces") return reply({ active: "a", workspaces: [workspace("a", "Demo Paprika"), workspace("b", "Checkout")], folders: [] });
      return reply({ error: 'workspace "b" is invalid in the database and cannot be opened: [ { "code": "invalid_union" } ]' }, 422);
    });
    await user.click(await screen.findByRole("button", { name: /Checkout/ }));
    expect(await screen.findByText("This workspace is damaged in the database and cannot be opened.")).toBeInTheDocument();
    expect(screen.queryByText(/invalid_union/)).not.toBeInTheDocument();
    warn.mockRestore();
  });

  it("shows the error state with a retry when the list fails, and loads it on retry", async () => {
    const user = userEvent.setup();
    let failing = true;
    mount((url) => {
      if (!url.startsWith("/api/workspaces?")) return reply({}, 404);
      return failing ? reply({ error: "database is locked" }, 500) : reply({ active: "a", workspaces: [workspace("a", "Back again")], folders: [] });
    });
    expect(await screen.findByText(/database is locked/, {}, { timeout: 4000 })).toBeInTheDocument();
    failing = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Back again")).toBeInTheDocument();
  });

  it("changes the theme for real and persists it like the editor header", async () => {
    const user = userEvent.setup();
    window.localStorage.removeItem(themeStorageKey);
    document.documentElement.removeAttribute("data-theme");
    mount((url) => (url.startsWith("/api/workspaces?") ? reply({ active: "a", workspaces: [workspace("a", "Demo Paprika")], folders: [] }) : reply({}, 404)));
    await screen.findByText("Demo Paprika");
    expect(screen.getByRole("radio", { name: "System" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "Dark" }));
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    expect(window.localStorage.getItem(themeStorageKey)).toBe("dark");
    expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "System" }));
    expect(document.documentElement).not.toHaveAttribute("data-theme");
    expect(window.localStorage.getItem(themeStorageKey)).toBeNull();
  });

  it("changes the app language for real and relabels the screen", async () => {
    const user = userEvent.setup();
    await i18n.changeLanguage("en");
    mount((url) => (url.startsWith("/api/workspaces?") ? reply({ active: "a", workspaces: [workspace("a", "Demo Paprika")], folders: [] }) : reply({}, 404)));
    await screen.findByText("Demo Paprika");
    await user.click(screen.getByRole("button", { name: "Language: EN" }));
    await user.click(screen.getByRole("menuitemradio", { name: "Português (Brasil)" }));
    await waitFor(() => expect(i18n.resolvedLanguage).toBe("pt-BR"));
    expect(await screen.findByRole("button", { name: "Idioma: PT" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Escuro" })).toBeInTheDocument();
    expect(window.localStorage.getItem("i18nextLng")).toBe("pt-BR");
    await i18n.changeLanguage("en");
  });

  it("shows release version, MCP endpoint and team status in the overview header without opening a workspace (PAP-A-076)", async () => {
    const user = userEvent.setup();
    await i18n.changeLanguage("en");
    const { router } = mount((url) => {
      if (url.startsWith("/api/workspaces?")) return reply({ active: "a", workspaces: [workspace("a", "Demo Paprika")], folders: [] });
      if (url === "/api/version") return reply({ version: "2.2.0", install: "source", mcpPath: "/mcp", check: { enabled: false, locked: "" }, updateAvailable: false });
      if (url === "/api/team") {
        return reply({
          team: {
            id: "a3f9b71c44d2",
            name: "North studio",
            members: [
              { key: "k1", name: "Leonardo", fingerprint: "FP1", founder: true, role: "admin", you: true, at: 1700000000 },
              { key: "k2", name: "Ana", fingerprint: "FP2", founder: false, role: "editor", you: false, at: 1700000000 },
            ],
            removed: [],
          },
          peers: [{ id: "k2", state: "direct", rttMs: 12 }],
          shared: [],
        });
      }
      return reply({}, 404);
    });
    await screen.findByText("Demo Paprika");
    const header = within(screen.getByRole("banner", { name: "Overview header" }));
    expect(header.getByRole("img", { name: "Paprika" })).toBeInTheDocument();
    expect(await header.findByRole("button", { name: "About Paprika v2.2.0" })).toHaveTextContent("v2.2.0");
    const mcpButton = header.getByRole("button", { name: "Connect agent over MCP at /mcp" });
    expect(mcpButton).toHaveTextContent("MCP at /mcp");
    const teamButton = await header.findByRole("button", { name: "Team North studio" });
    expect(teamButton).toHaveTextContent("North studio · 2 online");

    await user.click(mcpButton);
    expect(await screen.findByRole("dialog", { name: "Connect your agent" })).toBeInTheDocument();
    await user.keyboard("{Escape}");

    await user.click(teamButton);
    expect(await screen.findByTestId("settings-route")).toBeInTheDocument();
    expect(router.state.location.search).toMatchObject({ section: "team" });
  });

  it("omits the overview header brand mark when custom desktop chrome is active", async () => {
    const prev = (globalThis as { __PAPRIKA_DESKTOP_CHROME__?: unknown }).__PAPRIKA_DESKTOP_CHROME__;
    (globalThis as { __PAPRIKA_DESKTOP_CHROME__?: unknown }).__PAPRIKA_DESKTOP_CHROME__ = {
      platform: "linux",
      customTitlebar: true,
      controls: "custom",
      resizeEdges: true,
    };
    try {
      mount((url) => (url.startsWith("/api/workspaces?") ? reply({ active: "a", workspaces: [workspace("a", "Demo Paprika")], folders: [] }) : reply({}, 404)));
      await screen.findByText("Demo Paprika");
      const header = within(screen.getByRole("banner", { name: "Overview header" }));
      expect(header.queryByRole("img", { name: "Paprika" })).not.toBeInTheDocument();
    } finally {
      (globalThis as { __PAPRIKA_DESKTOP_CHROME__?: unknown }).__PAPRIKA_DESKTOP_CHROME__ = prev;
    }
  });

  it("favorites a library through POST /api/libraries/:id/favorite and updates Favorites count", async () => {
    const user = userEvent.setup();
    await i18n.changeLanguage("en");
    let libFavorited = false;
    const calls: { url: string; method: string; body?: string }[] = [];
    mount((url, init) => {
      if (url.startsWith("/api/workspaces?")) return reply({ active: "a", workspaces: [workspace("a", "Demo Paprika")], folders: [] });
      if (url.startsWith("/api/libraries?includeArchived=1")) {
        return reply({
          libraries: [
            {
              id: "lib1",
              name: "Brand UI",
              description: "Shared components",
              components: 4,
              version: 1,
              publishedAt: 1,
              unpublishedChanges: false,
              loadedBy: 0,
              loaded: false,
              loadedVersion: 0,
              updatedAt: 1,
              active: false,
              archived: false,
              favorited: libFavorited,
              cover: null,
              preview: [],
            },
          ],
        });
      }
      if (url === "/api/libraries/lib1/favorite") {
        const body = typeof init?.body === "string" ? init.body : "";
        calls.push({ url, method: init?.method ?? "GET", body });
        libFavorited = JSON.parse(body).favorited === true;
        return reply({
          library: {
            id: "lib1",
            name: "Brand UI",
            description: "Shared components",
            components: 4,
            version: 1,
            publishedAt: 1,
            unpublishedChanges: false,
            loadedBy: 0,
            loaded: false,
            loadedVersion: 0,
            updatedAt: 1,
            active: false,
            archived: false,
            favorited: libFavorited,
            cover: null,
            preview: [],
          },
        });
      }
      return reply({}, 404);
    });

    await screen.findByText("Demo Paprika");
    await user.click(screen.getByRole("button", { name: /Libraries/ }));
    await screen.findByText("Brand UI");

    const card = document.querySelector(`li[data-library-id="lib1"]`) as HTMLElement;
    await user.click(within(card).getByRole("button", { name: "Favorite" }));

    await waitFor(() => expect(calls).toEqual([{ url: "/api/libraries/lib1/favorite", method: "POST", body: JSON.stringify({ favorited: true }) }]));
    await waitFor(() => expect(screen.getByRole("button", { name: /Favorites/ })).toHaveTextContent("1"));
    expect(within(card).getByRole("button", { name: "Remove favorite" })).toHaveAttribute("aria-pressed", "true");
  });
});
