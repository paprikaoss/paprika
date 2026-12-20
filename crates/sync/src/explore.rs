//! Explore (PAP-A-171, ADR 0020 section 4): a gossip topic where publishers announce their libraries in small signed
//! entries, and a blob store that serves a package to whoever holds its Iroh ticket. This mode runs without team mode
//! and with an identity of its own, so peers on the topic never learn the team node id.
//!
//! The sidecar only carries and checks entries; the Paprika server signs them with the publisher key (the same key
//! that signs `.paprika-lib` packages, under its own domain string) and keeps the searchable index.

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use anyhow::{Context, Result, anyhow, bail};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use iroh::address_lookup::memory::MemoryLookup;
use iroh::endpoint::presets;
use iroh::protocol::Router;
use iroh::{Endpoint, EndpointAddr, EndpointId, PublicKey, Signature};
use iroh_blobs::{BlobsProtocol, store::mem::MemStore, ticket::BlobTicket};
use iroh_gossip::{Event, Gossip, GossipSender, TopicId};
use n0_future::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::sync::mpsc::UnboundedSender;

/// Signed entries are bound to this string, so a signature over an entry can never pass for one over a package
/// manifest made with the same key.
pub const DOMAIN: &str = "paprika-explore/1\n";
/// An entry on the wire: Iroh's gossip carries at most 4055 bytes with its default settings (PAP-A-166).
pub const MAX_ENTRY: usize = 4000;
/// An entry lives at most this long; its author announces it again before it expires.
pub const MAX_TTL: u64 = 30 * 86400;
/// New entries (a new library, or a new version) accepted from one publisher key in 24 hours.
pub const CAP_PER_DAY: usize = 10;
/// Same-version refreshes accepted for one (publisher, library) in 24 hours.
pub const CAP_REFRESH_PER_DAY: usize = 20;
/// Maximum tracked publishers/libraries in rate-limit tables before oldest entries are pruned.
pub const MAX_RECENT_TRACKED: usize = 20_000;
/// Entries kept to announce again on behalf of others.
pub const MAX_HELD: usize = 10_000;
/// The largest package served or fetched (libpkg.MaxPackage).
pub const MAX_PACKAGE: u64 = 64 << 20;
const CLOCK_SKEW: u64 = 600;
const SAMPLE_EVERY: Duration = Duration::from_secs(3600);
const SAVE_DEBOUNCE: Duration = Duration::from_millis(500);
const SAMPLE_SIZE: usize = 5;
const SHUTDOWN_TIMEOUT: Duration = Duration::from_millis(250);

pub fn topic() -> TopicId {
    TopicId::from_bytes(Sha256::digest(b"paprika/explore/1").into())
}

/// The wire form: the entry as a JSON string, exactly as signed, and its signature.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Signed {
    pub entry: String,
    pub sig: String,
}

/// What the sidecar reads of an entry; the server checks the rest.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Core {
    pub v: u8,
    pub publisher: String,
    pub library: String,
    pub version: u64,
    pub time: u64,
    pub expires: u64,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// The publisher's key, written as in a package manifest: `ed25519:` and the key in unpadded base64url.
pub fn parse_publisher(s: &str) -> Result<PublicKey> {
    let raw = s
        .strip_prefix("ed25519:")
        .ok_or_else(|| anyhow!("publisher is not an ed25519 key"))?;
    let bytes: [u8; 32] = URL_SAFE_NO_PAD
        .decode(raw)?
        .try_into()
        .map_err(|_| anyhow!("publisher key length"))?;
    PublicKey::from_bytes(&bytes).map_err(|e| anyhow!("publisher key: {e}"))
}

/// Signs entry (its JSON text) with key, in the wire form. The server signs with its own code; this one serves tests
/// and tools.
pub fn sign(key: &iroh::SecretKey, entry: &str) -> String {
    let mut msg = DOMAIN.as_bytes().to_vec();
    msg.extend_from_slice(entry.as_bytes());
    let sig = key.sign(&msg);
    serde_json::to_string(&Signed {
        entry: entry.to_string(),
        sig: URL_SAFE_NO_PAD.encode(sig.to_bytes()),
    })
    .unwrap_or_default()
}

