import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { ConsentDialog } from "./consent-dialog";
import { ExplorePage, toTag, topTags } from "./explore";
import { FederationsPage, handleFor } from "./federations";
import type { ExploreCard, ExplorePageProps, FeatureInfo, FederationInfo, FederationsPageProps } from "./types";

const off: FeatureInfo = { on: false, locked: false, version: 2, consent: null, canChange: true };

const on: FederationInfo = {
  ...off,
  on: true,
  consent: { by: "app", at: 1, version: 2, current: true },
  listening: "127.0.0.1:4778",
  publicUrl: "https://paprika.example.org",
  published: [{ libraryId: "lib1", name: "Marca", handle: "marca", license: "MIT", publishedAt: 1, followers: 7 }],
  following: [
    { actor: "https://design.coop/fed/libraries/icones", acct: "icones@design.coop", state: "accepted", lastVersion: 4, polledAt: Date.UTC(2026, 11, 8) },
    { actor: "https://geo.social/fed/libraries/mapas", acct: "mapas@geo.social", state: "pending", lastVersion: 0 },
  ],
  blocks: [{ kind: "domain", value: "spam.example", at: Date.UTC(2026, 11, 8) }],
  queued: 0,
};

function page(overrides: Partial<FederationsPageProps> = {}) {
  const props: FederationsPageProps = {
    info: on,
    libraries: [
      { id: "lib1", name: "Marca", version: 3 },
      { id: "lib2", name: "Ícones Paprika", version: 1 },
      { id: "lib3", name: "Rascunho", version: 0 },
    ],
    onFollow: vi.fn(() => Promise.resolve()),
    onUnfollow: vi.fn(() => Promise.resolve()),
    onPoll: vi.fn(() => Promise.resolve()),
    onPublish: vi.fn(() => Promise.resolve()),
    onWithdraw: vi.fn(() => Promise.resolve()),
    onBlock: vi.fn(() => Promise.resolve()),
    onUnblock: vi.fn(() => Promise.resolve()),
    onTurnOff: vi.fn(() => Promise.resolve()),
    onTurnOn: vi.fn(),
    ...overrides,
  };
  render(<FederationsPage {...props} />);
  return props;
}

