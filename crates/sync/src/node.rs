use std::{
    collections::{HashMap, HashSet, VecDeque},
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use zeroize::Zeroize;

use anyhow::{Context, Result, anyhow, bail};
use iroh::{
    Endpoint, EndpointAddr, EndpointId, PublicKey, SecretKey,
    endpoint::{Connection, RecvStream, SendStream, presets},
    protocol::{AcceptError, ProtocolHandler, Router},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::sync::mpsc;

use crate::{
    crdt::Change,
    envelope::{Cert, Envelope},
    keys,
    proto::{self, ALPN_JOIN, ALPN_SYNC, APP_VERSION, FORMAT_VERSION, TEAM_FORMAT},
    seal::Disk,
    store::{Accepted, DocStore},
    team::{InviteLink, Invites, Left, Role, Roster, TeamFile},
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum PeerMsg {
    Hello {
        name: String,
        addr: EndpointAddr,
        peers: Vec<EndpointAddr>,
        #[serde(default)]
        have: HashMap<String, HashMap<String, u64>>,
        #[serde(default)]
        team: Option<Box<TeamFile>>,
        #[serde(default)]
        app: String,
        #[serde(default)]
        format: String,
        #[serde(default, rename = "teamFormat")]
        team_format: String,
    },
    Envs {
        envs: Vec<Envelope>,
    },
    Presence {
        data: Value,
    },
    Team {
        team: TeamFile,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum JoinMsg {
    Request {
        team: String,
        secret: String,
        name: String,
        #[serde(default)]
        app: String,
        #[serde(default)]
        format: String,
        #[serde(default, rename = "teamFormat")]
        team_format: String,
    },
    Ok {
        team: Box<TeamFile>,
        peers: Vec<EndpointAddr>,
        #[serde(default)]
        app: String,
        #[serde(default)]
        format: String,
        #[serde(default, rename = "teamFormat")]
        team_format: String,
    },
    Error {
        reason: String,
    },
}

pub type Out = mpsc::UnboundedSender<Value>;

#[derive(Debug, Clone)]
pub struct Config {
    pub data: PathBuf,
    pub name: String,
    pub relay: bool,
    pub bind: Option<std::net::SocketAddr>,
    pub app: String,
    pub format: String,
    pub team_format: String,
    pub keys: Option<KeyInput>,
}

impl Config {
    pub fn disk(&self) -> Disk {
        match self.keys.as_ref().and_then(|k| k.data) {
            Some(key) => Disk::sealed(&self.data, &key),
            None => Disk::plain(&self.data),
        }
    }
}

#[derive(Clone)]
pub struct KeyInput {
    pub key: [u8; 32],
    pub next: Option<[u8; 32]>,
    pub data: Option<[u8; 32]>,
}

impl Drop for KeyInput {
    fn drop(&mut self) {
        self.key.zeroize();
        if let Some(ref mut n) = self.next {
            n.zeroize();
        }
        if let Some(ref mut d) = self.data {
            d.zeroize();
        }
    }
}

impl std::fmt::Debug for KeyInput {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("KeyInput(<redacted>)")
    }
}

impl KeyInput {
    pub fn parse(line: &str) -> Result<Self> {
        let v: serde_json::Value = serde_json::from_str(line).context("key line: invalid JSON")?;
        let field = |name: &str| -> Result<Option<[u8; 32]>> {
            match v.get(name).and_then(|x| x.as_str()) {
                None | Some("") => Ok(None),
                Some(h) => {
                    let bytes =
                        hex::decode(h).with_context(|| format!("key line: {name} is not hex"))?;
                    let arr: [u8; 32] = bytes
                        .as_slice()
                        .try_into()
                        .map_err(|_| anyhow!("key line: {name} must hold 32 bytes"))?;
                    Ok(Some(arr))
                }
            }
        };
        let Some(key) = field("key")? else {
            bail!("key line: missing key")
        };
        Ok(Self {
            key,
            next: field("next")?,
            data: field("data")?,
        })
    }
}

pub fn choose_key(
    input: &KeyInput,
    accept: impl Fn(&PublicKey) -> bool,
) -> (SecretKey, Option<bool>) {
    let key = SecretKey::from_bytes(&input.key);
    match input.next.map(|n| SecretKey::from_bytes(&n)) {
        Some(next) if accept(&next.public()) => (next, Some(true)),
        Some(_) => (key, Some(false)),
        None => (key, None),
    }
}

impl Config {
    pub fn test(data: PathBuf, name: impl Into<String>) -> Self {
        Self {
            data,
            name: name.into(),
            relay: false,
            bind: Some("127.0.0.1:0".parse().unwrap()),
            app: APP_VERSION.into(),
            format: FORMAT_VERSION.into(),
            team_format: TEAM_FORMAT.into(),
            keys: None,
        }
    }
}

const PEER_QUEUE_CAP: usize = 256;
const MAX_ADDRS_PER_PEER: usize = 32;
const JOIN_TIMEOUT: Duration = Duration::from_secs(15);
const JOIN_WINDOW: Duration = Duration::from_secs(60);
const JOIN_MAX_PER_WINDOW: usize = 10;
const JOIN_TRACK_CAP: usize = 4096;
const SHUTDOWN_TIMEOUT: Duration = Duration::from_millis(250);

struct Peer {
    name: String,
    conn: Connection,
    tx: mpsc::Sender<PeerMsg>,
    dialer: EndpointId,
    since: Instant,
    app: String,
    format: String,
}

impl Peer {
    fn try_send(&self, msg: PeerMsg) {
        if let Err(mpsc::error::TrySendError::Full(_)) = self.tx.try_send(msg) {
            self.conn.close(4u32.into(), b"slow peer");
        }
    }
}

#[derive(Default)]
struct State {
    my_name: String,
    peers: HashMap<EndpointId, Peer>,
    allowed: HashSet<EndpointId>,
    static_allowed: HashSet<EndpointId>,
    team: Option<TeamFile>,
    roster: Roster,
    invites: Option<Invites>,
    addrs: HashMap<EndpointId, EndpointAddr>,
    names: HashMap<EndpointId, String>,
    versions: HashMap<EndpointId, (String, String)>,
    presence: HashMap<EndpointId, Value>,
    docs: Option<DocStore>,
    rejected: Vec<Value>,
    agent_cap: Option<Role>,
    join_tries: HashMap<EndpointId, VecDeque<Instant>>,
}

impl State {
    fn allow_join_attempt(&mut self, remote: EndpointId, now: Instant) -> bool {
        if self.join_tries.len() >= JOIN_TRACK_CAP && !self.join_tries.contains_key(&remote) {
            self.join_tries.retain(|_, q| {
                while q
                    .front()
                    .is_some_and(|t| now.duration_since(*t) >= JOIN_WINDOW)
                {
                    q.pop_front();
                }
                !q.is_empty()
            });
            if self.join_tries.len() >= JOIN_TRACK_CAP {
                return false;
            }
        }
        let q = self.join_tries.entry(remote).or_default();
        while q
            .front()
            .is_some_and(|t| now.duration_since(*t) >= JOIN_WINDOW)
        {
            q.pop_front();
        }
        if q.len() >= JOIN_MAX_PER_WINDOW {
            return false;
        }
        q.push_back(now);
        true
    }
    fn docs(&mut self) -> &mut DocStore {
        self.docs.as_mut().expect("doc store opened at start")
    }

    fn refresh_allowed(&mut self, me: &EndpointId) {
        let mut allowed = self.static_allowed.clone();
        self.roster = self.team.as_ref().map(TeamFile::roster).unwrap_or_default();
        for (k, (e, _)) in &self.roster.left {
            let name = self.roster.name(k).unwrap_or(&e.name).to_string();
            self.names.insert(*k, name);
        }
        let inside = self.team.is_none() || self.roster.members.contains_key(me);
        for (k, e) in &self.roster.members {
            let name = self.roster.name(k).unwrap_or(&e.name).to_string();
            self.names.insert(*k, name.clone());
            if let Some(p) = self.peers.get_mut(k) {
                p.name = name;
            }
            if inside {
                allowed.insert(*k);
            }
        }
        if !self.my_name.is_empty() {
            self.names
                .entry(*me)
                .or_insert_with(|| self.my_name.clone());
        }
        allowed.remove(me);
        self.allowed = allowed;
    }

    fn drop_strangers(&mut self) -> Vec<EndpointId> {
        let gone: Vec<EndpointId> = self
            .peers
            .keys()
            .filter(|id| !self.allowed.contains(*id))
            .copied()
            .collect();
        for id in &gone {
            if let Some(p) = self.peers.get(id) {
                p.conn.close(2u32.into(), b"left the team");
            }
        }
        gone
    }
}

#[derive(Clone)]
struct JoinHandler(std::sync::Weak<Inner>);

impl std::fmt::Debug for JoinHandler {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("JoinHandler")
    }
}

impl ProtocolHandler for JoinHandler {
    async fn accept(&self, conn: Connection) -> Result<(), AcceptError> {
        let Some(inner) = self.0.upgrade() else {
            return Ok(());
        };
        let node = Node(inner);
        let remote = conn.remote_id();
        let allowed = node
            .0
            .state
            .lock()
            .unwrap()
            .allow_join_attempt(remote, Instant::now());
        if !allowed {
            conn.close(5u32.into(), b"rate limited");
            return Ok(());
        }
        let handled = tokio::time::timeout(JOIN_TIMEOUT, async {
            let (mut send, mut recv) = conn.accept_bi().await?;
            let reply =
                match proto::read_frame_max::<JoinMsg>(&mut recv, proto::MAX_JOIN_FRAME).await {
                    Ok(Some(JoinMsg::Request {
                        team,
                        secret,
                        name,
                        app,
                        format,
                        team_format,
                    })) => {
                        if let Err(reason) =
                            node.gate_versions(&remote, &name, &app, &format, &team_format)
                        {
                            JoinMsg::Error { reason }
                        } else {
                            match node.redeem(remote, &team, &secret, &name) {
                                Ok(msg) => msg,
                                Err(e) => {
                                    node.event(json!({"t": "rejected", "peer": remote.to_string(), "reason": format!("invite: {e:#}")}));
                                    JoinMsg::Error {
                                        reason: format!("{e:#}"),
                                    }
                                }
                            }
                        }
                    }
                    _ => JoinMsg::Error {
                        reason: "expected a join request".into(),
                    },
                };
            let _ = proto::write_frame(&mut send, &reply).await;
            let _ = send.finish();
            Ok::<(), AcceptError>(())
        })
        .await;
        match handled {
            Ok(Ok(())) => {
                let _ = tokio::time::timeout(Duration::from_secs(5), conn.closed()).await;
            }
            Ok(Err(e)) => return Err(e),
            Err(_) => {
                conn.close(6u32.into(), b"join timeout");
            }
        }
        Ok(())
    }
}

#[derive(Clone)]
pub struct Node(Arc<Inner>);

const AGENT_CAP_FILE: &str = "agent-cap";

struct Inner {
    cfg: Config,
    key: SecretKey,
    adopted: Option<bool>,
    router: Router,
    state: Mutex<State>,
    out: Out,
}

#[derive(Clone)]
struct SyncHandler(std::sync::Weak<Inner>);

impl std::fmt::Debug for SyncHandler {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("SyncHandler")
    }
}

impl ProtocolHandler for SyncHandler {
    async fn accept(&self, conn: Connection) -> Result<(), AcceptError> {
        let Some(inner) = self.0.upgrade() else {
            return Ok(());
        };
        let node = Node(inner);
        let remote = conn.remote_id();
        if !node.is_allowed(&remote) {
            conn.close(1u32.into(), b"not a team member");
            node.event(
                json!({"t": "rejected", "peer": remote.to_string(), "reason": "not a team member"}),
            );
            return Ok(());
        }
        let (send, recv) = conn.accept_bi().await?;
        node.run_peer(conn, send, recv, remote).await;
        Ok(())
    }
}

impl Node {
    pub async fn start(cfg: Config, out: Out) -> Result<Self> {
        let data = cfg.data.clone();
        let keys = cfg.keys.clone();
        let disk = cfg.disk();
        let startup_name: String = cfg.name.trim().chars().take(80).collect();
        let startup_name_bg = startup_name.clone();
        type Loaded = (
            (SecretKey, Option<bool>),
            DocStore,
            Option<TeamFile>,
            Invites,
            Vec<EndpointAddr>,
            Option<Role>,
        );
        let ((key, adopted), docs, team, invites, hint, agent_cap) =
            tokio::task::spawn_blocking(move || -> Result<Loaded> {
                std::fs::create_dir_all(&data)
                    .with_context(|| format!("creating {}", data.display()))?;
                crate::store::reseal(&disk)?;
                let mut team = TeamFile::load(&disk)?;
                let is_member = |k: &PublicKey| team.as_ref().is_some_and(|t| t.is_member(k));
                let mirrored = data.join("key").exists();
                if keys.is_none() || mirrored {
                    crate::keys::adopt_next(&data, is_member)?;
                }
                let (key, adopted) = match &keys {
                    Some(input) => choose_key(input, is_member),
                    None => (crate::keys::load_or_create(&data)?, None),
                };
                if let Some(t) = team.as_mut() {
                    let mut dirty = t.ensure_roles(&key);
                    if !startup_name_bg.is_empty()
                        && t.is_member(&key.public())
                        && matches!(t.rename(&key, &startup_name_bg), Ok(Some(_)))
                    {
                        dirty = true;
                    }
                    if dirty {
                        t.save(&disk)?;
                    }
                }
                let hint_path = data.join("addrs.json");
                let hint: Vec<EndpointAddr> = std::fs::read(&hint_path)
                    .ok()
                    .and_then(|b| serde_json::from_slice(&b).ok())
                    .unwrap_or_default();
                let _ = std::fs::remove_file(&hint_path);
                let agent_cap = std::fs::read_to_string(data.join(AGENT_CAP_FILE))
                    .ok()
                    .and_then(|s| Role::parse(s.trim()).ok());
                Ok((
                    (key, adopted),
                    DocStore::open(&disk)?,
                    team,
                    Invites::load(&disk),
                    hint,
                    agent_cap,
                ))
            })
            .await??;
        let mut b = if cfg.relay {
            Endpoint::builder(presets::N0)
        } else {
            Endpoint::builder(presets::Minimal)
                .relay_mode(iroh::RelayMode::Disabled)
                .clear_address_lookup()
        };
        b = b.secret_key(key.clone());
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
        let my_name = if !startup_name.is_empty() {
            startup_name
        } else {
            team.as_ref()
                .and_then(|t| t.roster().name(&key.public()).map(str::to_string))
                .unwrap_or_default()
        };
        let inner = Arc::new_cyclic(|weak: &std::sync::Weak<Inner>| {
            let router = Router::builder(endpoint)
                .accept(ALPN_SYNC, SyncHandler(weak.clone()))
                .accept(ALPN_JOIN, JoinHandler(weak.clone()))
                .spawn();
            Inner {
                cfg,
                key,
                adopted,
                router,
                state: Mutex::new(State {
                    my_name,
                    docs: Some(docs),
                    team,
                    invites: Some(invites),
                    agent_cap,
                    ..State::default()
                }),
                out,
            }
        });
        let node = Node(inner);
        let me = node.id();
        {
            let mut st = node.0.state.lock().unwrap();
            for a in hint.into_iter().filter(|a| a.id != me) {
                st.addrs.insert(a.id, a);
            }
            st.refresh_allowed(&me);
        }
        node.spawn_redial();
        node.spawn_status();
        Ok(node)
    }

    pub fn id(&self) -> EndpointId {
        self.0.key.public()
    }

    pub fn adopted(&self) -> Option<bool> {
        self.0.adopted
    }

    pub fn endpoint(&self) -> &Endpoint {
        self.0.router.endpoint()
    }

    pub fn addr(&self) -> EndpointAddr {
        self.endpoint().addr()
    }

    pub fn event(&self, v: Value) {
        let _ = self.0.out.send(v);
    }

    pub fn is_allowed(&self, id: &EndpointId) -> bool {
        self.0.state.lock().unwrap().allowed.contains(id)
    }

    pub fn allow(&self, addr: EndpointAddr) {
        let mut st = self.0.state.lock().unwrap();
        if addr.id == self.id() {
            return;
        }
        st.static_allowed.insert(addr.id);
        let me = self.id();
        st.refresh_allowed(&me);
        let entry = st
            .addrs
            .entry(addr.id)
            .or_insert_with(|| EndpointAddr::new(addr.id));
        entry.addrs.extend(addr.addrs);
    }

    pub async fn shutdown(&self) {
        let conns: Vec<Connection> = {
            let st = self.0.state.lock().unwrap();
            st.peers.values().map(|p| p.conn.clone()).collect()
        };
        for conn in conns {
            conn.close(0u32.into(), b"shutdown");
        }
        // iroh's Endpoint::close waits up to the QUIC probe timeout (~3 s) for every open or
        // in-progress connection (including redials to offline peers) to acknowledge
        // CONNECTION_CLOSE. Bound that drain wait once close frames have been queued.
        let _ = tokio::time::timeout(SHUTDOWN_TIMEOUT, self.0.router.shutdown()).await;
    }

    pub async fn connect(&self, id: EndpointId) -> Result<()> {
        if self.0.router.is_shutdown() {
            return Ok(());
        }
        if id == self.id() || self.0.state.lock().unwrap().peers.contains_key(&id) {
            return Ok(());
        }
        if !self.is_allowed(&id) {
            bail!("{} is not a team member", id.fmt_short());
        }
        let addr = self
            .0
            .state
            .lock()
            .unwrap()
            .addrs
            .get(&id)
            .cloned()
            .unwrap_or_else(|| EndpointAddr::new(id));
        let conn = self
            .endpoint()
            .connect(addr, ALPN_SYNC)
            .await
            .map_err(|e| anyhow!("connecting to {}: {e}", id.fmt_short()))?;
        let (send, recv) = conn.open_bi().await?;
        let node = self.clone();
        tokio::spawn(async move { node.run_peer(conn, send, recv, node.id()).await });
        Ok(())
    }

    async fn run_peer(
        &self,
        conn: Connection,
        mut send: SendStream,
        mut recv: RecvStream,
        dialer: EndpointId,
    ) {
        let remote = conn.remote_id();
        let (tx, mut rx) = mpsc::channel::<PeerMsg>(PEER_QUEUE_CAP);
        {
            let mut st = self.0.state.lock().unwrap();
            if let Some(old) = st.peers.get(&remote) {
                let preferred = std::cmp::min(self.id(), remote);
                if old.dialer == preferred || dialer != preferred {
                    drop(st);
                    conn.close(0u32.into(), b"duplicate");
                    return;
                }
                old.conn.close(0u32.into(), b"duplicate");
            }
            let name = st.names.get(&remote).cloned().unwrap_or_default();
            let (app, format) = st.versions.get(&remote).cloned().unwrap_or_default();
            st.peers.insert(
                remote,
                Peer {
                    name,
                    conn: conn.clone(),
                    tx: tx.clone(),
                    dialer,
                    since: Instant::now(),
                    app,
                    format,
                },
            );
        }
        let _ = tx.try_send(self.hello());
        for msg in self.on_connect(remote) {
            let _ = tx.try_send(msg);
        }
        self.event(json!({"t": "peer", "peer": remote.to_string(), "state": "connected"}));
        let writer = tokio::spawn(async move {
            while let Some(msg) = rx.recv().await {
                if proto::write_frame(&mut send, &msg).await.is_err() {
                    break;
                }
            }
            let _ = send.finish();
        });
        loop {
            match proto::read_frame::<PeerMsg>(&mut recv).await {
                Ok(Some(msg)) => match self.on_msg(remote, msg) {
                    Ok(true) => {}
                    Ok(false) => break,
                    Err(e) => {
                        self.event(json!({"t": "log", "level": "warn", "msg": format!("from {}: {e:#}", remote.fmt_short())}));
                    }
                },
                Ok(None) => break,
                Err(_) => break,
            }
        }
        writer.abort();
        let mut st = self.0.state.lock().unwrap();
        if st
            .peers
            .get(&remote)
            .is_some_and(|p| p.conn.stable_id() == conn.stable_id())
        {
            st.peers.remove(&remote);
            st.presence.remove(&remote);
            drop(st);
            self.event(json!({"t": "peer", "peer": remote.to_string(), "state": "disconnected"}));
        }
    }

    fn hello(&self) -> PeerMsg {
        let st = self.0.state.lock().unwrap();
        let peers = st
            .allowed
            .iter()
            .filter_map(|id| st.addrs.get(id).cloned())
            .collect();
        let have = st
            .docs
            .as_ref()
            .map(|d| {
                d.summary()
                    .into_iter()
                    .filter(|(id, _)| !st.roster.is_unshared(id))
                    .collect()
            })
            .unwrap_or_default();
        PeerMsg::Hello {
            name: st.my_name.clone(),
            addr: self.addr(),
            peers,
            have,
            team: st.team.clone().map(Box::new),
            app: self.0.cfg.app.clone(),
            format: self.0.cfg.format.clone(),
            team_format: self.0.cfg.team_format.clone(),
        }
    }

    fn push_rejected(&self, peer: &EndpointId, reason: &str) {
        let mut st = self.0.state.lock().unwrap();
        st.rejected
            .push(json!({"peer": peer.to_string(), "reason": reason}));
        if st.rejected.len() > 50 {
            let n = st.rejected.len() - 50;
            st.rejected.drain(0..n);
        }
    }

    fn gate_versions(
        &self,
        peer: &EndpointId,
        peer_name: &str,
        peer_app: &str,
        peer_format: &str,
        peer_team_format: &str,
    ) -> Result<(), String> {
        let short = peer.fmt_short().to_string();
        if let Err(reason) = proto::check_versions(
            &self.0.cfg.app,
            &self.0.cfg.format,
            peer_name,
            &short,
            peer_app,
            peer_format,
        )
        .and_then(|()| {
            proto::check_team_format(&self.0.cfg.team_format, peer_name, &short, peer_team_format)
        }) {
            self.push_rejected(peer, &reason);
            self.event(
                json!({"t": "rejected", "peer": peer.to_string(), "reason": reason.clone()}),
            );
            return Err(reason);
        }
        if let Some(w) = proto::app_version_warn(
            &self.0.cfg.app,
            peer_name,
            &short,
            peer_app,
            &self.0.cfg.format,
        ) {
            self.event(json!({"t": "log", "level": "warn", "msg": w}));
        }
        Ok(())
    }

    fn merge_team(&self, from: Option<EndpointId>, other: TeamFile) {
        let me = self.id();
        let (grew, reshared) = {
            let mut st = self.0.state.lock().unwrap();
            let old_unshared = st.roster.unshared.clone();
            let Some(team) = st.team.as_mut() else { return };
            match team.merge(&other) {
                Ok(true) => {
                    let _ = team.save(&self.0.cfg.disk());
                    st.refresh_allowed(&me);
                    let reshared: Vec<String> = old_unshared
                        .into_iter()
                        .filter(|id| {
                            !st.roster.is_unshared(id)
                                && st.docs.as_ref().is_some_and(|d| d.is_shared(id))
                        })
                        .collect();
                    (true, reshared)
                }
                _ => (false, Vec::new()),
            }
        };
        if grew {
            let team = self.0.state.lock().unwrap().team.clone();
            if let Some(team) = team {
                self.broadcast(PeerMsg::Team { team }, from);
            }
            self.0.state.lock().unwrap().drop_strangers();
            let status = self.status();
            self.event(json!({"t": "status", "status": status}));
            for doc in reshared {
                self.emit_remote(&doc, &[]);
            }
        }
    }

    fn redeem(
        &self,
        joiner: EndpointId,
        team_id: &str,
        secret_b64: &str,
        name: &str,
    ) -> Result<JoinMsg> {
        use base64::Engine;
        let secret = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .decode(secret_b64)
            .context("bad secret")?;
        let me = self.id();
        let (team, peers) = {
            let mut st = self.0.state.lock().unwrap();
            let Some(t) = st.team.as_ref() else {
                bail!("this instance is not in a team")
            };
            if t.id != team_id {
                bail!("invite for another team");
            }
            let role = st.invites.as_mut().unwrap().redeem(&secret)?;
            let _ = st.invites.as_ref().unwrap().save(&self.0.cfg.disk());
            let name = if name.trim().is_empty() {
                joiner.fmt_short().to_string()
            } else {
                name.trim().chars().take(80).collect()
            };
            st.team
                .as_mut()
                .unwrap()
                .add(&self.0.key, &joiner, &name, role)?;
            st.team.as_ref().unwrap().save(&self.0.cfg.disk())?;
            st.names.insert(joiner, name);
            st.refresh_allowed(&me);
            let mut peers: Vec<EndpointAddr> = st
                .allowed
                .iter()
                .filter(|id| **id != joiner)
                .filter_map(|id| st.addrs.get(id).cloned())
                .collect();
            peers.push(self.addr());
            (st.team.clone().unwrap(), peers)
        };
        self.broadcast(PeerMsg::Team { team: team.clone() }, None);
        self.event(json!({"t": "joined", "peer": joiner.to_string(), "name": name}));
        Ok(JoinMsg::Ok {
            team: Box::new(team),
            peers,
            app: self.0.cfg.app.clone(),
            format: self.0.cfg.format.clone(),
            team_format: self.0.cfg.team_format.clone(),
        })
    }

    async fn join(&self, link: &str) -> Result<Value> {
        use base64::Engine;
        let l = InviteLink::parse(link)?;
        if l.expires < crate::team::now() {
            bail!("invite expired");
        }
        let current = self.0.state.lock().unwrap().team.clone();
        if let Some(t) = current
            && t.id != l.team
        {
            bail!("this instance is already in the team {}", t.name);
        }
        let conn = tokio::time::timeout(
            Duration::from_secs(30),
            self.endpoint().connect(l.addr.clone(), ALPN_JOIN),
        )
        .await
        .map_err(|_| anyhow!("could not reach the inviter in 30s"))?
        .map_err(|e| anyhow!("connecting to the inviter: {e}"))?;
        let (mut send, mut recv) = conn.open_bi().await?;
        let secret = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(&l.secret);
        let my_name = self.0.state.lock().unwrap().my_name.clone();
        proto::write_frame(
            &mut send,
            &JoinMsg::Request {
                team: l.team.clone(),
                secret,
                name: my_name,
                app: self.0.cfg.app.clone(),
                format: self.0.cfg.format.clone(),
                team_format: self.0.cfg.team_format.clone(),
            },
        )
        .await?;
        let reply = proto::read_frame::<JoinMsg>(&mut recv).await?;
        conn.close(0u32.into(), b"done");
        let (team, peers) = match reply {
            Some(JoinMsg::Ok {
                team,
                peers,
                app,
                format,
                team_format,
            }) => {
                let inviter = l.addr.id;
                if let Err(reason) = self.gate_versions(&inviter, "", &app, &format, &team_format) {
                    bail!("{reason}");
                }
                (*team, peers)
            }
            Some(JoinMsg::Error { reason }) => bail!("{reason}"),
            _ => bail!("the inviter did not answer"),
        };
        if team.id != l.team || !team.is_member(&self.id()) {
            bail!("the inviter answered with a team that does not include this instance");
        }
        let me = self.id();
        {
            let mut st = self.0.state.lock().unwrap();
            team.save(&self.0.cfg.disk())?;
            st.team = Some(team.clone());
            st.refresh_allowed(&me);
            for a in peers {
                if a.id != me {
                    st.addrs
                        .entry(a.id)
                        .or_insert_with(|| EndpointAddr::new(a.id))
                        .addrs
                        .extend(a.addrs);
                }
            }
        }
        let inviter = l.addr.id;
        let node = self.clone();
        tokio::spawn(async move {
            let _ = tokio::time::timeout(Duration::from_secs(10), node.connect(inviter)).await;
        });
        let status = self.status();
        self.event(json!({"t": "status", "status": status}));
        Ok(json!({"team": team.id, "name": team.name}))
    }

    fn on_connect(&self, _remote: EndpointId) -> Vec<PeerMsg> {
        let st = self.0.state.lock().unwrap();
        st.presence
            .get(&self.id())
            .map(|p| vec![PeerMsg::Presence { data: p.clone() }])
            .unwrap_or_default()
    }

    fn on_msg(&self, from: EndpointId, msg: PeerMsg) -> Result<bool> {
        match msg {
            PeerMsg::Hello {
                name,
                addr,
                peers,
                have,
                team,
                app,
                format,
                team_format,
            } => {
                if let Err(_reason) = self.gate_versions(&from, &name, &app, &format, &team_format)
                {
                    {
                        let st = self.0.state.lock().unwrap();
                        if let Some(p) = st.peers.get(&from) {
                            p.conn.close(3u32.into(), b"incompatible format");
                        }
                    }
                    return Ok(false);
                }
                if let Some(team) = team {
                    self.merge_team(Some(from), *team);
                }
                let mut st = self.0.state.lock().unwrap();
                st.versions.insert(from, (app.clone(), format.clone()));
                let missing: Vec<Envelope> = {
                    let roster = st.roster.clone();
                    st.docs()
                        .missing_for(&have)
                        .into_iter()
                        .filter(|e| !roster.is_unshared(&e.doc))
                        .collect()
                };
                if !missing.is_empty()
                    && let Some(p) = st.peers.get(&from)
                {
                    p.try_send(PeerMsg::Envs { envs: missing });
                }
                let effective = st
                    .roster
                    .name(&from)
                    .map(str::to_string)
                    .filter(|n| !n.is_empty())
                    .unwrap_or(name);
                if !effective.is_empty() {
                    st.names.insert(from, effective.clone());
                }
                if let Some(p) = st.peers.get_mut(&from) {
                    p.name = effective;
                    p.app = app;
                    p.format = format;
                }
                let entry = st
                    .addrs
                    .entry(from)
                    .or_insert_with(|| EndpointAddr::new(from));
                for a in addr.addrs {
                    if entry.addrs.len() >= MAX_ADDRS_PER_PEER {
                        break;
                    }
                    entry.addrs.insert(a);
                }
                for a in peers {
                    if st.allowed.contains(&a.id) && a.id != self.id() {
                        let peer_entry = st
                            .addrs
                            .entry(a.id)
                            .or_insert_with(|| EndpointAddr::new(a.id));
                        for t in a.addrs {
                            if peer_entry.addrs.len() >= MAX_ADDRS_PER_PEER {
                                break;
                            }
                            peer_entry.addrs.insert(t);
                        }
                    }
                }
            }
            PeerMsg::Envs { envs } => self.on_envs(from, envs),
            PeerMsg::Team { team } => self.merge_team(Some(from), team),
            PeerMsg::Presence { data } => {
                let is_cursor = data.get("kind").and_then(Value::as_str) == Some("cursor");
                let name = {
                    let mut st = self.0.state.lock().unwrap();
                    if !is_cursor {
                        st.presence.insert(from, data.clone());
                    }
                    st.names.get(&from).cloned().unwrap_or_default()
                };
                self.event(
                    json!({"t": "presence", "peer": from.to_string(), "name": name, "data": data}),
                );
            }
        }
        Ok(true)
    }

    fn on_envs(&self, from: EndpointId, envs: Vec<Envelope>) {
        let me = self.id();
        let mut fresh = Vec::new();
        let mut changed: Vec<String> = Vec::new();
        let mut refused = Vec::new();
        {
            let mut st = self.0.state.lock().unwrap();
            let allowed = st.allowed.clone();
            let roster = st.roster.clone();
            for env in envs {
                if roster.is_unshared(&env.doc) {
                    continue;
                }
                let ok = |m: &EndpointId, e: &Envelope| {
                    let known = roster.members.contains_key(m) || roster.left.contains_key(m);
                    e.cert.as_ref().is_none_or(|c| c.allows(&e.doc))
                        && (*m == me
                            || roster.accepts(m, &e.doc, &e.author, e.seq)
                            || (!known && allowed.contains(m)))
                };
                match st.docs().accept(&env, ok) {
                    Ok(Accepted::New) => {
                        if !changed.contains(&env.doc) {
                            changed.push(env.doc.clone());
                        }
                        fresh.push(env);
                    }
                    Ok(Accepted::Known) => {}
                    Err(e) => refused.push(json!({"peer": from.to_string(), "author": env.author, "doc": env.doc, "reason": format!("{e:#}")})),
                }
            }
            st.rejected.extend(refused.iter().cloned());
            let n = st.rejected.len();
            if n > 50 {
                st.rejected.drain(..n - 50);
            }
        }
        for mut ev in refused {
            ev["t"] = json!("rejected");
            self.event(ev);
        }
        if !fresh.is_empty() {
            self.broadcast(
                PeerMsg::Envs {
                    envs: fresh.clone(),
                },
                Some(from),
            );
        }
        let mut bases: Vec<String> = Vec::new();
        for doc in changed {
            let base = crate::store::base_doc(&doc).to_string();
            if !bases.contains(&base) {
                bases.push(base);
            }
        }
        for doc in bases {
            self.emit_remote(&doc, &fresh);
        }
    }

    fn emit_remote(&self, doc: &str, envs: &[Envelope]) {
        let st = self.0.state.lock().unwrap();
        let Some(state) = st.docs.as_ref().and_then(|d| d.state(doc)) else {
            return;
        };
        let mut by: Vec<String> = Vec::new();
        for env in envs
            .iter()
            .filter(|e| crate::store::base_doc(&e.doc) == doc)
        {
            let member = env
                .cert
                .as_ref()
                .map_or(env.author.clone(), |c| c.member.clone());
            let person = keys::parse_public(&member)
                .ok()
                .and_then(|k| st.names.get(&k).cloned())
                .unwrap_or_else(|| member.chars().take(8).collect());
            let label = match &env.cert {
                Some(c) => format!("{} @ {person}", c.name),
                None => person,
            };
            if !by.contains(&label) {
                by.push(label);
            }
        }
        drop(st);
        self.event(json!({"t": "remote", "doc": doc, "state": state, "by": by}));
    }

    fn signer(&self, actor: &str, scope: Option<&str>) -> (SecretKey, Option<Cert>) {
        match actor.strip_prefix("agent:") {
            Some(name) if !name.is_empty() => {
                let k = keys::agent_key(&self.0.key, name);
                let cap = match scope.map(Role::parse) {
                    Some(Ok(Role::Admin)) | Some(Err(_)) | None => {
                        self.0.state.lock().unwrap().agent_cap
                    }
                    Some(Ok(role)) => Some(role),
                };
                let cert = Cert::issue(&self.0.key, &k.public(), name, cap);
                (k, Some(cert))
            }
            _ => (self.0.key.clone(), None),
        }
    }

    pub fn broadcast(&self, msg: PeerMsg, except: Option<EndpointId>) {
        let st = self.0.state.lock().unwrap();
        for (id, p) in &st.peers {
            if Some(*id) != except {
                p.try_send(msg.clone());
            }
        }
    }

    fn spawn_redial(&self) {
        let weak = Arc::downgrade(&self.0);
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(3));
            loop {
                tick.tick().await;
                let Some(inner) = weak.upgrade() else { return };
                if inner.router.is_shutdown() {
                    return;
                }
                let node = Node(inner);
                let missing: Vec<EndpointId> = {
                    let st = node.0.state.lock().unwrap();
                    st.allowed
                        .iter()
                        .filter(|id| !st.peers.contains_key(*id))
                        .copied()
                        .collect()
                };
                for id in missing {
                    let n = node.clone();
                    tokio::spawn(async move {
                        let _ = tokio::time::timeout(Duration::from_secs(10), n.connect(id)).await;
                    });
                }
            }
        });
    }

    fn spawn_status(&self) {
        let weak = Arc::downgrade(&self.0);
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(2));
            let mut last = Value::Null;
            loop {
                tick.tick().await;
                let Some(inner) = weak.upgrade() else { return };
                if inner.router.is_shutdown() {
                    return;
                }
                let node = Node(inner);
                let status = node.status();
                if status != last {
                    node.event(json!({"t": "status", "status": status.clone()}));
                    last = status;
                }
            }
        });
    }

    pub fn status(&self) -> Value {
        let st = self.0.state.lock().unwrap();
        let mut peers: Vec<Value> = st
            .allowed
            .iter()
            .map(|id| {
                let name = st.names.get(id).cloned().unwrap_or_default();
                let (known_app, known_format) = st.versions.get(id).cloned().unwrap_or_default();
                match st.peers.get(id) {
                    Some(p) => {
                        let (path, rtt) = path_of(&p.conn);
                        let app = if p.app.is_empty() {
                            known_app
                        } else {
                            p.app.clone()
                        };
                        let format = if p.format.is_empty() {
                            known_format
                        } else {
                            p.format.clone()
                        };
                        json!({"id": id.to_string(), "name": if p.name.is_empty() { name } else { p.name.clone() },
                               "state": path, "rttMs": rtt, "connectedFor": p.since.elapsed().as_secs(),
                               "app": app, "format": format,
                               "presence": st.presence.get(id)})
                    }
                    None => json!({"id": id.to_string(), "name": name, "state": "offline",
                                   "app": known_app, "format": known_format}),
                }
            })
            .collect();
        peers.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
        let mut docs: Vec<Value> = st
            .docs
            .as_ref()
            .map(|d| {
                d.docs
                    .iter()
                    .filter(|(id, _)| {
                        !crate::team::is_subdoc(id) && !st.roster.is_unshared(id)
                    })
                    .map(|(id, doc)| {
                        json!({"id": id, "envelopes": doc.envs.len(), "authors": doc.have.len()})
                    })
                    .collect()
            })
            .unwrap_or_default();
        docs.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
        let team = st.team.as_ref().map(|t| {
            let valid = &st.roster.members;
            let founder = st.roster.founder().copied();
            let mut agents: HashMap<String, Vec<String>> = HashMap::new();
            if let Some(d) = &st.docs {
                for doc in d.docs.values() {
                    for env in &doc.envs {
                        if let Some(c) = &env.cert {
                            let list = agents.entry(c.member.clone()).or_default();
                            if !list.contains(&c.name) {
                                list.push(c.name.clone());
                            }
                        }
                    }
                }
            }
            let mut members: Vec<Value> = valid
                .iter()
                .map(|(k, e)| {
                    let mut a = agents.get(&e.key).cloned().unwrap_or_default();
                    a.sort();
                    let name = st.roster.name(k).unwrap_or(&e.name);
                    json!({"key": e.key, "name": name, "fingerprint": keys::fingerprint(k), "addedBy": e.added_by,
                           "addedByName": keys::parse_public(&e.added_by).ok().and_then(|b| st.names.get(&b).cloned()),
                           "at": e.at, "founder": Some(*k) == founder, "role": st.roster.role(k), "you": *k == self.id(), "agents": a,
                           "rotated": st.roster.left.values().any(|(_, l)| matches!(l, Left::Rotated(r) if r.new == e.key))})
                })
                .collect();
            members.sort_by_key(|m| (m["founder"] != true, m["at"].as_u64(), m["name"].as_str().map(str::to_string)));
            let mut removed: Vec<Value> = st
                .roster
                .left
                .iter()
                .filter_map(|(k, (e, l))| match l {
                    Left::Removed(r) => {
                        let name = st.roster.name(k).unwrap_or(&e.name);
                        Some(json!({"key": e.key, "name": name, "fingerprint": keys::fingerprint(k), "at": r.at,
                            "by": r.by, "byName": keys::parse_public(&r.by).ok().and_then(|b| st.names.get(&b).cloned()), "you": *k == self.id()}))
                    }
                    Left::Rotated(_) => None,
                })
                .collect();
            removed.sort_by_key(|m| m["at"].as_u64());
            let me = self.id();
            let invites: Vec<Value> = st.invites.as_ref().map(|i| i.active().iter().map(|i| json!({"expires": i.expires})).collect()).unwrap_or_default();
            json!({"id": t.id, "name": t.name, "members": members, "removed": removed, "invites": invites,
                   "member": valid.contains_key(&me), "role": st.roster.role(&me).filter(|_| valid.contains_key(&me)),
                   "canRemove": st.roster.is_admin(&me), "canInvite": st.roster.is_admin(&me), "canChangeRoles": st.roster.is_admin(&me),
                   "agentCap": st.agent_cap})
        });
        json!({"id": self.id().to_string(), "name": st.my_name, "fingerprint": crate::keys::fingerprint(&self.id()),
               "app": self.0.cfg.app, "format": self.0.cfg.format, "teamFormat": self.0.cfg.team_format,
               "team": team, "peers": peers, "docs": docs, "rejected": st.rejected.len(), "lastRejected": st.rejected.last()})
    }

    pub async fn command(&self, cmd: &Value) -> Result<Value> {
        let t = cmd["t"].as_str().unwrap_or_default();
        match t {
            "status" => Ok(self.status()),
            "addr" => Ok(serde_json::to_value(self.addr())?),
            "peer.add" => {
                let addr: EndpointAddr =
                    serde_json::from_value(cmd["addr"].clone()).context("addr")?;
                let id = addr.id;
                self.allow(addr);
                let _ = tokio::time::timeout(Duration::from_secs(10), self.connect(id)).await;
                Ok(json!({"id": id.to_string()}))
            }
            "presence" => {
                let data = cmd["data"].clone();
                let is_cursor = data.get("kind").and_then(Value::as_str) == Some("cursor");
                if !is_cursor {
                    self.0
                        .state
                        .lock()
                        .unwrap()
                        .presence
                        .insert(self.id(), data.clone());
                }
                self.broadcast(PeerMsg::Presence { data }, None);
                Ok(Value::Null)
            }
            "member.rename" => {
                let raw = cmd["name"]
                    .as_str()
                    .map(str::trim)
                    .filter(|n| !n.is_empty())
                    .context("name")?;
                let name: String = raw.chars().take(80).collect();
                let me = self.id();
                let team_to_send = {
                    let mut st = self.0.state.lock().unwrap();
                    st.my_name = name.clone();
                    st.names.insert(me, name.clone());
                    if let Some(team) = st.team.as_mut()
                        && team.is_member(&me)
                        && team.rename(&self.0.key, &name)?.is_some()
                    {
                        team.save(&self.0.cfg.disk())?;
                        let cloned = team.clone();
                        st.refresh_allowed(&me);
                        Some(cloned)
                    } else {
                        None
                    }
                };
                if let Some(team) = team_to_send {
                    self.broadcast(PeerMsg::Team { team }, None);
                }
                let status = self.status();
                self.event(json!({"t": "status", "status": status}));
                Ok(json!({"name": name}))
            }
            "team.create" => {
                let name = cmd["name"]
                    .as_str()
                    .map(str::trim)
                    .filter(|n| !n.is_empty())
                    .context("team name")?;
                let me = self.id();
                let mut st = self.0.state.lock().unwrap();
                if let Some(t) = &st.team {
                    bail!("this instance is already in the team {}", t.name);
                }
                let member = if st.my_name.is_empty() {
                    "eu".to_string()
                } else {
                    st.my_name.clone()
                };
                let team = TeamFile::create(&self.0.key, name, &member);
                team.save(&self.0.cfg.disk())?;
                st.team = Some(team.clone());
                st.refresh_allowed(&me);
                drop(st);
                let status = self.status();
                self.event(json!({"t": "status", "status": status}));
                Ok(json!({"team": team.id, "name": team.name}))
            }
            "invite.create" => {
                let ttl = cmd["ttlSecs"].as_u64().unwrap_or(3600);
                let role = match cmd["role"].as_str() {
                    Some(r) => Role::parse(r)?,
                    None => Role::Editor,
                };
                if role == Role::Admin {
                    bail!("an invite cannot make an admin: invite as editor, then change the role");
                }
                let me = self.id();
                let mut st = self.0.state.lock().unwrap();
                let Some(team) = st.team.clone() else {
                    bail!("create or join a team first")
                };
                if !st.roster.is_admin(&me) {
                    bail!("only an admin invites");
                }
                let (secret, expires) = st.invites.as_mut().unwrap().create(ttl, role);
                st.invites.as_ref().unwrap().save(&self.0.cfg.disk())?;
                drop(st);
                let link = InviteLink {
                    team: team.id.clone(),
                    name: team.name.clone(),
                    addr: self.addr(),
                    secret,
                    expires,
                };
                Ok(
                    json!({"link": link.encode(), "expiresAt": expires, "team": team.id, "fingerprint": team_fingerprint(&team.id), "role": role}),
                )
            }
            "member.remove" => {
                let key = keys::parse_public(cmd["key"].as_str().context("key")?)?;
                let me = self.id();
                let team = {
                    let mut st = self.0.state.lock().unwrap();
                    let Some(mut team) = st.team.clone() else {
                        bail!("create or join a team first")
                    };
                    let upto = st.docs().cut_for(&key.to_string());
                    team.remove(&self.0.key, &key, upto)?;
                    team.save(&self.0.cfg.disk())?;
                    st.team = Some(team.clone());
                    st.refresh_allowed(&me);
                    team
                };
                let removed = self
                    .0
                    .state
                    .lock()
                    .unwrap()
                    .peers
                    .get(&key)
                    .map(|p| p.tx.clone());
                if let Some(tx) = removed {
                    let _ = tx.try_send(PeerMsg::Team { team: team.clone() });
                }
                self.broadcast(PeerMsg::Team { team }, Some(key));
                let node = self.clone();
                tokio::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(500)).await;
                    node.0.state.lock().unwrap().drop_strangers();
                });
                self.event(json!({"t": "removed", "peer": key.to_string()}));
                Ok(json!({"removed": key.to_string()}))
            }
            "agents.cap" => {
                let cap = match cmd["role"].as_str() {
                    None | Some("") => None,
                    Some(r) => match Role::parse(r)? {
                        Role::Admin => {
                            bail!("an agent can be capped at editor, commenter or viewer")
                        }
                        r => Some(r),
                    },
                };
                let path = self.0.cfg.data.join(AGENT_CAP_FILE);
                match cap {
                    Some(r) => tokio::fs::write(&path, r.as_str()).await?,
                    None => {
                        let _ = tokio::fs::remove_file(&path).await;
                    }
                }
                self.0.state.lock().unwrap().agent_cap = cap;
                Ok(json!({"agentCap": cap}))
            }
            "member.role" => {
                let key = keys::parse_public(cmd["key"].as_str().context("key")?)?;
                let role = Role::parse(cmd["role"].as_str().context("role")?)?;
                let me = self.id();
                let team = {
                    let mut st = self.0.state.lock().unwrap();
                    let Some(mut team) = st.team.clone() else {
                        bail!("create or join a team first")
                    };
                    let upto = st.docs().cut_for(&key.to_string());
                    team.set_role(&self.0.key, &key, role, upto)?;
                    team.save(&self.0.cfg.disk())?;
                    st.team = Some(team.clone());
                    st.refresh_allowed(&me);
                    team
                };
                self.broadcast(PeerMsg::Team { team }, None);
                Ok(json!({"key": key.to_string(), "role": role}))
            }
            "team.handover" => {
                let key = keys::parse_public(cmd["key"].as_str().context("key")?)?;
                let me = self.id();
                let team = {
                    let mut st = self.0.state.lock().unwrap();
                    let Some(mut team) = st.team.clone() else {
                        bail!("create or join a team first")
                    };
                    team.handover(&self.0.key, &key)?;
                    team.save(&self.0.cfg.disk())?;
                    st.team = Some(team.clone());
                    st.refresh_allowed(&me);
                    team
                };
                self.broadcast(PeerMsg::Team { team }, None);
                Ok(json!({"founder": key.to_string()}))
            }
            "member.leave" => {
                let me = self.id();
                let team = {
                    let mut st = self.0.state.lock().unwrap();
                    let Some(mut team) = st.team.clone() else {
                        bail!("create or join a team first")
                    };
                    let upto = st.docs().cut_for(&me.to_string());
                    team.leave(&self.0.key, upto)?;
                    team.save(&self.0.cfg.disk())?;
                    st.team = Some(team.clone());
                    st.refresh_allowed(&me);
                    team
                };
                self.broadcast(PeerMsg::Team { team }, None);
                let node = self.clone();
                tokio::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(500)).await;
                    node.0.state.lock().unwrap().drop_strangers();
                });
                self.event(json!({"t": "removed", "peer": me.to_string()}));
                Ok(json!({"left": me.to_string()}))
            }
            "key.rotate" => {
                let me = self.id();
                let (team, new, addrs) = {
                    let mut st = self.0.state.lock().unwrap();
                    let Some(mut team) = st.team.clone() else {
                        bail!("create or join a team first")
                    };
                    if !st.roster.members.contains_key(&me) {
                        bail!("this instance is not a member of the team");
                    }
                    if st.roster.members.len() > 1 && st.peers.is_empty() {
                        bail!(
                            "no team member is online: connect to someone first, so the new key reaches the team"
                        );
                    }
                    let upto = st.docs().cut_for(&me.to_string());
                    let secret = SecretKey::from_bytes(&keys::random32());
                    let new = secret.clone();
                    team.rotate(&self.0.key, &new, upto)?;
                    if self.0.cfg.keys.is_none() || self.0.cfg.data.join("key").exists() {
                        keys::stage_next(&self.0.cfg.data, &new)?;
                    }
                    team.save(&self.0.cfg.disk())?;
                    st.team = Some(team.clone());
                    st.invites.as_mut().unwrap().revoke_all();
                    st.invites.as_ref().unwrap().save(&self.0.cfg.disk())?;
                    let addrs: Vec<&EndpointAddr> = st.addrs.values().collect();
                    (team, (new.public(), secret), serde_json::to_vec(&addrs)?)
                };
                let (new, secret) = new;
                let _ = tokio::fs::write(self.0.cfg.data.join("addrs.json"), addrs).await;
                self.broadcast(PeerMsg::Team { team }, None);
                tokio::time::sleep(Duration::from_millis(1500)).await;
                let mut reply = json!({"old": me.to_string(), "new": new.to_string(), "fingerprint": keys::fingerprint(&new), "restart": true});
                if self.0.cfg.keys.is_some() {
                    reply["nextSecret"] = json!(hex::encode(secret.to_bytes()));
                }
                Ok(reply)
            }
            "invite.revoke" => {
                let mut st = self.0.state.lock().unwrap();
                let n = st.invites.as_mut().unwrap().revoke_all();
                st.invites.as_ref().unwrap().save(&self.0.cfg.disk())?;
                Ok(json!({"revoked": n}))
            }
            "invite.inspect" => {
                let l = InviteLink::parse(cmd["link"].as_str().context("link")?)?;
                Ok(
                    json!({"team": l.team, "name": l.name, "inviter": l.addr.id.to_string(), "inviterFingerprint": keys::fingerprint(&l.addr.id),
                          "fingerprint": team_fingerprint(&l.team), "expiresAt": l.expires, "expired": l.expires < crate::team::now()}),
                )
            }
            "join" => self.join(cmd["link"].as_str().context("link")?).await,
            "share" => {
                let doc = cmd["doc"].as_str().context("doc")?;
                crate::store::check_doc_id(doc)?;
                if crate::team::is_subdoc(doc) {
                    bail!(
                        "share the workspace {}, not its comments or versions",
                        crate::store::base_doc(doc)
                    );
                }
                let (key, cert) = self.signer(
                    cmd["author"].as_str().unwrap_or_default(),
                    cmd["scope"].as_str(),
                );
                let me = self.id();
                let (team_to_send, envs, reshared) = {
                    let mut st = self.0.state.lock().unwrap();
                    if st.team.is_some() {
                        if !st.roster.members.contains_key(&me) {
                            bail!("only a team member can share workspaces");
                        }
                        if !st.roster.role(&me).is_some_and(|r| r >= Role::Editor) {
                            bail!("only an editor or admin can share workspaces");
                        }
                    }
                    let was_unshared = st.roster.is_unshared(doc);
                    let already_in_store = st.docs().is_shared(doc);
                    if already_in_store && !was_unshared {
                        bail!("workspace {doc} is already shared");
                    }
                    let team_to_send = if was_unshared {
                        if let Some(team) = st.team.as_mut() {
                            if team.set_doc_share(&self.0.key, doc, true)?.is_some() {
                                team.save(&self.0.cfg.disk())?;
                                let cloned = team.clone();
                                st.refresh_allowed(&me);
                                Some(cloned)
                            } else {
                                None
                            }
                        } else {
                            None
                        }
                    } else {
                        None
                    };
                    if already_in_store {
                        let existing = st.docs().envelopes_for_base(doc);
                        (team_to_send, existing, true)
                    } else {
                        let envs = st.docs().share(doc, &key, cert, &cmd["state"])?;
                        (team_to_send, envs, false)
                    }
                };
                if let Some(team) = team_to_send {
                    self.broadcast(PeerMsg::Team { team }, None);
                }
                if !envs.is_empty() {
                    self.broadcast(PeerMsg::Envs { envs }, None);
                }
                let status = self.status();
                self.event(json!({"t": "status", "status": status}));
                Ok(json!({"doc": doc, "reshared": reshared}))
            }
            "unshare" => {
                let doc = cmd["doc"].as_str().context("doc")?;
                crate::store::check_doc_id(doc)?;
                if crate::team::is_subdoc(doc) {
                    bail!(
                        "unshare the workspace {}, not its comments or versions",
                        crate::store::base_doc(doc)
                    );
                }
                let me = self.id();
                let team = {
                    let mut st = self.0.state.lock().unwrap();
                    if st.team.is_none() {
                        bail!("create or join a team first");
                    }
                    if !st.docs().is_shared(doc) || st.roster.is_unshared(doc) {
                        bail!("workspace {doc} is not shared");
                    }
                    let mut team = st.team.clone().unwrap();
                    team.set_doc_share(&self.0.key, doc, false)?;
                    team.save(&self.0.cfg.disk())?;
                    st.team = Some(team.clone());
                    st.refresh_allowed(&me);
                    team
                };
                self.broadcast(PeerMsg::Team { team }, None);
                let status = self.status();
                self.event(json!({"t": "status", "status": status}));
                Ok(json!({"doc": doc, "shared": false}))
            }
            "local" => {
                let doc = cmd["doc"].as_str().context("doc")?;
                let changes: Vec<Change> =
                    serde_json::from_value(cmd["changes"].clone()).context("changes")?;
                let (key, cert) = self.signer(
                    cmd["author"].as_str().unwrap_or_default(),
                    cmd["scope"].as_str(),
                );
                let envs = {
                    let mut st = self.0.state.lock().unwrap();
                    if st.roster.is_unshared(doc) || !st.docs().is_shared(doc) {
                        return Ok(json!({"shared": false}));
                    }
                    st.docs().local(doc, &key, cert, &changes)?
                };
                let seq = envs.first().map(|e| e.seq);
                if !envs.is_empty() {
                    self.broadcast(PeerMsg::Envs { envs }, None);
                }
                Ok(json!({"shared": true, "seq": seq}))
            }
            "state" => {
                let doc = cmd["doc"].as_str().context("doc")?;
                let st = self.0.state.lock().unwrap();
                if st.roster.is_unshared(doc) {
                    bail!("workspace {doc} is not shared");
                }
                st.docs
                    .as_ref()
                    .and_then(|d| d.state(doc))
                    .with_context(|| format!("workspace {doc} is not shared"))
            }
            "docs" => {
                let st = self.0.state.lock().unwrap();
                let ids: Vec<&String> = st
                    .docs
                    .as_ref()
                    .map(|d| {
                        d.docs
                            .keys()
                            .filter(|k| !crate::team::is_subdoc(k) && !st.roster.is_unshared(k))
                            .collect()
                    })
                    .unwrap_or_default();
                Ok(json!(ids))
            }
            _ => bail!("unknown command {t:?}"),
        }
    }
}

pub fn team_fingerprint(id: &str) -> String {
    let up = id.to_uppercase();
    up.as_bytes()
        .chunks(4)
        .take(4)
        .map(|c| String::from_utf8_lossy(c).to_string())
        .collect::<Vec<_>>()
        .join(" · ")
}

fn path_of(conn: &Connection) -> (&'static str, Option<u64>) {
    let paths = conn.paths();
    for p in paths.iter() {
        if p.is_selected() {
            let kind = if p.is_relay() { "relay" } else { "direct" };
            return (kind, Some(p.rtt().as_millis() as u64));
        }
    }
    ("connecting", None)
}