/// The publisher id of key, as in a package manifest.
pub fn publisher_id(key: &PublicKey) -> String {
    format!("ed25519:{}", URL_SAFE_NO_PAD.encode(key.as_bytes()))
}

/// Checks an entry as it came from the topic: size, shape, signature and time window.
pub fn verify(raw: &[u8], at: u64) -> Result<(Core, Signed)> {
    if raw.len() > MAX_ENTRY {
        bail!("entry of {} bytes (at most {MAX_ENTRY})", raw.len());
    }
    let s: Signed = serde_json::from_slice(raw)?;
    let core: Core = serde_json::from_str(&s.entry)?;
    if core.v != 1 {
        bail!("entry version {}", core.v);
    }
    if core.library.is_empty() || core.library.len() > 64 || core.version == 0 {
        bail!("entry without a library or a version");
    }
    let key = parse_publisher(&core.publisher)?;
    let sig: [u8; 64] = URL_SAFE_NO_PAD
        .decode(&s.sig)?
        .try_into()
        .map_err(|_| anyhow!("signature length"))?;
    let mut msg = DOMAIN.as_bytes().to_vec();
    msg.extend_from_slice(s.entry.as_bytes());
    key.verify(&msg, &Signature::from_bytes(&sig))
        .map_err(|_| anyhow!("bad signature"))?;
    if core.time > at + CLOCK_SKEW {
        bail!("entry from the future");
    }
    if core.expires <= at || core.expires > core.time + MAX_TTL + CLOCK_SKEW {
        bail!("entry expired or lives too long");
    }
    Ok((core, s))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Held {
    raw: String,
    version: u64,
    time: u64,
    expires: u64,
    own: bool,
}

/// What a node knows: the latest entry per (publisher, library), and when each publisher's recent new entries came.
#[derive(Default)]
pub struct Index {
    held: HashMap<(String, String), Held>,
    recent: HashMap<String, VecDeque<u64>>,
    refreshes: HashMap<(String, String), VecDeque<u64>>,
    /// Publisher keys, and "publisher/library" pairs, the person blocked (their own or from a list they follow): never
    /// held, so never relayed.
    blocked_publishers: HashSet<String>,
    blocked_libraries: HashSet<String>,
}

/// What became of an entry offered to the index.
#[derive(Debug, PartialEq, Eq)]
pub enum Offer {
    /// New, or a newer copy: keep it and tell the server.
    Fresh,
    /// The same entry again, or an older one.
    Known,
    /// Over the publisher's cap for new entries.
    Capped,
    /// From a blocked publisher or library.
    Blocked,
}

impl Index {
    pub fn offer(&mut self, core: &Core, raw: &str, own: bool, at: u64) -> Offer {
        if self.is_blocked(&core.publisher, &core.library) {
            return Offer::Blocked;
        }
        let key = (core.publisher.clone(), core.library.clone());
        let new_version = match self.held.get(&key) {
            Some(h) if (h.version, h.time) >= (core.version, core.time) => return Offer::Known,
            Some(h) => core.version > h.version,
            None => true,
        };
        if !own {
            if new_version {
                let q = self.recent.entry(core.publisher.clone()).or_default();
                while q.front().is_some_and(|t| *t + 86400 <= at) {
                    q.pop_front();
                }
                if q.len() >= CAP_PER_DAY {
                    return Offer::Capped;
                }
                q.push_back(at);
            } else {
                let q = self.refreshes.entry(key.clone()).or_default();
                while q.front().is_some_and(|t| *t + 86400 <= at) {
                    q.pop_front();
                }
                if q.len() >= CAP_REFRESH_PER_DAY {
                    return Offer::Capped;
                }
                q.push_back(at);
            }
        }
        let was_own = self.held.get(&key).is_some_and(|h| h.own);
        self.held.insert(
            key,
            Held {
                raw: raw.to_string(),
                version: core.version,
                time: core.time,
                expires: core.expires,
                own: own || was_own,
            },
        );
        self.trim(at);
        Offer::Fresh
    }

    /// Drops expired entries and, past MAX_HELD, the ones that expire first (never the node's own).
    fn trim(&mut self, at: u64) {
        self.held.retain(|_, h| h.expires > at);
        Self::prune_rate_map(&mut self.recent, at);
        Self::prune_rate_map(&mut self.refreshes, at);
        if self.held.len() <= MAX_HELD {
            return;
        }
        let mut others: Vec<_> = self
            .held
            .iter()
            .filter(|(_, h)| !h.own)
            .map(|(k, h)| (h.expires, k.clone()))
            .collect();
        others.sort();
        for (_, k) in others.into_iter().take(self.held.len() - MAX_HELD) {
            self.held.remove(&k);
        }
    }

    fn prune_rate_map<K: Eq + std::hash::Hash + Clone>(
        map: &mut HashMap<K, VecDeque<u64>>,
        at: u64,
    ) {
        map.retain(|_, q| {
            while q.front().is_some_and(|t| *t + 86400 <= at) {
                q.pop_front();
            }
            !q.is_empty()
        });
        if map.len() > MAX_RECENT_TRACKED {
            let mut oldest: Vec<(u64, K)> = map
                .iter()
                .map(|(k, q)| (q.back().copied().unwrap_or(0), k.clone()))
                .collect();
            oldest.sort_by_key(|(t, _)| *t);
            let drop_count = map.len() - MAX_RECENT_TRACKED;
            for (_, k) in oldest.into_iter().take(drop_count) {
                map.remove(&k);
            }
        }
    }

    fn is_blocked(&self, publisher: &str, library: &str) -> bool {
        self.blocked_publishers.contains(publisher)
            || self
                .blocked_libraries
                .contains(&format!("{publisher}/{library}"))
    }

    /// Replaces the blocks and drops what they hide; returns how many entries went.
    pub fn set_blocks(&mut self, publishers: Vec<String>, libraries: Vec<String>) -> usize {
        self.blocked_publishers = publishers.into_iter().collect();
        self.blocked_libraries = libraries.into_iter().collect();
        let before = self.held.len();
        let (p, l) = (&self.blocked_publishers, &self.blocked_libraries);
        self.held
            .retain(|(publ, lib), _| !p.contains(publ) && !l.contains(&format!("{publ}/{lib}")));
        before - self.held.len()
    }

    pub fn entries(&self) -> Vec<String> {
        self.held.values().map(|h| h.raw.clone()).collect()
    }

    pub fn own(&self) -> Vec<String> {
        self.held
            .values()
            .filter(|h| h.own)
            .map(|h| h.raw.clone())
            .collect()
    }

    /// Up to n held entries, picked at random, to announce again for others.
    pub fn sample(&self, n: usize) -> Vec<String> {
        let mut all = self.entries();
        let len = all.len();
        for i in 0..len.min(n) {
            let mut b = [0u8; 8];
            let _ = getrandom::fill(&mut b);
            let j = i + (u64::from_le_bytes(b) as usize) % (len - i);
            all.swap(i, j);
        }
        all.truncate(n);
        all
    }

    pub fn len(&self) -> usize {
        self.held.len()
    }

    pub fn is_empty(&self) -> bool {
        self.held.is_empty()
    }

    fn load(path: &Path, at: u64) -> Self {
        let mut idx = Index::default();
        let Ok(raw) = std::fs::read(path) else {
            return idx;
        };
        let held: Vec<Held> = serde_json::from_slice(&raw).unwrap_or_default();
        for h in held {
            if let Ok((core, _)) = verify(h.raw.as_bytes(), at) {
                idx.held.insert(
                    (core.publisher, core.library),
                    Held {
                        version: core.version,
                        time: core.time,
                        expires: core.expires,
                        ..h
                    },
                );
            }
        }
        idx
    }

    fn encode_bytes(&self) -> Result<Vec<u8>> {
        let held: Vec<&Held> = self.held.values().collect();
        Ok(serde_json::to_vec(&held)?)
    }

    #[cfg(test)]
    fn save(&self, path: &Path) -> Result<()> {
        crate::seal::write_atomic_private(path, &self.encode_bytes()?)
    }
}

/// How the explore node starts.
pub struct Config {
    pub data: PathBuf,
    pub relay: bool,
    pub bind: Option<std::net::SocketAddr>,
    /// Nodes to join through: endpoint ids, or endpoint addresses as JSON.
    pub bootstrap: Vec<String>,
}

pub fn parse_peer(s: &str) -> Result<EndpointAddr> {
    let s = s.trim();
    if s.starts_with('{') {
        return Ok(serde_json::from_str(s)?);
    }
    let id: EndpointId = s.parse().map_err(|e| anyhow!("peer {s:?}: {e}"))?;
    Ok(EndpointAddr::new(id))
}

struct Inner {
    endpoint: Endpoint,
    lookup: MemoryLookup,
    gossip: Gossip,
    sender: tokio::sync::Mutex<Option<GossipSender>>,
    store: MemStore,
    index: Mutex<Index>,
    index_path: PathBuf,
    save_dirty: AtomicBool,
    save_notify: tokio::sync::Notify,
    out: UnboundedSender<Value>,
    _router: Router,
}

/// A running explore node.
#[derive(Clone)]
pub struct ExploreNode(Arc<Inner>);

impl ExploreNode {
    pub async fn start(cfg: Config, out: UnboundedSender<Value>) -> Result<Self> {
        let dir = cfg.data.join("explore");
        tokio::fs::create_dir_all(&dir)
            .await
            .with_context(|| format!("creating {}", dir.display()))?;
        // An identity of its own: the team node id never shows on the public topic.
        let key = crate::keys::load_or_create(&dir)?;
        let lookup = MemoryLookup::new();
        let mut b = if cfg.relay {
            Endpoint::builder(presets::N0)
        } else {
            Endpoint::builder(presets::Minimal)
                .relay_mode(iroh::RelayMode::Disabled)
                .clear_address_lookup()
        };
        b = b.address_lookup(lookup.clone()).secret_key(key);
        if let Some(addr) = cfg.bind {
            b = b
                .clear_ip_transports()
                .bind_addr(addr)
                .map_err(|e| anyhow!("bind {addr}: {e}"))?;
        }
        let endpoint = b
            .bind()
            .await
            .map_err(|e| anyhow!("binding the Iroh endpoint: {e}"))?;
        let gossip = Gossip::builder().spawn(endpoint.clone());
        let store = MemStore::new();
        let router = Router::builder(endpoint.clone())
            .accept(iroh_gossip::ALPN, gossip.clone())
            .accept(iroh_blobs::ALPN, BlobsProtocol::new(&store, None))
            .spawn();
        let index_path = dir.join("entries.json");
        let node = ExploreNode(Arc::new(Inner {
            endpoint,
            lookup,
            gossip,
            sender: tokio::sync::Mutex::new(None),
            store,
            index: Mutex::new(Index::load(&index_path, now())),
            index_path,
            save_dirty: AtomicBool::new(false),
            save_notify: tokio::sync::Notify::new(),
            out,
            _router: router,
        }));
        node.join(&cfg.bootstrap).await?;
        let saver = node.clone();
        tokio::spawn(async move {
            loop {
                saver.0.save_notify.notified().await;
                tokio::time::sleep(SAVE_DEBOUNCE).await;
                if saver.0.save_dirty.swap(false, Ordering::AcqRel) {
                    saver.save_now().await;
                }
            }
        });
        let sampler = node.clone();
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(SAMPLE_EVERY);
            tick.tick().await;
            loop {
                tick.tick().await;
                sampler.announce_sample(false).await;
            }
        });
        Ok(node)
    }

    pub fn id(&self) -> EndpointId {
        self.0.endpoint.id()
    }

    pub fn addr(&self) -> EndpointAddr {
        self.0.endpoint.addr()
    }

    /// Subscribes to the topic through the bootstrap nodes; joining again adds nodes.
    pub async fn join(&self, peers: &[String]) -> Result<()> {
        let mut ids = vec![];
        for p in peers {
            let addr = parse_peer(p)?;
            ids.push(addr.id);
            if !addr.addrs.is_empty() {
                self.0.lookup.add_endpoint_info(addr);
            }
        }
        let mut sender = self.0.sender.lock().await;
        if let Some(s) = sender.as_ref() {
            if !ids.is_empty() {
                s.join_peers(ids).await?;
            }
            return Ok(());
        }
        let (tx, rx) = self.0.gossip.subscribe(topic(), ids).await?.split();
        *sender = Some(tx);
        drop(sender);
        let node = self.clone();
        tokio::spawn(async move { node.listen(rx).await });
        Ok(())
    }

    async fn listen(self, mut rx: iroh_gossip::GossipReceiver) {
        while let Some(ev) = rx.next().await {
            match ev {
                Ok(Event::Received(msg)) => self.receive(&msg.content),
                Ok(Event::NeighborUp(_)) => {
                    self.event(json!({"t": "neighbors", "count": rx.neighbors().count()}));
                    // A newcomer hears what this node holds without waiting for the hourly sample.
                    self.announce_sample(true).await;
                }
                Ok(Event::NeighborDown(_)) => {
                    self.event(json!({"t": "neighbors", "count": rx.neighbors().count()}));
                }
                Ok(_) => {}
                Err(e) => {
                    self.event(json!({"t": "warn", "message": format!("explore topic: {e}")}));
                    break;
                }
            }
        }
    }

    fn event(&self, v: Value) {
        let _ = self.0.out.send(v);
    }

    fn receive(&self, raw: &[u8]) {
        let at = now();
        let Ok((core, signed)) = verify(raw, at) else {
            return; // forged, tampered, expired or too large: dropped without a word
        };
        let text = String::from_utf8_lossy(raw).to_string();
        let offer = self.0.index.lock().unwrap().offer(&core, &text, false, at);
        match offer {
            Offer::Fresh => {
                self.save();
                self.event(json!({"t": "entry", "entry": signed}));
            }
            Offer::Capped => self.event(json!({
                "t": "warn",
                "message": format!("explore: {} passed {CAP_PER_DAY} new entries in 24 h; dropped", core.publisher),
            })),
            Offer::Known | Offer::Blocked => {}
        }
    }

    fn save(&self) {
        self.0.save_dirty.store(true, Ordering::Release);
        self.0.save_notify.notify_one();
    }

    async fn save_now(&self) {
        let encoded = {
            let idx = self.0.index.lock().unwrap();
            idx.encode_bytes()
        };
        let bytes = match encoded {
            Ok(b) => b,
            Err(e) => {
                let _ = self.0.out.send(
                    json!({"t": "warn", "message": format!("explore: encoding entries: {e:#}")}),
                );
                return;
            }
        };
        let path = self.0.index_path.clone();
        let res =
            tokio::task::spawn_blocking(move || crate::seal::write_atomic_private(&path, &bytes))
                .await;
        match res {
            Ok(Ok(())) => {}
            Ok(Err(e)) => {
                let _ = self.0.out.send(
                    json!({"t": "warn", "message": format!("explore: saving entries: {e:#}")}),
                );
            }
            Err(e) => {
                let _ = self.0.out.send(
                    json!({"t": "warn", "message": format!("explore: save task failed: {e}")}),
                );
            }
        }
    }

    async fn broadcast(&self, raw: String, neighbors_only: bool) -> Result<()> {
        let sender = self.0.sender.lock().await;
        let Some(s) = sender.as_ref() else {
            bail!("not on the explore topic")
        };
        if neighbors_only {
            s.broadcast_neighbors(raw.into_bytes().into()).await?;
        } else {
            s.broadcast(raw.into_bytes().into()).await?;
        }
        Ok(())
    }

    /// Announces this node's own entries and a sample of the others it holds.
    async fn announce_sample(&self, neighbors_only: bool) {
        let (own, sample) = {
            let idx = self.0.index.lock().unwrap();
            (idx.own(), idx.sample(SAMPLE_SIZE))
        };
        for raw in own.into_iter().chain(sample) {
            let _ = self.broadcast(raw, neighbors_only).await;
        }
    }

    pub async fn command(&self, cmd: &Value) -> Result<Value> {
        match cmd.get("cmd").and_then(Value::as_str).unwrap_or("") {
            "status" => {
                let held = self.0.index.lock().unwrap().len();
                Ok(json!({"id": self.id().to_string(), "addr": self.addr(), "held": held}))
            }
            "join" => {
                let peers: Vec<String> =
                    serde_json::from_value(cmd.get("peers").cloned().unwrap_or(json!([])))?;
                self.join(&peers).await?;
                Ok(json!({}))
            }
            "announce" => {
                let raw = match cmd.get("entry") {
                    Some(Value::String(s)) => s.clone(),
                    Some(v @ Value::Object(_)) => serde_json::to_string(v)?,
                    _ => bail!("announce needs an entry"),
                };
                let at = now();
                let (core, _) = verify(raw.as_bytes(), at)?;
                let fresh =
                    self.0.index.lock().unwrap().offer(&core, &raw, true, at) == Offer::Fresh;
                if fresh {
                    self.save();
                }
                self.broadcast(raw, false).await?;
                Ok(json!({"fresh": fresh}))
            }
            "entries" => Ok(json!({"entries": self.0.index.lock().unwrap().entries()})),
            "block" => {
                let list = |k: &str| -> Result<Vec<String>> {
                    Ok(serde_json::from_value(
                        cmd.get(k).cloned().unwrap_or(json!([])),
                    )?)
                };
                let dropped = self
                    .0
                    .index
                    .lock()
                    .unwrap()
                    .set_blocks(list("publishers")?, list("libraries")?);
                if dropped > 0 {
                    self.save();
                }
                Ok(json!({"dropped": dropped}))
            }
            "add_blob" => {
                let path = cmd
                    .get("path")
                    .and_then(Value::as_str)
                    .ok_or_else(|| anyhow!("add_blob needs a path"))?;
                let meta = tokio::fs::metadata(path)
                    .await
                    .with_context(|| format!("reading {path}"))?;
                if meta.len() > MAX_PACKAGE {
                    bail!("package larger than {} MiB", MAX_PACKAGE >> 20);
                }
                let data = tokio::fs::read(path)
                    .await
                    .with_context(|| format!("reading {path}"))?;
                if data.len() as u64 > MAX_PACKAGE {
                    bail!("package larger than {} MiB", MAX_PACKAGE >> 20);
                }
                let size = data.len();
                let tag = self.0.store.blobs().add_bytes(data).await?;
                let ticket = BlobTicket::new(self.addr(), tag.hash, tag.format);
                Ok(
                    json!({"hash": tag.hash.to_string(), "size": size, "ticket": ticket.to_string()}),
                )
            }
            "fetch_blob" => {
                let ticket: BlobTicket = cmd
                    .get("ticket")
                    .and_then(Value::as_str)
                    .ok_or_else(|| anyhow!("fetch_blob needs a ticket"))?
                    .parse()?;
                let path = cmd
                    .get("path")
                    .and_then(Value::as_str)
                    .ok_or_else(|| anyhow!("fetch_blob needs a path"))?;
                let max = cmd
                    .get("max")
                    .and_then(Value::as_u64)
                    .unwrap_or(MAX_PACKAGE)
                    .min(MAX_PACKAGE);
                self.0.lookup.add_endpoint_info(ticket.addr().clone());
                // Use an ephemeral MemStore per fetch so remote blobs never leak in self.0.store.
                let tmp_store = MemStore::new();
                tokio::time::timeout(
                    Duration::from_secs(300),
                    tmp_store
                        .downloader(&self.0.endpoint)
                        .download(ticket.hash(), Some(ticket.addr().id)),
                )
                .await
                .map_err(|_| anyhow!("fetching the package timed out"))??;
                let data = tmp_store.blobs().get_bytes(ticket.hash()).await?;
                drop(tmp_store);
                if data.len() as u64 > max {
                    bail!("package of {} bytes (at most {max})", data.len());
                }
                tokio::fs::write(path, &data)
                    .await
                    .with_context(|| format!("writing {path}"))?;
                Ok(json!({"hash": ticket.hash().to_string(), "size": data.len()}))
            }
            other => bail!("unknown explore command {other:?}"),
        }
    }

    pub async fn shutdown(&self) {
        self.0.save_dirty.store(false, Ordering::Release);
        self.save_now().await;
        // Bound the QUIC drain wait after entries.json is persisted so unreachable peers cannot
        // stall shutdown for the 3 s QUIC probe timeout.
        let _ = tokio::time::timeout(SHUTDOWN_TIMEOUT, self.0.endpoint.close()).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use iroh::SecretKey;

    fn pid(k: &SecretKey) -> String {
        publisher_id(&k.public())
    }

    fn signed(k: &SecretKey, library: &str, version: u64, time: u64, extra: &str) -> String {
        let entry = json!({
            "v": 1, "publisher": pid(k), "library": library, "version": version,
            "name": "Marca", "description": extra, "time": time, "expires": time + 7 * 86400,
        })
        .to_string();
        sign(k, &entry)
    }

    #[test]
    fn verify_checks_signature_domain_size_and_time() {
        let k = SecretKey::from_bytes(&[5; 32]);
        let t = now();
        let good = signed(&k, "lib1", 1, t, "");
        let (core, _) = verify(good.as_bytes(), t).unwrap();
        assert_eq!((core.library.as_str(), core.version), ("lib1", 1));

        let mut tampered: Signed = serde_json::from_str(&good).unwrap();
        tampered.entry = tampered.entry.replace("Marca", "Marca!");
        assert!(verify(serde_json::to_string(&tampered).unwrap().as_bytes(), t).is_err());

        // A signature without the domain string (as over a package manifest) does not pass.
        let s: Signed = serde_json::from_str(&good).unwrap();
        let bare = k.sign(s.entry.as_bytes());
        let other = Signed {
            entry: s.entry.clone(),
            sig: URL_SAFE_NO_PAD.encode(bare.to_bytes()),
        };
        assert!(verify(serde_json::to_string(&other).unwrap().as_bytes(), t).is_err());

        let other_key = SecretKey::from_bytes(&[6; 32]);
        let mut forged: Signed =
            serde_json::from_str(&signed(&other_key, "lib1", 1, t, "")).unwrap();
        forged.entry = forged.entry.replace(&pid(&other_key), &pid(&k));
        assert!(verify(serde_json::to_string(&forged).unwrap().as_bytes(), t).is_err());

        assert!(
            verify(
                signed(&k, "lib1", 1, t, &"x".repeat(MAX_ENTRY)).as_bytes(),
                t
            )
            .is_err(),
            "too large"
        );
        assert!(verify(good.as_bytes(), t + 8 * 86400).is_err(), "expired");
        assert!(
            verify(signed(&k, "lib1", 1, t + 3600, "").as_bytes(), t).is_err(),
            "from the future"
        );
        assert!(
            verify(signed(&k, "", 1, t, "").as_bytes(), t).is_err(),
            "no library"
        );
    }

    #[test]
    fn index_dedups_keeps_newest_and_caps_new_entries() {
        let k = SecretKey::from_bytes(&[5; 32]);
        let t = now();
        let mut idx = Index::default();
        let offer = |idx: &mut Index, lib: &str, v: u64, time: u64, own: bool| {
            let raw = signed(&k, lib, v, time, "");
            let (core, _) = verify(raw.as_bytes(), t + 1).unwrap();
            idx.offer(&core, &raw, own, t)
        };
        assert_eq!(offer(&mut idx, "a", 1, t, false), Offer::Fresh);
        assert_eq!(
            offer(&mut idx, "a", 1, t, false),
            Offer::Known,
            "same entry again"
        );
        assert_eq!(
            offer(&mut idx, "a", 1, t - 10, false),
            Offer::Known,
            "older copy"
        );
        assert_eq!(
            offer(&mut idx, "a", 1, t + 1, false),
            Offer::Fresh,
            "announced again, not counted"
        );
        for i in 2..=CAP_PER_DAY as u64 {
            assert_eq!(offer(&mut idx, "a", i, t, false), Offer::Fresh);
        }
        assert_eq!(offer(&mut idx, "b", 1, t, false), Offer::Capped);
        assert_eq!(
            offer(&mut idx, "b", 1, t, true),
            Offer::Fresh,
            "a node's own entries are never capped"
        );
        assert_eq!(idx.len(), 2);
        assert_eq!(idx.own().len(), 1);
        assert!(idx.sample(5).len() == 2);
    }

    #[test]
    fn blocks_drop_held_entries_and_refuse_new_ones() {
        let (k, other) = (
            SecretKey::from_bytes(&[5; 32]),
            SecretKey::from_bytes(&[6; 32]),
        );
        let t = now();
        let mut idx = Index::default();
        let offer = |idx: &mut Index, key: &SecretKey, lib: &str, time: u64| {
            let raw = signed(key, lib, 1, time, "");
            let (core, _) = verify(raw.as_bytes(), t + 1).unwrap();
            idx.offer(&core, &raw, false, t)
        };
        for lib in ["a", "b"] {
            assert_eq!(offer(&mut idx, &k, lib, t), Offer::Fresh);
        }
        assert_eq!(offer(&mut idx, &other, "c", t), Offer::Fresh);
        assert_eq!(
            idx.set_blocks(vec![], vec![format!("{}/a", pid(&k))]),
            1,
            "one library"
        );
        assert_eq!(offer(&mut idx, &k, "a", t + 1), Offer::Blocked);
        assert_eq!(
            idx.set_blocks(vec![pid(&other)], vec![]),
            1,
            "a publisher; the library block is lifted"
        );
        assert_eq!(offer(&mut idx, &other, "c", t + 1), Offer::Blocked);
        assert_eq!(offer(&mut idx, &k, "a", t + 1), Offer::Fresh);
        assert_eq!(idx.len(), 2);
    }

    #[test]
    fn index_survives_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let k = SecretKey::from_bytes(&[5; 32]);
        let t = now();
        let mut idx = Index::default();
        let raw = signed(&k, "a", 1, t, "");
        let (core, _) = verify(raw.as_bytes(), t).unwrap();
        idx.offer(&core, &raw, true, t);
        let path = dir.path().join("entries.json");
        idx.save(&path).unwrap();
        let back = Index::load(&path, t);
        assert_eq!(back.own().len(), 1);
        assert!(
            Index::load(&path, t + 8 * 86400).is_empty(),
            "expired entries are not loaded"
        );
    }

    #[test]
    fn peers_parse_as_ids_or_addresses() {
        let k = SecretKey::from_bytes(&[5; 32]);
        let id = k.public().to_string();
        assert_eq!(parse_peer(&id).unwrap().id, k.public());
        let addr = EndpointAddr::new(k.public()).with_ip_addr("127.0.0.1:4000".parse().unwrap());
        let back = parse_peer(&serde_json::to_string(&addr).unwrap()).unwrap();
        assert_eq!(back, addr);
        assert!(parse_peer("nope").is_err());
    }

    #[test]
    fn same_version_refresh_flood_is_capped() {
        let k = SecretKey::from_bytes(&[9; 32]);
        let t = now();
        let mut idx = Index::default();
        let raw0 = signed(&k, "lib", 1, t, "");
        let (core0, _) = verify(raw0.as_bytes(), t).unwrap();
        assert_eq!(idx.offer(&core0, &raw0, false, t), Offer::Fresh);
        for i in 1..=(CAP_REFRESH_PER_DAY as u64) {
            let raw = signed(&k, "lib", 1, t + i, "");
            let (core, _) = verify(raw.as_bytes(), t + i).unwrap();
            assert_eq!(idx.offer(&core, &raw, false, t + i), Offer::Fresh);
        }
        let overflow = signed(&k, "lib", 1, t + CAP_REFRESH_PER_DAY as u64 + 1, "");
        let (core_ov, _) = verify(overflow.as_bytes(), t + CAP_REFRESH_PER_DAY as u64 + 1).unwrap();
        assert_eq!(
            idx.offer(
                &core_ov,
                &overflow,
                false,
                t + CAP_REFRESH_PER_DAY as u64 + 1
            ),
            Offer::Capped
        );
    }
}
