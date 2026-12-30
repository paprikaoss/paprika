import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { makeDocument, renderEditorRig, serveDocument } from "@/test/live-harness";

beforeAll(() => {
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => null });
  for (const key of ["clientHeight", "offsetHeight"]) Object.defineProperty(HTMLElement.prototype, key, { configurable: true, get: () => 600 });
  for (const key of ["clientWidth", "offsetWidth"]) Object.defineProperty(HTMLElement.prototype, key, { configurable: true, get: () => 400 });
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.removeItem("paprika.openTabs");
});

function stubWorkspaceLists() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/workspaces")) {
        return new Response(
          JSON.stringify({
            active: "ws-1",
            workspaces: [
              { id: "ws-1", name: "Landing Page", nodes: 10, updatedAt: 1, active: true, cover: null, archived: false, folderId: "", preview: [] },
              { id: "ws-2", name: "Mobile App", nodes: 10, updatedAt: 1, active: false, cover: null, archived: false, folderId: "", preview: [] },
            ],
            folders: [],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("/api/libraries")) {
        return new Response(
          JSON.stringify({
            libraries: [
              { id: "lib-1", name: "UI Kit", description: "", components: 2, version: 1, publishedAt: 1, unpublishedChanges: false, loadedBy: 0, loaded: false, loadedVersion: 0, updatedAt: 1, active: false, archived: false, cover: null, preview: [] },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
}

describe("FileTabsRegion integration", () => {
  it("opens another workspace from the quick switcher, switches tabs with keyboard shortcuts, preserves page per tab, and closes tabs with Alt+W", async () => {
    stubWorkspaceLists();
    const user = userEvent.setup();
    const doc1 = makeDocument(20, { id: "ws-1", name: "Landing Page", pageCount: 2, perFrame: 4 });
    const doc2 = makeDocument(10, { id: "ws-2", name: "Mobile App", pageCount: 1, perFrame: 4 });

    const view = await renderEditorRig({ workspaceId: "ws-1" });
    serveDocument(view.rig, doc1);
    await screen.findByRole("banner");
    const tabList = () => within(screen.getByTestId("file-tabs-strip"));
    expect(tabList().getByRole("button", { name: "Landing Page" })).toHaveAttribute("aria-current", "page");

    // Switch Landing Page to Page 2 so we can verify per-tab page preservation.
    const page2Button = await screen.findByRole("button", { name: "Page 2" });
    await user.click(page2Button);
    await waitFor(() => expect(page2Button).toHaveAttribute("aria-current", "page"));

    // Open Mobile App via the + quick switcher.
    await user.click(screen.getByTestId("file-tabs-add"));
    const mobileItem = await screen.findByRole("button", { name: "Mobile App" });
    await user.click(mobileItem);
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/w/ws-2"));
    serveDocument(view.rig, doc2);
    await screen.findByRole("banner");
    expect(tabList().getByRole("button", { name: "Mobile App" })).toHaveAttribute("aria-current", "page");
    expect(tabList().getByRole("button", { name: "Landing Page" })).not.toHaveAttribute("aria-current");

    // Switch back to Landing Page via Ctrl+Shift+[ and confirm Page 2 is restored.
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "{", code: "BracketLeft", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    });
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/w/ws-1"));
    serveDocument(view.rig, doc1);
    await screen.findByRole("banner");
    const restoredPage2 = await screen.findByRole("button", { name: "Page 2" });
    expect(restoredPage2).toHaveAttribute("aria-current", "page");

    // Close Landing Page via Alt+W -> moves to Mobile App.
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "w", code: "KeyW", altKey: true, bubbles: true, cancelable: true }));
    });
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/w/ws-2"));
    serveDocument(view.rig, doc2);
    await screen.findByRole("banner");
    expect(tabList().queryByRole("button", { name: "Landing Page" })).not.toBeInTheDocument();

    // Close the last remaining tab via Alt+W -> returns to Overview.
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "w", code: "KeyW", altKey: true, bubbles: true, cancelable: true }));
    });
    expect(await screen.findByTestId("overview-route")).toBeInTheDocument();
    expect(view.router.state.location.pathname).toBe("/");

    view.unmount();
  }, 30_000);
});
