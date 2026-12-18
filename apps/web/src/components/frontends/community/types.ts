export type CommunityFeature = "explore" | "federation";

/** What the app knows about one opt-in feature (ADR 0020 section 7). */
export type FeatureInfo = {
  on: boolean;
  /** The consent text in force; the consent screen sends it back. */
  version: number;
  /** Who turned it on and when; `current: false` when the text changed since. */
  consent: { by: string; at: number; version: number; current: boolean } | null;
  /** False for a member who is not a team admin (or anything but a signed-in person). */
  canChange: boolean;
};

export type FederationPublished = { libraryId: string; name: string; handle: string; license: string; publishedAt: number; withdrawnAt?: number; followers: number };
export type FederationFollowed = { actor: string; acct: string; state: string; libraryId?: string; lastVersion: number; lastError?: string; polledAt?: number; withdrawnAt?: number };
export type FederationBlock = { kind: "domain" | "actor"; value: string; at: number };
/** A local library that can be published outside. */
export type PublishableLibrary = { id: string; name: string; version: number };

export type FederationInfo = FeatureInfo & {
  listening: string;
  publicUrl: string;
  published: readonly FederationPublished[];
  following: readonly FederationFollowed[];
  blocks: readonly FederationBlock[];
  queued: number;
};

export type ActionResult = void | Promise<unknown>;

export type ConsentDialogProps = {
  feature: CommunityFeature;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  info: FeatureInfo;
  /** Federation only: the listener and the public address of `paprika serve`, shown before turning it on. */
  listening?: string;
  publicUrl?: string;
  onAccept: (version: number) => ActionResult;
};

export type FederationsPageProps = {
  info: FederationInfo;
  libraries: readonly PublishableLibrary[];
  now?: number;
  onFollow: (acct: string) => ActionResult;
  onUnfollow: (actor: string) => ActionResult;
  onPoll: (actor: string) => ActionResult;
  onPublish: (libraryId: string, handle: string, license: string) => ActionResult;
  onWithdraw: (libraryId: string) => ActionResult;
  onBlock: (kind: "domain" | "actor", value: string) => ActionResult;
  onUnblock: (kind: "domain" | "actor", value: string) => ActionResult;
  onTurnOff: () => ActionResult;
  onTurnOn: () => void;
};

/** Explore's switch and how its node runs. */
export type ExploreInfo = FeatureInfo & { running: boolean; neighbors: number; heard: number };

/** One library heard on the Explore topic, as the gallery shows it. Everything here comes from outside: untrusted. */
export type ExploreCard = {
  id: string;
  name: string;
  description: string;
  /** The publisher's key in full (what a block names) and short ("3F9A…7BC2"). */
  publisher: string;
  publisherShort: string;
  license: string;
  version: number;
  components: number;
  /** Package size in bytes, 0 when not said. */
  size: number;
  tags: readonly string[];
  /** When it was announced, in milliseconds. */
  announcedAt: number;
  installed: boolean;
  /** False when the entry only names an actor to follow (no package ticket). */
  installable: boolean;
  actor: string;
};

export type InstallResult = { name: string; version: number };

/** A library this instance announces in Explore. */
export type ExploreAnnounced = { libraryId: string; tags: readonly string[]; license: string; announcedAt?: number };

export type ExplorePageProps = {
  info: ExploreInfo;
  /** The local libraries (not from outside) and what this instance announces, for the "Your libraries" tab. */
  libraries?: readonly PublishableLibrary[];
  announced?: readonly ExploreAnnounced[];
  onAnnounce?: (libraryId: string, tags: string[], license: string) => ActionResult;
  onWithdraw?: (libraryId: string) => ActionResult;
  /** `undefined` while the first search loads. */
  entries: readonly ExploreCard[] | undefined;
  error?: string | null;
  query: string;
  onQueryChange: (query: string) => void;
  now?: number;
  onInstall: (id: string) => Promise<InstallResult>;
  onBlockPublisher: (publisher: string) => ActionResult;
  onTurnOn: () => void;
  onTurnOff: () => ActionResult;
};
