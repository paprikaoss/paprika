import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { ChatDock, type ChatDockProps, type ChatMessageEntry, type ChatRecipientGroup } from "./index";

const recipients: ChatRecipientGroup[] = [
  {
    label: "Agents",
    options: [
      { value: "", label: "Any agent" },
      { value: "agent:claude", label: "claude" },
    ],
  },
  {
    label: "People",
    options: [{ value: "people", label: "People" }],
  },
];

const sampleMessages: ChatMessageEntry[] = [
  {
    id: "m1",
    seq: 1,
    author: "user",
    authorLabel: "You",
    initials: "Y",
    isAgent: false,
    to: "agent:claude",
    toLabel: "claude",
    text: "Check https://local.test/w/ws1?node=hero please",
    nodes: [{ id: "card", name: "Pricing Card" }],
    createdAt: 1_700_000_000_000,
  },
  {
    id: "m2",
    seq: 2,
    author: "agent:claude",
    authorLabel: "claude",
    initials: "C",
    isAgent: true,
    tone: 1,
    to: "people",
    toLabel: "People",
    text: "Done! Updated contrast to AAA.",
    nodes: [{ id: "deleted", name: "Old badge", missing: true }],
    createdAt: 1_700_000_060_000,
  },
];

function setup(props: Partial<ChatDockProps> = {}) {
  const onOpenChange = vi.fn();
  const onSend = vi.fn();
  const onSelectNode = vi.fn();
  const onConnectAgent = vi.fn();
  const onLoadMore = vi.fn();
  const onTypingChange = vi.fn();
  const view = render(
    <ChatDock
      open
      onOpenChange={onOpenChange}
      messages={sampleMessages}
      connectedAgents={1}
      recipients={recipients}
      now={1_700_000_120_000}
      onSend={onSend}
      onSelectNode={onSelectNode}
      onConnectAgent={onConnectAgent}
      onLoadMore={onLoadMore}
      onTypingChange={onTypingChange}
      {...props}
    />,
  );
  return { onOpenChange, onSend, onSelectNode, onConnectAgent, onLoadMore, onTypingChange, ...view };
}

afterEach(async () => {
  await i18n.changeLanguage("en");
});

describe("ChatDock", () => {
  it("renders collapsed pill with unread badge, live answering indicator, and opens on click", async () => {
    const user = userEvent.setup();
    const { onOpenChange } = setup({
      open: false,
      unreadCount: 3,
      shortcut: ["Shift", "C"],
      activity: [{ kind: "answering", name: "claude", tool: "create_nodes" }],
    });
    const trigger = screen.getByRole("button", { name: "Open workspace chat" });
    expect(trigger).toHaveTextContent("Chat");
    expect(trigger).toHaveTextContent("3");
    expect(trigger).toHaveTextContent("claude answering…");
    await user.click(trigger);
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });

  it("shows empty state with Connect agent CTA when no agents are connected", async () => {
    const user = userEvent.setup();
    const { onConnectAgent } = setup({ messages: [], connectedAgents: 0 });
    expect(screen.getByText("Chat with your MCP agents on the canvas")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Connect agent" }));
    expect(onConnectAgent).toHaveBeenCalledOnce();
  });

  it("sends a message on Enter, supports Shift+Enter newline, and attaches cited selection", async () => {
    const user = userEvent.setup();
    const { onSend, onTypingChange } = setup({
      selectedNodes: [{ id: "hero", name: "Hero Banner" }],
    });
    await user.click(screen.getByRole("button", { name: "Cite selection" }));
    expect(screen.getByText("Hero Banner")).toBeInTheDocument();

    const input = screen.getByRole("textbox", { name: "Chat message" });
    await user.type(input, "Line 1{Shift>}{Enter}{/Shift}Line 2");
    expect(onTypingChange).toHaveBeenCalledWith(true);
    expect(screen.getByText("13/4000")).toBeInTheDocument();

    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledWith({
      text: "Line 1\nLine 2",
      to: "",
      nodeIds: ["hero"],
    });
  });

  it("clicks node citation chips and inline links, and loads earlier messages", async () => {
    const user = userEvent.setup();
    const openLink = vi.fn();
    const { onSelectNode, onLoadMore } = setup({
      hasMore: true,
      links: {
        describe: (href) => (href.includes("node=hero") ? "Hero" : null),
        open: openLink,
      },
    });
    await user.click(screen.getByRole("button", { name: "Load earlier messages" }));
    expect(onLoadMore).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "Select Pricing Card on canvas" }));
    expect(onSelectNode).toHaveBeenCalledWith({ id: "card", name: "Pricing Card" });

    await user.click(screen.getByRole("button", { name: "Open Hero" }));
    expect(openLink).toHaveBeenCalledWith("https://local.test/w/ws1?node=hero");
  });

  it("hides composer and shows viewer notice when readOnly", () => {
    setup({ readOnly: true });
    expect(screen.queryByRole("textbox", { name: "Chat message" })).not.toBeInTheDocument();
    expect(screen.getByText(/Your role is viewer/)).toBeInTheDocument();
  });

  it("offsets above a bottom-docked toolbar", () => {
    const { container } = setup({ open: false, toolbarAtBottom: true });
    expect(container.firstElementChild?.className).toContain("bottom-16");
  });
});