describe("ConsentDialog", () => {
  it("turns on only after I understand the risks, sending the text version", async () => {
    const user = userEvent.setup();
    const onAccept = vi.fn(() => Promise.resolve());
    const onOpenChange = vi.fn();
    render(<ConsentDialog feature="federation" open onOpenChange={onOpenChange} info={off} listening="127.0.0.1:4778" publicUrl="https://p.example" onAccept={onAccept} />);
    const dialog = screen.getByRole("dialog", { name: "Turn on Federations (F2P)" });
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(5);
    expect(within(dialog).getByText("https://p.example")).toBeInTheDocument();
    const turnOn = within(dialog).getByRole("button", { name: "Turn on Federations" });
    expect(turnOn).toBeDisabled();
    await user.click(within(dialog).getByRole("checkbox", { name: "I understand the risks" }));
    expect(turnOn).toBeEnabled();
    await user.click(turnOn);
    await waitFor(() => expect(onAccept).toHaveBeenCalledWith(2));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("says what is missing without a public address", () => {
    render(<ConsentDialog feature="federation" open onOpenChange={vi.fn()} info={off} listening="" publicUrl="" onAccept={vi.fn()} />);
    expect(screen.getByText(/has no public address/)).toBeInTheDocument();
  });

  it("only shows the state to a member who is not an admin, and when locked by the environment", () => {
    render(<ConsentDialog feature="explore" open onOpenChange={vi.fn()} info={{ ...off, canChange: false }} onAccept={vi.fn()} />);
    expect(screen.getByText("Only a team admin turns this on.")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    cleanup();
    render(<ConsentDialog feature="explore" open onOpenChange={vi.fn()} info={{ ...off, locked: true }} onAccept={vi.fn()} />);
    expect(screen.getByText(/PAPRIKA_EXPLORE=off locks Explore off/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Turn on Explore" })).not.toBeInTheDocument();
  });

  it("asks again when the terms changed", () => {
    render(<ConsentDialog feature="federation" open onOpenChange={vi.fn()} info={{ ...off, consent: { by: "app", at: 1, version: 1, current: false } }} onAccept={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "Federations: the terms changed" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "I understand the risks" })).not.toBeChecked();
  });
});

describe("FederationsPage", () => {
  it("shows the listener, follows by handle and acts on each followed library", async () => {
    const user = userEvent.setup();
    const props = page();
    expect(screen.getByText("Listener on 127.0.0.1:4778 · https://paprika.example.org")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Libraries followed" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getByText("Waiting for acceptance")).toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name: "Follow a library" }), " @forms@paprika.estudio.dev ");
    await user.click(screen.getByRole("button", { name: "Follow" }));
    await waitFor(() => expect(props.onFollow).toHaveBeenCalledWith("@forms@paprika.estudio.dev"));
    await user.click(within(list).getAllByRole("button", { name: "Check now" })[0]!);
    await waitFor(() => expect(props.onPoll).toHaveBeenCalledWith("https://design.coop/fed/libraries/icones"));
    await user.click(within(list).getAllByRole("button", { name: "Unfollow" })[1]!);
    await waitFor(() => expect(props.onUnfollow).toHaveBeenCalledWith("https://geo.social/fed/libraries/mapas"));
  });

  it("publishes a library outside with a handle and license, and withdraws one", async () => {
    const user = userEvent.setup();
    const props = page();
    await user.click(screen.getByRole("radio", { name: "Published (1)" }));
    const list = screen.getByRole("list", { name: "Your libraries" });
    expect(within(list).getByText("Published outside as @marca · 7 followers")).toBeInTheDocument();
    const publish = within(list).getAllByRole("button", { name: "Publish outside" });
    expect(publish[1]).toBeDisabled();
    await user.click(publish[0]!);
    const dialog = screen.getByRole("dialog", { name: "Publish Ícones Paprika outside" });
    expect(within(dialog).getByRole("textbox", { name: "Handle" })).toHaveValue("icones_paprika");
    await user.click(within(dialog).getByRole("button", { name: "Publish outside" }));
    await waitFor(() => expect(props.onPublish).toHaveBeenCalledWith("lib2", "icones_paprika", "CC-BY-4.0"));
    await user.click(within(list).getByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(props.onWithdraw).toHaveBeenCalledWith("lib1"));
  });

  it("blocks and unblocks domains", async () => {
    const user = userEvent.setup();
    const props = page();
    await user.click(screen.getByRole("radio", { name: "Blocks (1)" }));
    await user.type(screen.getByRole("textbox", { name: "Domain or actor to block" }), "bad.example");
    await user.click(screen.getByRole("button", { name: "Block" }));
    await waitFor(() => expect(props.onBlock).toHaveBeenCalledWith("domain", "bad.example"));
    await user.click(screen.getByRole("button", { name: "Unblock" }));
    await waitFor(() => expect(props.onUnblock).toHaveBeenCalledWith("domain", "spam.example"));
  });

  it("turns off after a confirmation, and offers the risks while off", async () => {
    const user = userEvent.setup();
    const props = page();
    await user.click(screen.getByRole("button", { name: "Turn off" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Turn off" }));
    await waitFor(() => expect(props.onTurnOff).toHaveBeenCalledTimes(1));
    cleanup();
    const offProps = page({ info: { ...on, on: false } });
    expect(screen.queryByRole("list", { name: "Libraries followed" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "See the risks and turn on…" }));
    expect(offProps.onTurnOn).toHaveBeenCalledTimes(1);
  });

  it("keeps everything read only for a member who is not an admin", () => {
    page({ info: { ...on, canChange: false } });
    expect(screen.queryByRole("button", { name: "Turn off" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Follow a library" })).toBeDisabled();
  });

  it("suggests a handle from the library name", () => {
    expect(handleFor("Ícones Paprika v2!")).toBe("icones_paprika_v2");
    expect(handleFor("  ")).toBe("");
  });

  it("shows empty states for following and blocks and locked warning when locked by environment", async () => {
    const user = userEvent.setup();
    page({ info: { ...on, listening: "", following: [], blocks: [], queued: 0 }, libraries: [] });
    const followingEmpty = document.querySelector<HTMLElement>("[data-empty-state]")!;
    expect(followingEmpty).toHaveAttribute("role", "status");
    expect(followingEmpty).toHaveTextContent("You do not follow any library from outside yet.");
    expect(followingEmpty.querySelector("svg[data-kind=empty]")).toBeInTheDocument();
    expect(screen.getByText("0 in the queue")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Blocks (0)" }));
    const blocksEmpty = document.querySelector<HTMLElement>("[data-empty-state]")!;
    expect(blocksEmpty).toHaveAttribute("role", "status");
    expect(blocksEmpty).toHaveTextContent("Nothing blocked.");
    expect(blocksEmpty.querySelector("svg[data-kind=empty]")).toBeInTheDocument();
    cleanup();
    page({ info: { ...on, on: false, locked: true } });
    expect(screen.getByText("Off by the environment")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "See the risks and turn on…" })).not.toBeInTheDocument();
  });
});

const card = (id: string, name: string, tags: string[], extra: Partial<ExploreCard> = {}): ExploreCard => ({
  id,
  name,
  description: `${name} description`,
  publisher: `ed25519:${id}`,
  publisherShort: id.toUpperCase(),
  license: "MIT",
  version: 4,
  components: 312,
  size: 1.8 * 1024 * 1024,
  tags,
  announcedAt: Date.UTC(2026, 11, 5),
  installed: false,
  installable: true,
  actor: "",
  ...extra,
});

function explore(overrides: Partial<ExplorePageProps> = {}) {
  const props: ExplorePageProps = {
    info: { ...off, version: 1, on: true, consent: { by: "app", at: 1, version: 1, current: true }, running: true, neighbors: 14, heard: 3 },
    entries: [card("p1/a", "Ícones Lúcidos", ["icones"]), card("p2/b", "Ícones Traço Fino", ["icones", "marca"], { installed: true }), card("p3/c", "Bandeiras", ["mapas"])],
    query: "",
    onQueryChange: vi.fn(),
    now: Date.UTC(2026, 11, 8),
    onInstall: vi.fn(() => Promise.resolve({ name: "Ícones Lúcidos", version: 4 })),
    onBlockPublisher: vi.fn(() => Promise.resolve()),
    onTurnOn: vi.fn(),
    onTurnOff: vi.fn(() => Promise.resolve()),
    ...overrides,
  };
  render(<ExplorePage {...props} />);
  return props;
}

describe("ExplorePage", () => {
  it("lists the entries with their state, filters by tag and searches", async () => {
    const user = userEvent.setup();
    const props = explore();
    expect(screen.getByText("14 peers")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Libraries in Explore" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(within(list).getByText("Installed")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "mapas" }));
    expect(screen.getByRole("button", { name: "mapas" })).toHaveAttribute("aria-pressed", "true");
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    await user.type(screen.getByRole("searchbox", { name: "Search Explore" }), "i");
    expect(vi.mocked(props.onQueryChange).mock.calls[0]?.[0]).toBe("i");
  });

  it("opens an entry, installs it and says it is read only", async () => {
    const user = userEvent.setup();
    const props = explore();
    await user.click(screen.getByRole("button", { name: /Ícones Lúcidos/ }));
    const dialog = screen.getByRole("dialog", { name: "Ícones Lúcidos" });
    expect(within(dialog).getByText("From outside · untrusted")).toBeInTheDocument();
    expect(within(dialog).getByText("key P1/A")).toBeInTheDocument();
    expect(within(dialog).getByText("1.8 MB · 312 components")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Install" }));
    await waitFor(() => expect(props.onInstall).toHaveBeenCalledWith("p1/a"));
    expect(await screen.findByText("Ícones Lúcidos v4 installed. Read only: load it in a workspace.")).toBeInTheDocument();
  });

  it("blocks the publisher, and only an admin sees the block", async () => {
    const user = userEvent.setup();
    const props = explore();
    await user.click(screen.getByRole("button", { name: /Bandeiras/ }));
    await user.click(screen.getByRole("button", { name: "Block this publisher" }));
    await waitFor(() => expect(props.onBlockPublisher).toHaveBeenCalledWith("ed25519:p3/c"));
    cleanup();
    explore({ info: { ...off, version: 1, on: true, canChange: false, consent: null, running: true, neighbors: 1, heard: 1 } });
    await user.click(screen.getByRole("button", { name: /Bandeiras/ }));
    expect(screen.queryByRole("button", { name: "Block this publisher" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Turn off" })).not.toBeInTheDocument();
  });

  it("cannot install an entry that only names an actor, and says to follow it", async () => {
    const user = userEvent.setup();
    explore({ entries: [card("p/m", "Mapas", [], { installable: false, actor: "https://geo.social/a" })] });
    await user.click(screen.getByRole("button", { name: /Mapas/ }));
    expect(screen.getByRole("button", { name: "Install" })).toBeDisabled();
    expect(screen.getByText(/Follow it in Federations: https:\/\/geo.social\/a/)).toBeInTheDocument();
  });

  it("shows how to turn it on while off, and empty and loading states", async () => {
    const user = userEvent.setup();
    const props = explore({ info: { ...off, version: 1, running: false, neighbors: 0, heard: 0 } });
    await user.click(screen.getByRole("button", { name: "See the risks and turn on…" }));
    expect(props.onTurnOn).toHaveBeenCalledOnce();
    cleanup();
    explore({ entries: [] });
    const exploreEmpty = document.querySelector<HTMLElement>("[data-empty-state]")!;
    expect(exploreEmpty).toHaveAttribute("role", "status");
    expect(exploreEmpty).toHaveTextContent(/Nothing heard yet/);
    expect(exploreEmpty.querySelector("svg[data-kind=empty]")).toBeInTheDocument();
    cleanup();
    explore({ entries: [], query: "missing" });
    const noMatch = document.querySelector<HTMLElement>("[data-empty-state]")!;
    expect(noMatch).toHaveAttribute("role", "status");
    expect(noMatch.querySelector("svg[data-kind=no-results]")).toBeInTheDocument();
    cleanup();
    explore({ entries: undefined });
    expect(screen.queryByRole("list", { name: "Libraries in Explore" })).not.toBeInTheDocument();
  });

  it("turns off after confirming", async () => {
    const user = userEvent.setup();
    const props = explore();
    await user.click(screen.getByRole("button", { name: "Turn off" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Turn off" }));
    await waitFor(() => expect(props.onTurnOff).toHaveBeenCalledOnce());
  });

  it("orders tags by how often they appear", () => {
    expect(topTags([card("a", "A", ["x", "y"]), card("b", "B", ["y"])])).toEqual(["y", "x"]);
  });

  it("uses plural '0 pares' in pt-BR and shows locked warning when locked by environment", async () => {
    await i18n.changeLanguage("pt-BR");
    try {
      explore({ info: { ...off, version: 1, on: true, running: true, neighbors: 0, heard: 0 }, entries: [] });
      expect(screen.getByText("0 pares")).toBeInTheDocument();
      cleanup();
      explore({ info: { ...off, version: 1, on: false, locked: true, running: false, neighbors: 0, heard: 0 } });
      expect(screen.getByText("Desligado pelo ambiente")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Ver os riscos e ligar…" })).not.toBeInTheDocument();
    } finally {
      await i18n.changeLanguage("en");
    }
  });
});

describe("ExplorePage · your libraries", () => {
  const libraries = [
    { id: "lib1", name: "Marca Paprika", version: 3 },
    { id: "lib2", name: "Ícones Paprika", version: 1 },
    { id: "lib3", name: "Rascunho", version: 0 },
  ];
  const yours = (overrides: Partial<ExplorePageProps> = {}) =>
    explore({ libraries, announced: [{ libraryId: "lib1", tags: ["ui", "marca"], license: "CC-BY-4.0", announcedAt: Date.UTC(2026, 11, 8) }], onAnnounce: vi.fn(() => Promise.resolve()), onWithdraw: vi.fn(() => Promise.resolve()), ...overrides });

  it("lists the local libraries with what is announced, and announces with tags and a license", async () => {
    const user = userEvent.setup();
    const props = yours();
    await user.click(screen.getByRole("radio", { name: "Your libraries (1)" }));
    const list = screen.getByRole("list", { name: "Your libraries" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(within(list).getByText(/Announced · ui, marca · CC-BY-4.0/)).toBeInTheDocument();
    const buttons = within(list).getAllByRole("button", { name: "Announce…" });
    expect(buttons[1]).toBeDisabled();
    await user.click(buttons[0]!);
    const dialog = screen.getByRole("dialog", { name: "Announce Ícones Paprika in Explore" });
    const field = within(dialog).getByRole("textbox", { name: "Tags (up to 8)" });
    await user.type(field, "Ícones{Enter}Design System,");
    expect(within(within(dialog).getByRole("list", { name: "Tags" })).getAllByRole("listitem")).toHaveLength(2);
    await user.click(within(dialog).getByRole("button", { name: "Remove icones" }));
    await user.type(field, "traço");
    await user.click(within(dialog).getByRole("button", { name: "Announce" }));
    await waitFor(() => expect(props.onAnnounce).toHaveBeenCalledWith("lib2", ["design-system", "traco"], "CC-BY-4.0"));
  });

  it("withdraws after confirming, and only an admin can", async () => {
    const user = userEvent.setup();
    const props = yours();
    await user.click(screen.getByRole("radio", { name: "Your libraries (1)" }));
    await user.click(screen.getByRole("button", { name: "Withdraw" }));
    const confirm = screen.getByRole("alertdialog", { name: "Withdraw Marca Paprika from Explore?" });
    await user.click(within(confirm).getByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(props.onWithdraw).toHaveBeenCalledWith("lib1"));
    cleanup();
    yours({ info: { ...off, version: 1, on: true, canChange: false, consent: null, running: true, neighbors: 1, heard: 1 } });
    await user.click(screen.getByRole("radio", { name: "Your libraries (1)" }));
    expect(screen.getByText("Only a team admin announces or withdraws.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeDisabled();
    for (const button of screen.getAllByRole("button", { name: "Announce…" })) expect(button).toBeDisabled();
  });

  it("makes tags the server accepts", () => {
    expect(toTag(" Design System ")).toBe("design-system");
    expect(toTag("Ícones")).toBe("icones");
    expect(toTag("--")).toBe("");
  });
});

