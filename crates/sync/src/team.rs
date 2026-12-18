use std::{
    collections::{BTreeMap, HashMap, HashSet},
    time::{SystemTime, UNIX_EPOCH},
};

use anyhow::{Context, Result, anyhow, bail};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64URL};
use iroh::{EndpointAddr, PublicKey, SecretKey};
use serde::{Deserialize, Serialize};

use crate::{keys, seal::Disk};

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Viewer,
    Commenter,
    Editor,
    Admin,
}

impl Role {
    pub fn as_str(self) -> &'static str {
        match self {
            Role::Viewer => "viewer",
            Role::Commenter => "commenter",
            Role::Editor => "editor",
            Role::Admin => "admin",
        }
    }

    pub fn parse(s: &str) -> Result<Self> {
        match s {
            "viewer" => Ok(Role::Viewer),
            "commenter" => Ok(Role::Commenter),
            "editor" => Ok(Role::Editor),
            "admin" => Ok(Role::Admin),
            _ => bail!("unknown role {s:?}: use admin, editor, commenter or viewer"),
        }
    }

    pub fn writes(self, doc: &str) -> bool {
        match self {
            Role::Admin | Role::Editor => true,
            Role::Commenter => doc.ends_with(PINS_SUFFIX) || doc.ends_with(CHAT_SUFFIX),
            Role::Viewer => false,
        }
    }
}

pub const PINS_SUFFIX: &str = "/pins";

pub const CHAT_SUFFIX: &str = "/chat";

pub const VERSIONS_SUFFIX: &str = "/versions";

pub fn is_subdoc(doc: &str) -> bool {
    doc.ends_with(PINS_SUFFIX) || doc.ends_with(CHAT_SUFFIX) || doc.ends_with(VERSIONS_SUFFIX)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemberEntry {
    pub key: String,
    pub name: String,
    pub added_by: String,
    pub at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<Role>,
    pub sig: String,
}

pub type Upto = BTreeMap<String, BTreeMap<String, u64>>;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Removal {
    pub key: String,
    pub by: String,
    pub at: u64,
    #[serde(default)]
    pub upto: Upto,
    pub sig: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rotation {
    pub old: String,
    pub new: String,
    pub at: u64,
    #[serde(default)]
    pub upto: Upto,
    pub sig_old: String,
    pub sig_new: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoleGrant {
    pub key: String,
    pub role: Role,
    pub by: String,
    pub at: u64,
    #[serde(default)]
    pub upto: Upto,
    pub sig: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Handover {
    pub from: String,
    pub to: String,
    pub at: u64,
    pub sig: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RolesSince {
    pub by: String,
    pub at: u64,
    pub sig: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocShare {
    pub doc: String,
    pub shared: bool,
    pub by: String,
    pub at: u64,
    pub sig: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NameChange {
    pub key: String,
    pub name: String,
    pub at: u64,
    pub sig: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TeamFile {
    pub id: String,
    pub name: String,
    pub founder: String,
    pub nonce: String,
    pub members: Vec<MemberEntry>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub removals: Vec<Removal>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rotations: Vec<Rotation>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub roles: Vec<RoleGrant>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub handovers: Vec<Handover>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub shares: Vec<DocShare>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub renames: Vec<NameChange>,
    #[serde(
        default,
        rename = "rolesSince",
        skip_serializing_if = "Option::is_none"
    )]
    pub roles_since: Option<Box<RolesSince>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Left {
    Removed(Removal),
    Rotated(Rotation),
}

impl Left {
    pub fn at(&self) -> u64 {
        match self {
            Left::Removed(r) => r.at,
            Left::Rotated(r) => r.at,
        }
    }
    pub fn upto(&self) -> &Upto {
        match self {
            Left::Removed(r) => &r.upto,
            Left::Rotated(r) => &r.upto,
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct Roster {
    pub members: HashMap<PublicKey, MemberEntry>,
    pub left: HashMap<PublicKey, (MemberEntry, Left)>,
    pub founders: Vec<PublicKey>,
    pub roles: HashMap<PublicKey, Role>,
    pub unshared: HashSet<String>,
    pub names: HashMap<PublicKey, String>,
    history: HashMap<PublicKey, Vec<(Role, Upto)>>,
}

impl Roster {
    pub fn is_unshared(&self, doc: &str) -> bool {
        self.unshared.contains(crate::store::base_doc(doc))
    }

    pub fn founder(&self) -> Option<&PublicKey> {
        self.founders.last()
    }

    pub fn name(&self, key: &PublicKey) -> Option<&str> {
        self.names.get(key).map(String::as_str)
    }

    pub fn role(&self, key: &PublicKey) -> Option<Role> {
        if self.members.contains_key(key) || self.left.contains_key(key) {
            self.roles.get(key).copied()
        } else {
            None
        }
    }

    pub fn is_admin(&self, key: &PublicKey) -> bool {
        self.members.contains_key(key) && self.role(key) == Some(Role::Admin)
    }

    fn role_for(&self, member: &PublicKey, doc: &str, author: &str, seq: u64) -> Option<Role> {
        let mut role = self.role(member)?;
        if let Some(steps) = self.history.get(member) {
            for (before, upto) in steps.iter().rev() {
                match upto.get(doc).and_then(|a| a.get(author)) {
                    Some(max) if seq <= *max => role = *before,
                    _ => break,
                }
            }
        }
        Some(role)
    }

    pub fn accepts(&self, member: &PublicKey, doc: &str, author: &str, seq: u64) -> bool {
        let inside = self.members.contains_key(member)
            || self.left.get(member).is_some_and(|(_, l)| {
                l.upto()
                    .get(doc)
                    .and_then(|a| a.get(author))
                    .is_some_and(|max| seq <= *max)
            });
        inside
            && self
                .role_for(member, doc, author, seq)
                .is_some_and(|r| r.writes(doc))
    }
}

fn team_id(founder: &str, nonce: &str) -> String {
    hex::encode(&keys::sha256(&[b"paprika-team/1", founder.as_bytes(), nonce.as_bytes()])[..16])
}

fn member_bytes(team: &str, e: &MemberEntry) -> Vec<u8> {
    let at = e.at.to_string();
    let mut parts: Vec<&[u8]> = vec![
        if e.role.is_some() {
            b"paprika-member/2".as_slice()
        } else {
            b"paprika-member/1".as_slice()
        },
        team.as_bytes(),
        e.key.as_bytes(),
        e.name.as_bytes(),
        e.added_by.as_bytes(),
        at.as_bytes(),
    ];
    if let Some(r) = e.role {
        parts.push(r.as_str().as_bytes());
    }
    parts.join(&b'\n')
}

fn upto_json(upto: &Upto) -> Vec<u8> {
    serde_json::to_vec(upto).unwrap_or_default()
}

fn removal_bytes(team: &str, key: &str, by: &str, at: u64, upto: &Upto) -> Vec<u8> {
    [
        b"paprika-remove/1".as_slice(),
        team.as_bytes(),
        key.as_bytes(),
        by.as_bytes(),
        at.to_string().as_bytes(),
        &upto_json(upto),
    ]
    .join(&b'\n')
}

fn rotation_bytes(team: &str, old: &str, new: &str, at: u64, upto: &Upto) -> Vec<u8> {
    [
        b"paprika-rotate/1".as_slice(),
        team.as_bytes(),
        old.as_bytes(),
        new.as_bytes(),
        at.to_string().as_bytes(),
        &upto_json(upto),
    ]
    .join(&b'\n')
}

fn grant_bytes(team: &str, g: &RoleGrant) -> Vec<u8> {
    [
        b"paprika-role/1".as_slice(),
        team.as_bytes(),
        g.key.as_bytes(),
        g.role.as_str().as_bytes(),
        g.by.as_bytes(),
        g.at.to_string().as_bytes(),
        &upto_json(&g.upto),
    ]
    .join(&b'\n')
}

fn handover_bytes(team: &str, from: &str, to: &str, at: u64) -> Vec<u8> {
    [
        b"paprika-handover/1".as_slice(),
        team.as_bytes(),
        from.as_bytes(),
        to.as_bytes(),
        at.to_string().as_bytes(),
    ]
    .join(&b'\n')
}

fn since_bytes(team: &str, by: &str, at: u64) -> Vec<u8> {
    [
        b"paprika-roles/1".as_slice(),
        team.as_bytes(),
        by.as_bytes(),
        at.to_string().as_bytes(),
    ]
    .join(&b'\n')
}

fn doc_share_bytes(team: &str, doc: &str, shared: bool, by: &str, at: u64) -> Vec<u8> {
    [
        b"paprika-doc-share/1".as_slice(),
        team.as_bytes(),
        doc.as_bytes(),
        if shared {
            b"1".as_slice()
        } else {
            b"0".as_slice()
        },
        by.as_bytes(),
        at.to_string().as_bytes(),
    ]
    .join(&b'\n')
}

fn rename_bytes(team: &str, key: &str, name: &str, at: u64) -> Vec<u8> {
    [
        b"paprika-rename/1".as_slice(),
        team.as_bytes(),
        key.as_bytes(),
        name.as_bytes(),
        at.to_string().as_bytes(),
    ]
    .join(&b'\n')
}

fn signed_by(by: &str, bytes: &[u8], sig: &str) -> bool {
    keys::parse_public(by).is_ok_and(|k| keys::verify(&k, bytes, sig).is_ok())
}

impl Removal {
    fn verifies(&self, team: &str) -> bool {
        signed_by(
            &self.by,
            &removal_bytes(team, &self.key, &self.by, self.at, &self.upto),
            &self.sig,
        ) && keys::parse_public(&self.key).is_ok()
    }
}

impl Rotation {
    fn verifies(&self, team: &str) -> bool {
        let bytes = rotation_bytes(team, &self.old, &self.new, self.at, &self.upto);
        let (Ok(old), Ok(new)) = (keys::parse_public(&self.old), keys::parse_public(&self.new))
        else {
            return false;
        };
        old != new
            && keys::verify(&old, &bytes, &self.sig_old).is_ok()
            && keys::verify(&new, &bytes, &self.sig_new).is_ok()
    }
}

impl RoleGrant {
    fn verifies(&self, team: &str) -> bool {
        signed_by(&self.by, &grant_bytes(team, self), &self.sig)
            && keys::parse_public(&self.key).is_ok()
    }
}

impl Handover {
    fn verifies(&self, team: &str) -> bool {
        self.from != self.to
            && signed_by(
                &self.from,
                &handover_bytes(team, &self.from, &self.to, self.at),
                &self.sig,
            )
            && keys::parse_public(&self.to).is_ok()
    }
}

impl DocShare {
    fn verifies(&self, team: &str) -> bool {
        !is_subdoc(&self.doc)
            && crate::store::check_doc_id(&self.doc).is_ok()
            && signed_by(
                &self.by,
                &doc_share_bytes(team, &self.doc, self.shared, &self.by, self.at),
                &self.sig,
            )
    }
}

impl NameChange {
    fn verifies(&self, team: &str) -> bool {
        let trimmed = self.name.trim();
        !trimmed.is_empty()
            && trimmed == self.name
            && self.name.chars().count() <= 80
            && signed_by(
                &self.key,
                &rename_bytes(team, &self.key, &self.name, self.at),
                &self.sig,
            )
    }
}

enum Event<'a> {
    Rotate(&'a Rotation),
    Handover(&'a Handover),
    Grant(&'a RoleGrant),
    Remove(&'a Removal),
}

impl Event<'_> {
    fn order(&self) -> (u64, u8, &str) {
        match self {
            Event::Rotate(x) => (x.at, 0, &x.sig_old),
            Event::Handover(x) => (x.at, 1, &x.sig),
            Event::Grant(x) => (x.at, 2, &x.sig),
            Event::Remove(x) => (x.at, 3, &x.sig),
        }
    }
}

#[derive(Default)]
struct Authority<'a> {
    chain: Vec<(String, u64)>,
    explicit: HashMap<String, Role>,
    admin_since: HashMap<String, Vec<(u64, bool)>>,
    ended: HashMap<String, u64>,
    removed: HashMap<String, &'a Removal>,
    rotated: HashMap<String, &'a Rotation>,
    grants: HashMap<String, Vec<&'a RoleGrant>>,
    inherited: HashMap<String, String>,
}

impl<'a> Authority<'a> {
    fn founder(&self) -> &str {
        &self.chain.last().unwrap().0
    }

    fn admin(&self, k: &str) -> bool {
        !self.ended.contains_key(k)
            && (self.founder() == k || self.explicit.get(k) == Some(&Role::Admin))
    }

    fn set_admin(&mut self, k: &str, at: u64, on: bool) {
        self.admin_since
            .entry(k.to_string())
            .or_default()
            .push((at, on));
    }

    fn admin_at(&self, k: &str, at: u64) -> bool {
        if self.ended.get(k).is_some_and(|end| at > *end) {
            return false;
        }
        let founder = self
            .chain
            .iter()
            .rev()
            .find(|(_, since)| *since <= at)
            .map(|(f, _)| f.as_str());
        founder == Some(k)
            || self.admin_since.get(k).is_some_and(|steps| {
                steps
                    .iter()
                    .rev()
                    .find(|(since, _)| *since <= at)
                    .is_some_and(|(_, on)| *on)
            })
    }

    fn replay(team: &'a TeamFile, founder: &str) -> Self {
        let mut a = Authority {
            chain: vec![(founder.to_string(), 0)],
            ..Default::default()
        };
        let mut events: Vec<Event> = team
            .rotations
            .iter()
            .filter(|x| x.verifies(&team.id))
            .map(Event::Rotate)
            .chain(
                team.handovers
                    .iter()
                    .filter(|x| x.verifies(&team.id))
                    .map(Event::Handover),
            )
            .chain(
                team.roles
                    .iter()
                    .filter(|x| x.verifies(&team.id))
                    .map(Event::Grant),
            )
            .chain(
                team.removals
                    .iter()
                    .filter(|x| x.verifies(&team.id))
                    .map(Event::Remove),
            )
            .collect();
        events.sort_by(|x, y| x.order().cmp(&y.order()));
        for ev in events {
            match ev {
                Event::Rotate(x) => {
                    if x.old == x.new
                        || a.ended.contains_key(&x.old)
                        || a.ended.contains_key(&x.new)
                        || a.inherited.contains_key(&x.new)
                        || a.chain.iter().any(|(k, _)| *k == x.new)
                    {
                        continue;
                    }
                    if a.founder() == x.old {
                        a.chain.push((x.new.clone(), x.at));
                    }
                    if let Some(r) = a.explicit.get(&x.old).copied() {
                        a.explicit.insert(x.new.clone(), r);
                        a.set_admin(&x.new, x.at, r == Role::Admin);
                    }
                    a.inherited.insert(x.new.clone(), x.old.clone());
                    a.ended.insert(x.old.clone(), x.at);
                    a.rotated.insert(x.old.clone(), x);
                }
                Event::Handover(x) => {
                    if a.founder() != x.from || !a.admin(&x.to) {
                        continue;
                    }
                    a.explicit.insert(x.from.clone(), Role::Admin);
                    a.set_admin(&x.from, x.at, true);
                    a.chain.push((x.to.clone(), x.at));
                }
                Event::Grant(x) => {
                    if !a.admin(&x.by) || a.founder() == x.key || a.ended.contains_key(&x.key) {
                        continue;
                    }
                    a.explicit.insert(x.key.clone(), x.role);
                    a.set_admin(&x.key, x.at, x.role == Role::Admin);
                    a.grants.entry(x.key.clone()).or_default().push(x);
                }
                Event::Remove(x) => {
                    if a.founder() == x.key || a.ended.contains_key(&x.key) {
                        continue;
                    }
                    let by_admin = a.admin(&x.by) && (x.by != x.key);
                    if !by_admin && x.by != x.key {
                        continue;
                    }
                    a.ended.insert(x.key.clone(), x.at);
                    a.removed.insert(x.key.clone(), x);
                }
            }
        }
        a
    }
}

impl TeamFile {
    pub fn create(founder: &SecretKey, team_name: &str, member_name: &str) -> Self {
        let f = founder.public().to_string();
        let nonce = hex::encode(keys::random32());
        let id = team_id(&f, &nonce);
        let mut t = TeamFile {
            id,
            name: team_name.to_string(),
            founder: f,
            nonce,
            members: vec![],
            removals: vec![],
            rotations: vec![],
            roles: vec![],
            handovers: vec![],
            shares: vec![],
            renames: vec![],
            roles_since: None,
        };
        let entry = t.sign_entry(founder, &founder.public(), member_name, None);
        t.members.push(entry);
        t.ensure_roles(founder);
        t
    }

    fn stamp(&self) -> u64 {
        let latest = self
            .members
            .iter()
            .map(|e| e.at)
            .chain(self.removals.iter().map(|x| x.at))
            .chain(self.rotations.iter().map(|x| x.at))
            .chain(self.roles.iter().map(|x| x.at))
            .chain(self.handovers.iter().map(|x| x.at))
            .chain(self.shares.iter().map(|x| x.at))
            .chain(self.renames.iter().map(|x| x.at))
            .chain(self.roles_since.iter().map(|x| x.at))
            .max()
            .map_or(0, |m| m + 1);
        now().max(latest)
    }

    fn sign_entry(
        &self,
        by: &SecretKey,
        key: &PublicKey,
        name: &str,
        role: Option<Role>,
    ) -> MemberEntry {
        let mut e = MemberEntry {
            key: key.to_string(),
            name: name.to_string(),
            added_by: by.public().to_string(),
            at: self.stamp(),
            role,
            sig: String::new(),
        };
        e.sig = hex::encode(by.sign(&member_bytes(&self.id, &e)).to_bytes());
        e
    }

    pub fn ensure_roles(&mut self, me: &SecretKey) -> bool {
        if self.roles_since.is_some() || self.roster().founder() != Some(&me.public()) {
            return false;
        }
        let (by, at) = (me.public().to_string(), self.stamp());
        let sig = hex::encode(me.sign(&since_bytes(&self.id, &by, at)).to_bytes());
        self.roles_since = Some(Box::new(RolesSince { by, at, sig }));
        true
    }

    pub fn check_id(&self) -> Result<()> {
        if team_id(&self.founder, &self.nonce) != self.id {
            bail!("team id does not match its founder");
        }
        Ok(())
    }

    pub fn members(&self) -> HashMap<PublicKey, MemberEntry> {
        self.roster().members
    }

    pub fn roster(&self) -> Roster {
        let mut r = Roster::default();
        if self.check_id().is_err() {
            return r;
        }
        let Ok(founder) = keys::parse_public(&self.founder) else {
            return r;
        };
        let auth = Authority::replay(self, &self.founder);
        r.founders = auth
            .chain
            .iter()
            .filter_map(|(k, _)| keys::parse_public(k).ok())
            .collect();
        let since = self.roles_since.as_ref().and_then(|s| {
            (auth.chain.iter().any(|(k, _)| *k == s.by)
                && signed_by(&s.by, &since_bytes(&self.id, &s.by, s.at), &s.sig))
            .then_some(s.at)
        });
        let gated = |e: &MemberEntry| e.role.is_some() || since.is_some_and(|s| e.at >= s);
        let mut valid: HashMap<PublicKey, MemberEntry> = HashMap::new();
        let active_at = |valid: &HashMap<PublicKey, MemberEntry>, k: &PublicKey, at: u64| {
            valid.contains_key(k) && auth.ended.get(&k.to_string()).is_none_or(|end| at <= *end)
        };
        loop {
            let before = valid.len();
            for e in &self.members {
                let (Ok(key), Ok(by)) =
                    (keys::parse_public(&e.key), keys::parse_public(&e.added_by))
                else {
                    continue;
                };
                if valid.contains_key(&key) || e.role == Some(Role::Admin) {
                    continue;
                }
                let signer_ok = if by == founder && e.key == self.founder {
                    true
                } else {
                    active_at(&valid, &by, e.at) && (!gated(e) || auth.admin_at(&e.added_by, e.at))
                };
                if signer_ok && keys::verify(&by, &member_bytes(&self.id, e), &e.sig).is_ok() {
                    valid.insert(key, e.clone());
                }
            }
            for x in auth.rotated.values() {
                let (Ok(old), Ok(new)) = (keys::parse_public(&x.old), keys::parse_public(&x.new))
                else {
                    continue;
                };
                if valid.contains_key(&new) {
                    continue;
                }
                if let Some(prev) = valid.get(&old).cloned() {
                    valid.insert(
                        new,
                        MemberEntry {
                            key: x.new.clone(),
                            name: prev.name.clone(),
                            added_by: x.old.clone(),
                            at: x.at,
                            role: prev.role,
                            sig: x.sig_old.clone(),
                        },
                    );
                }
            }
            if valid.len() == before {
                break;
            }
        }
        let mut renames_by: HashMap<&str, Vec<&NameChange>> = HashMap::new();
        for x in &self.renames {
            if x.verifies(&self.id) && auth.ended.get(&x.key).is_none_or(|end| x.at <= *end) {
                renames_by.entry(x.key.as_str()).or_default().push(x);
            }
        }
        let chain: HashSet<&str> = auth.chain.iter().map(|(k, _)| k.as_str()).collect();
        let mut role_timeline: HashMap<PublicKey, (Role, Vec<(u64, Role)>)> = HashMap::new();
        for (k, e) in valid {
            let ks = k.to_string();
            let role = if auth.founder() == ks
                || (chain.contains(ks.as_str()) && auth.rotated.contains_key(&ks))
            {
                Role::Admin
            } else {
                auth.explicit
                    .get(&ks)
                    .copied()
                    .unwrap_or(e.role.unwrap_or(Role::Editor))
            };
            r.roles.insert(k, role);
            let mut steps: Vec<(Role, Upto)> = Vec::new();
            let mut lineage = vec![ks.clone()];
            let mut seen = HashSet::from([ks.as_str()]);
            let mut cur = ks.as_str();
            while let Some(prev) = auth.inherited.get(cur) {
                if !seen.insert(prev.as_str()) {
                    break;
                }
                lineage.push(prev.clone());
                cur = prev.as_str();
            }
            let effective_name = lineage
                .iter()
                .flat_map(|l| renames_by.get(l.as_str()).into_iter().flatten().copied())
                .max_by(|a, b| (a.at, &a.sig).cmp(&(b.at, &b.sig)))
                .map(|x| x.name.clone())
                .unwrap_or_else(|| e.name.clone());
            r.names.insert(k, effective_name);
            let mut base = e.role.unwrap_or(Role::Editor);
            if let Some(origin) = lineage.last()
                && let Some(first) = self.members.iter().find(|m| m.key == *origin)
            {
                base = first.role.unwrap_or(Role::Editor);
            }
            let mut all: Vec<&RoleGrant> = lineage
                .iter()
                .flat_map(|l| auth.grants.get(l).into_iter().flatten().copied())
                .collect();
            all.sort_by_key(|g| g.at);
            let timeline: Vec<(u64, Role)> = all.iter().map(|g| (g.at, g.role)).collect();
            role_timeline.insert(k, (base, timeline));
            let mut current = base;
            for g in all {
                steps.push((current, g.upto.clone()));
                current = g.role;
            }
            if !steps.is_empty() {
                r.history.insert(k, steps);
            }
            let left = match (auth.removed.get(&ks), auth.rotated.get(&ks)) {
                (Some(d), Some(x)) if x.at < d.at => Some(Left::Rotated((*x).clone())),
                (Some(d), _) => Some(Left::Removed((*d).clone())),
                (None, Some(x)) => Some(Left::Rotated((*x).clone())),
                (None, None) => None,
            };
            match left {
                Some(l) => {
                    r.left.insert(k, (e, l));
                }
                None => {
                    r.members.insert(k, e);
                }
            }
        }
        let mut latest_share: HashMap<&str, &DocShare> = HashMap::new();
        for x in &self.shares {
            if !x.verifies(&self.id) {
                continue;
            }
            let Ok(by_pk) = keys::parse_public(&x.by) else {
                continue;
            };
            if auth.ended.get(&x.by).is_some_and(|end| x.at > *end) {
                continue;
            }
            let can_edit = auth.admin_at(&x.by, x.at)
                || role_timeline.get(&by_pk).is_some_and(|(base, grants)| {
                    let mut role = *base;
                    for (at, next) in grants {
                        if *at <= x.at {
                            role = *next;
                        }
                    }
                    role >= Role::Editor
                });
            if !can_edit {
                continue;
            }
            latest_share
                .entry(x.doc.as_str())
                .and_modify(|cur| {
                    if (x.at, &x.sig) > (cur.at, &cur.sig) {
                        *cur = x;
                    }
                })
                .or_insert(x);
        }
        for (doc, entry) in latest_share {
            if !entry.shared {
                r.unshared.insert(doc.to_string());
            }
        }
        r
    }

    pub fn is_member(&self, key: &PublicKey) -> bool {
        self.members().contains_key(key)
    }

    pub fn add(
        &mut self,
        by: &SecretKey,
        key: &PublicKey,
        name: &str,
        role: Role,
    ) -> Result<MemberEntry> {
        let r = self.roster();
        if !r.members.contains_key(&by.public()) {
            bail!("only a member can add members");
        }
        if !r.is_admin(&by.public()) {
            bail!("only an admin invites");
        }
        if role == Role::Admin {
            bail!("an invite cannot make an admin: invite as editor, then change the role");
        }
        if let Some(e) = r.members.get(key) {
            return Ok(e.clone());
        }
        let entry = self.sign_entry(by, key, name, Some(role));
        self.members.push(entry.clone());
        if !self.is_member(key) {
            self.members.pop();
            bail!("the new member entry did not validate");
        }
        Ok(entry)
    }

    pub fn set_role(
        &mut self,
        by: &SecretKey,
        key: &PublicKey,
        role: Role,
        upto: Upto,
    ) -> Result<RoleGrant> {
        let r = self.roster();
        if !r.is_admin(&by.public()) {
            bail!("only an admin changes roles");
        }
        if r.founder() == Some(key) {
            bail!("the founder is always an admin");
        }
        let Some(current) = r.role(key).filter(|_| r.members.contains_key(key)) else {
            bail!("{} is not a member", key.fmt_short());
        };
        let mut g = RoleGrant {
            key: key.to_string(),
            role,
            by: by.public().to_string(),
            at: self.stamp(),
            upto: if role < current { upto } else { Upto::new() },
            sig: String::new(),
        };
        g.sig = hex::encode(by.sign(&grant_bytes(&self.id, &g)).to_bytes());
        self.roles.push(g.clone());
        if self.roster().role(key) != Some(role) {
            self.roles.pop();
            bail!("the role change did not validate");
        }
        Ok(g)
    }

    pub fn handover(&mut self, from: &SecretKey, to: &PublicKey) -> Result<Handover> {
        let r = self.roster();
        if r.founder() != Some(&from.public()) {
            bail!("only the founder hands the team over");
        }
        if !r.is_admin(to) {
            bail!("hand the team over to an admin: make them admin first");
        }
        let (f, t, at) = (from.public().to_string(), to.to_string(), self.stamp());
        let sig = hex::encode(from.sign(&handover_bytes(&self.id, &f, &t, at)).to_bytes());
        let x = Handover {
            from: f,
            to: t,
            at,
            sig,
        };
        self.handovers.push(x.clone());
        if self.roster().founder() != Some(to) {
            self.handovers.pop();
            bail!("the handover did not validate");
        }
        Ok(x)
    }

    pub fn merge(&mut self, other: &TeamFile) -> Result<bool> {
        const MAX_TEAM_LOG: usize = 10_000;
        if other.id != self.id {
            bail!("another team ({})", other.id);
        }
        other.check_id()?;
        let mut changed = false;
        for e in &other.members {
            if self.members.len() >= MAX_TEAM_LOG {
                break;
            }
            if !self.members.contains(e) {
                self.members.push(e.clone());
                changed = true;
            }
        }
        for x in &other.removals {
            if self.removals.len() >= MAX_TEAM_LOG {
                break;
            }
            if !self.removals.contains(x) && x.verifies(&self.id) {
                self.removals.push(x.clone());
                changed = true;
            }
        }
        for x in &other.rotations {
            if self.rotations.len() >= MAX_TEAM_LOG {
                break;
            }
            if !self.rotations.contains(x) && x.verifies(&self.id) {
                self.rotations.push(x.clone());
                changed = true;
            }
        }
        for x in &other.roles {
            if self.roles.len() >= MAX_TEAM_LOG {
                break;
            }
            if !self.roles.contains(x) && x.verifies(&self.id) {
                self.roles.push(x.clone());
                changed = true;
            }
        }
        for x in &other.handovers {
            if self.handovers.len() >= MAX_TEAM_LOG {
                break;
            }
            if !self.handovers.contains(x) && x.verifies(&self.id) {
                self.handovers.push(x.clone());
                changed = true;
            }
        }
        for x in &other.shares {
            if self.shares.len() >= MAX_TEAM_LOG {
                break;
            }
            if !self.shares.contains(x) && x.verifies(&self.id) {
                self.shares.push(x.clone());
                changed = true;
            }
        }
        for x in &other.renames {
            if self.renames.len() >= MAX_TEAM_LOG {
                break;
            }
            if !self.renames.contains(x) && x.verifies(&self.id) {
                self.renames.push(x.clone());
                changed = true;
            }
        }
        if let Some(s) = &other.roles_since
            && signed_by(&s.by, &since_bytes(&self.id, &s.by, s.at), &s.sig)
            && self.roles_since.as_ref().is_none_or(|mine| s.at < mine.at)
        {
            self.roles_since = Some(s.clone());
            changed = true;
        }
        if changed {
            let r = self.roster();
            self.members.retain(|e| {
                keys::parse_public(&e.key).ok().is_some_and(|k| {
                    r.members.get(&k).or_else(|| r.left.get(&k).map(|(m, _)| m)) == Some(e)
                })
            });
        }
        Ok(changed)
    }

    pub fn set_doc_share(
        &mut self,
        by: &SecretKey,
        doc: &str,
        shared: bool,
    ) -> Result<Option<DocShare>> {
        crate::store::check_doc_id(doc)?;
        if is_subdoc(doc) {
            bail!(
                "change sharing on the workspace {}, not its comments or versions",
                crate::store::base_doc(doc)
            );
        }
        let key = by.public();
        let r = self.roster();
        if !r.members.contains_key(&key) {
            bail!("only a team member can change shared workspaces");
        }
        if !r.role(&key).is_some_and(|role| role >= Role::Editor) {
            bail!("only an editor or admin can change shared workspaces");
        }
        let currently_unshared = r.is_unshared(doc);
        if (!shared && currently_unshared) || (shared && !currently_unshared) {
            return Ok(None);
        }
        let (b, at) = (key.to_string(), self.stamp());
        let sig = hex::encode(
            by.sign(&doc_share_bytes(&self.id, doc, shared, &b, at))
                .to_bytes(),
        );
        let x = DocShare {
            doc: doc.to_string(),
            shared,
            by: b,
            at,
            sig,
        };
        self.shares.push(x.clone());
        Ok(Some(x))
    }

    pub fn rename(&mut self, me: &SecretKey, name: &str) -> Result<Option<NameChange>> {
        let name: String = name.trim().chars().take(80).collect();
        if name.is_empty() {
            bail!("member name cannot be empty");
        }
        let key = me.public();
        let r = self.roster();
        if !r.members.contains_key(&key) {
            bail!("only a member can change their name");
        }
        if r.name(&key) == Some(name.as_str()) {
            return Ok(None);
        }
        let (k, at) = (key.to_string(), self.stamp());
        let sig = hex::encode(me.sign(&rename_bytes(&self.id, &k, &name, at)).to_bytes());
        let x = NameChange {
            key: k,
            name,
            at,
            sig,
        };
        self.renames.push(x.clone());
        Ok(Some(x))
    }

    pub fn remove(&mut self, by: &SecretKey, key: &PublicKey, upto: Upto) -> Result<Removal> {
        let r = self.roster();
        if !r.is_admin(&by.public()) {
            bail!("only an admin removes members");
        }
        if r.founder() == Some(key) {
            bail!("the founder cannot be removed");
        }
        if !r.members.contains_key(key) {
            bail!("{} is not a member", key.fmt_short());
        }
        let (k, b, at) = (key.to_string(), by.public().to_string(), self.stamp());
        let sig = hex::encode(
            by.sign(&removal_bytes(&self.id, &k, &b, at, &upto))
                .to_bytes(),
        );
        let x = Removal {
            key: k,
            by: b,
            at,
            upto,
            sig,
        };
        self.removals.push(x.clone());
        Ok(x)
    }

    pub fn leave(&mut self, me: &SecretKey, upto: Upto) -> Result<Removal> {
        let r = self.roster();
        let key = me.public();
        if r.founder() == Some(&key) {
            bail!("the founder cannot leave the team: hand it over to another admin first");
        }
        if !r.members.contains_key(&key) {
            bail!("this instance is not a member of the team");
        }
        let (k, at) = (key.to_string(), self.stamp());
        let sig = hex::encode(
            me.sign(&removal_bytes(&self.id, &k, &k, at, &upto))
                .to_bytes(),
        );
        let x = Removal {
            key: k.clone(),
            by: k,
            at,
            upto,
            sig,
        };
        self.removals.push(x.clone());
        if self.is_member(&key) {
            self.removals.pop();
            bail!("the leave did not validate");
        }
        Ok(x)
    }

    pub fn rotate(&mut self, old: &SecretKey, new: &SecretKey, upto: Upto) -> Result<Rotation> {
        if !self.is_member(&old.public()) {
            bail!("only a member can rotate its key");
        }
        let (o, n, at) = (
            old.public().to_string(),
            new.public().to_string(),
            self.stamp(),
        );
        let bytes = rotation_bytes(&self.id, &o, &n, at, &upto);
        let x = Rotation {
            old: o,
            new: n,
            at,
            upto,
            sig_old: hex::encode(old.sign(&bytes).to_bytes()),
            sig_new: hex::encode(new.sign(&bytes).to_bytes()),
        };
        self.rotations.push(x.clone());
        if !self.is_member(&new.public()) {
            self.rotations.pop();
            bail!("the rotation did not validate");
        }
        Ok(x)
    }

    pub fn load(disk: &Disk) -> Result<Option<Self>> {
        let Some(raw) = disk.read("team.json")? else {
            return Ok(None);
        };
        let t: TeamFile = serde_json::from_slice(&raw)
            .with_context(|| format!("reading {}", disk.path("team.json").display()))?;
        t.check_id()?;
        Ok(Some(t))
    }

    pub fn save(&self, disk: &Disk) -> Result<()> {
        disk.write("team.json", &serde_json::to_vec_pretty(self)?)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Invite {
    pub hash: String,
    pub expires: u64,
    pub used: bool,
    #[serde(default = "default_invite_role")]
    pub role: Role,
}

fn default_invite_role() -> Role {
    Role::Editor
}

pub struct Invites {
    pub list: Vec<Invite>,
}

fn secret_hash(secret: &[u8]) -> String {
    hex::encode(keys::sha256(&[b"paprika-invite/1", secret]))
}

impl Invites {
    pub fn load(disk: &Disk) -> Self {
        let list = disk
            .read("invites.json")
            .ok()
            .flatten()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Invites { list }
    }

    pub fn save(&self, disk: &Disk) -> Result<()> {
        disk.write("invites.json", &serde_json::to_vec_pretty(&self.list)?)
    }

    pub fn create(&mut self, ttl_secs: u64, role: Role) -> (Vec<u8>, u64) {
        let secret = keys::random32().to_vec();
        let expires = now() + ttl_secs.clamp(60, 30 * 24 * 3600);
        self.list.retain(|i| !i.used && i.expires > now());
        self.list.push(Invite {
            hash: secret_hash(&secret),
            expires,
            used: false,
            role,
        });
        (secret, expires)
    }

    pub fn redeem(&mut self, secret: &[u8]) -> Result<Role> {
        let h = secret_hash(secret);
        let Some(inv) = self.list.iter_mut().find(|i| i.hash == h) else {
            bail!("invite revoked or unknown")
        };
        if inv.used {
            bail!("invite already used");
        }
        if inv.expires < now() {
            bail!("invite expired");
        }
        inv.used = true;
        Ok(inv.role)
    }

    pub fn revoke_all(&mut self) -> usize {
        let n = self.list.iter().filter(|i| !i.used).count();
        self.list.clear();
        n
    }

    pub fn active(&self) -> Vec<&Invite> {
        self.list
            .iter()
            .filter(|i| !i.used && i.expires >= now())
            .collect()
    }
}

#[derive(Debug, Clone)]
pub struct InviteLink {
    pub team: String,
    pub name: String,
    pub addr: EndpointAddr,
    pub secret: Vec<u8>,
    pub expires: u64,
}

impl InviteLink {
    pub fn encode(&self) -> String {
        let addr = serde_json::to_vec(&self.addr).unwrap_or_default();
        format!(
            "paprika://join/{}?n={}&a={}&s={}&e={}",
            self.team,
            B64URL.encode(self.name.as_bytes()),
            B64URL.encode(addr),
            B64URL.encode(&self.secret),
            self.expires
        )
    }

    pub fn parse(link: &str) -> Result<Self> {
        let rest = link
            .trim()
            .strip_prefix("paprika://join/")
            .ok_or_else(|| anyhow!("not a Paprika invite link (paprika://join/…)"))?;
        let (team, query) = rest
            .split_once('?')
            .ok_or_else(|| anyhow!("invite link without parameters"))?;
        let mut params: HashMap<&str, &str> = HashMap::new();
        for kv in query.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                params.insert(k, v);
            }
        }
        let get = |k: &str| {
            params
                .get(k)
                .copied()
                .ok_or_else(|| anyhow!("invite link without {k}"))
        };
        let dec = |k: &str| -> Result<Vec<u8>> {
            B64URL
                .decode(get(k)?)
                .with_context(|| format!("invite link: bad {k}"))
        };
        if team.len() != 32 || !team.chars().all(|c| c.is_ascii_hexdigit()) {
            bail!("invite link: bad team id");
        }
        Ok(InviteLink {
            team: team.to_string(),
            name: String::from_utf8(dec("n")?).context("invite link: bad name")?,
            addr: serde_json::from_slice(&dec("a")?).context("invite link: bad address")?,
            secret: dec("s")?,
            expires: get("e")?.parse().context("invite link: bad expiry")?,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(b: u8) -> SecretKey {
        SecretKey::from_bytes(&[b; 32])
    }

    #[test]
    fn membership_chains_to_the_founder() {
        let (ana, bruno, carla, eve) = (key(1), key(2), key(3), key(9));
        let mut t = TeamFile::create(&ana, "Estúdio", "Ana");
        t.add(&ana, &bruno.public(), "Bruno", Role::Editor).unwrap();
        assert_eq!(
            t.add(&bruno, &carla.public(), "Carla", Role::Editor)
                .unwrap_err()
                .to_string(),
            "only an admin invites"
        );
        t.set_role(&ana, &bruno.public(), Role::Admin, Upto::new())
            .unwrap();
        t.add(&bruno, &carla.public(), "Carla", Role::Editor)
            .unwrap();
        assert!(t.is_member(&carla.public()));
        assert!(
            t.add(&eve, &eve.public(), "Eve", Role::Editor).is_err(),
            "a stranger cannot add itself"
        );

        let mut forged = t.clone();
        forged.members.push(MemberEntry {
            key: eve.public().to_string(),
            name: "Eve".into(),
            added_by: ana.public().to_string(),
            at: 1,
            role: None,
            sig: hex::encode(eve.sign(b"x").to_bytes()),
        });
        assert!(!forged.is_member(&eve.public()));
        let mut merged = t.clone();
        merged.merge(&forged).unwrap();
        assert!(
            !merged
                .members
                .iter()
                .any(|e| e.key == eve.public().to_string())
        );
    }

    fn upto(doc: &str, author: &SecretKey, seq: u64) -> Upto {
        BTreeMap::from([(
            doc.to_string(),
            BTreeMap::from([(author.public().to_string(), seq)]),
        )])
    }

    #[test]
    fn the_founder_removes_a_member() {
        let (ana, bruno, carla) = (key(1), key(2), key(3));
        let mut t = TeamFile::create(&ana, "Estúdio", "Ana");
        t.add(&ana, &bruno.public(), "Bruno", Role::Editor).unwrap();
        t.add(&ana, &carla.public(), "Carla", Role::Editor).unwrap();
        assert_eq!(
            t.remove(&bruno, &carla.public(), Upto::new())
                .unwrap_err()
                .to_string(),
            "only an admin removes members"
        );
        assert!(t.remove(&ana, &ana.public(), Upto::new()).is_err());
        t.remove(&ana, &bruno.public(), upto("d", &bruno, 3))
            .unwrap();
        let r = t.roster();
        assert!(!r.members.contains_key(&bruno.public()));
        assert!(r.members.contains_key(&carla.public()));
        assert!(matches!(r.left[&bruno.public()].1, Left::Removed(_)));
        let b = bruno.public().to_string();
        assert!(r.accepts(&bruno.public(), "d", &b, 3));
        assert!(!r.accepts(&bruno.public(), "d", &b, 4));
        assert!(!r.accepts(&bruno.public(), "e", &b, 1));
        assert!(
            t.add(&bruno, &key(4).public(), "Dani", Role::Editor)
                .is_err()
        );

        let mut other = TeamFile {
            removals: vec![],
            ..t.clone()
        };
        assert!(other.is_member(&bruno.public()));
        other.merge(&t).unwrap();
        assert!(!other.is_member(&bruno.public()));
        let mut forged = t.clone();
        forged.removals.push(Removal {
            key: carla.public().to_string(),
            by: ana.public().to_string(),
            at: now(),
            upto: Upto::new(),
            sig: hex::encode(carla.sign(b"x").to_bytes()),
        });
        other.merge(&forged).unwrap();
        assert!(other.is_member(&carla.public()));
        assert_eq!(other.removals.len(), 1);
    }

    #[test]
    fn a_member_leaves_on_their_own() {
        let (ana, bruno) = (key(1), key(2));
        let mut t = TeamFile::create(&ana, "Estúdio", "Ana");
        t.add(&ana, &bruno.public(), "Bruno", Role::Editor).unwrap();
        assert!(
            t.leave(&ana, Upto::new())
                .unwrap_err()
                .to_string()
                .contains("founder")
        );
        let mut other = t.clone();
        t.leave(&bruno, upto("d", &bruno, 2)).unwrap();
        assert!(!t.is_member(&bruno.public()));
        assert!(t.is_member(&ana.public()));
        other.merge(&t).unwrap();
        assert!(!other.is_member(&bruno.public()));
    }

    #[test]
    fn a_member_rotates_its_key() {
        let (ana, bruno, bruno2, eve) = (key(1), key(2), key(5), key(9));
        let mut t = TeamFile::create(&ana, "Estúdio", "Ana");
        t.add(&ana, &bruno.public(), "Bruno", Role::Editor).unwrap();
        t.set_role(&ana, &bruno.public(), Role::Admin, Upto::new())
            .unwrap();
        assert!(
            t.rotate(&eve, &key(8), Upto::new()).is_err(),
            "a stranger cannot rotate"
        );
        t.rotate(&bruno, &bruno2, upto("d", &bruno, 7)).unwrap();
        let r = t.roster();
        assert_eq!(r.members[&bruno2.public()].name, "Bruno");
        assert_eq!(r.role(&bruno2.public()), Some(Role::Admin));
        assert!(!r.members.contains_key(&bruno.public()));
        assert!(r.accepts(&bruno.public(), "d", &bruno.public().to_string(), 7));
        assert!(!r.accepts(&bruno.public(), "d", &bruno.public().to_string(), 8));
        t.add(&bruno2, &key(3).public(), "Carla", Role::Editor)
            .unwrap();
        assert!(
            t.add(&bruno, &key(4).public(), "Dani", Role::Editor)
                .is_err()
        );
        let mut half = t.clone();
        let mut bad = t.rotations[0].clone();
        bad.new = eve.public().to_string();
        half.rotations = vec![bad];
        assert!(!half.is_member(&eve.public()));
    }

    #[test]
    fn the_founder_rotates_and_keeps_founding() {
        let (ana, ana2, bruno) = (key(1), key(6), key(2));
        let mut t = TeamFile::create(&ana, "Estúdio", "Ana");
        t.add(&ana, &bruno.public(), "Bruno", Role::Editor).unwrap();
        t.rotate(&ana, &ana2, Upto::new()).unwrap();
        let r = t.roster();
        assert_eq!(r.founder(), Some(&ana2.public()));
        assert!(
            t.remove(&ana, &bruno.public(), Upto::new()).is_err(),
            "the old key is retired"
        );
        t.remove(&ana2, &bruno.public(), Upto::new()).unwrap();
        assert!(!t.is_member(&bruno.public()));
        assert!(t.remove(&ana2, &ana2.public(), Upto::new()).is_err());
        let mut old = serde_json::to_value(TeamFile::create(&ana, "E", "Ana")).unwrap();
        old.as_object_mut().unwrap().remove("removals");
        let back: TeamFile = serde_json::from_value(old).unwrap();
        assert!(back.removals.is_empty() && back.is_member(&ana.public()));
    }

    #[test]
    fn roles_decide_what_each_member_writes() {
        let (ana, bruno, carla, dani) = (key(1), key(2), key(3), key(4));
        let mut t = TeamFile::create(&ana, "Estúdio", "Ana");
        assert!(t.roles_since.is_some());
        t.add(&ana, &bruno.public(), "Bruno", Role::Editor).unwrap();
        t.add(&ana, &carla.public(), "Carla", Role::Commenter)
            .unwrap();
        t.add(&ana, &dani.public(), "Dani", Role::Viewer).unwrap();
        assert!(t.add(&ana, &key(5).public(), "Eva", Role::Admin).is_err());
        let r = t.roster();
        assert_eq!(r.role(&ana.public()), Some(Role::Admin));
        let at = |k: &SecretKey, doc: &str| r.accepts(&k.public(), doc, &k.public().to_string(), 1);
        assert!(at(&bruno, "d"));
        assert!(at(&bruno, "d/chat"));
        assert!(!at(&carla, "d"));
        assert!(at(&carla, "d/pins"));
        assert!(at(&carla, "d/chat"));
        assert!(!at(&dani, "d") && !at(&dani, "d/pins") && !at(&dani, "d/chat"));
        assert!(
            t.set_role(&bruno, &carla.public(), Role::Editor, Upto::new())
                .is_err(),
            "an editor cannot change roles"
        );
        assert!(
            t.set_role(&ana, &ana.public(), Role::Viewer, Upto::new())
                .is_err()
        );
        assert!(t.remove(&bruno, &dani.public(), Upto::new()).is_err());
    }

    #[test]
    fn taking_rights_away_keeps_what_came_before_the_cut() {
        let (ana, bruno) = (key(1), key(2));
        let mut t = TeamFile::create(&ana, "Estúdio", "Ana");
        t.add(&ana, &bruno.public(), "Bruno", Role::Editor).unwrap();
        t.set_role(&ana, &bruno.public(), Role::Viewer, upto("d", &bruno, 4))
            .unwrap();
        let r = t.roster();
        let b = bruno.public().to_string();
        assert!(r.accepts(&bruno.public(), "d", &b, 4));
        assert!(!r.accepts(&bruno.public(), "d", &b, 5));
        assert!(!r.accepts(&bruno.public(), "e", &b, 1));
        t.set_role(&ana, &bruno.public(), Role::Editor, upto("d", &bruno, 9))
            .unwrap();
        assert!(
            t.roles.last().unwrap().upto.is_empty(),
            "giving rights needs no cut"
        );
        assert!(t.roster().accepts(&bruno.public(), "d", &b, 7));
    }

    #[test]
    fn admins_share_the_work_and_the_founder_hands_over() {
        let (ana, bruno, carla) = (key(1), key(2), key(3));
        let mut t = TeamFile::create(&ana, "Estúdio", "Ana");
        t.add(&ana, &bruno.public(), "Bruno", Role::Editor).unwrap();
        t.add(&ana, &carla.public(), "Carla", Role::Editor).unwrap();
        assert!(
            t.handover(&ana, &bruno.public()).is_err(),
            "only to an admin"
        );
        t.set_role(&ana, &bruno.public(), Role::Admin, Upto::new())
            .unwrap();
        t.set_role(&bruno, &carla.public(), Role::Commenter, Upto::new())
            .unwrap();
        assert!(t.leave(&ana, Upto::new()).is_err());
        assert!(t.remove(&bruno, &ana.public(), Upto::new()).is_err());
        t.handover(&ana, &bruno.public()).unwrap();
        let r = t.roster();
        assert_eq!(r.founder(), Some(&bruno.public()));
        assert_eq!(r.role(&ana.public()), Some(Role::Admin));
        assert!(
            t.set_role(&ana, &bruno.public(), Role::Editor, Upto::new())
                .is_err()
        );
        let mut other = TeamFile {
            handovers: vec![],
            ..t.clone()
        };
        t.leave(&ana, Upto::new()).unwrap();
        assert!(!t.is_member(&ana.public()));
        assert!(t.is_member(&bruno.public()));
        other.merge(&t).unwrap();
        assert_eq!(other.roster().founder(), Some(&bruno.public()));
        assert!(!other.is_member(&ana.public()));
    }

    #[test]
    fn an_old_team_keeps_its_members_and_closes_invites_after_the_upgrade() {
        let (ana, bruno, carla, dani) = (key(1), key(2), key(3), key(4));
        let mut t = TeamFile::create(&ana, "Estúdio", "Ana");
        t.roles_since = None;
        t.add(&ana, &bruno.public(), "Bruno", Role::Editor).unwrap();
        let legacy = |t: &TeamFile, by: &SecretKey, k: &SecretKey, name: &str, at: u64| {
            let mut e = MemberEntry {
                key: k.public().to_string(),
                name: name.into(),
                added_by: by.public().to_string(),
                at,
                role: None,
                sig: String::new(),
            };
            e.sig = hex::encode(by.sign(&member_bytes(&t.id, &e)).to_bytes());
            e
        };
        let e = legacy(&t, &bruno, &carla, "Carla", t.stamp());
        t.members.push(e);
        assert!(
            t.is_member(&carla.public()),
            "before the upgrade an editor's old invite counts"
        );
        assert!(!t.ensure_roles(&bruno), "only the founder upgrades");
        assert!(t.ensure_roles(&ana));
        assert!(!t.ensure_roles(&ana));
        let e = legacy(&t, &bruno, &dani, "Dani", t.stamp());
        t.members.push(e);
        let r = t.roster();
        assert!(r.members.contains_key(&carla.public()));
        assert!(!r.members.contains_key(&dani.public()));
        assert_eq!(r.role(&carla.public()), Some(Role::Editor));
    }

    #[test]
    fn a_grant_from_a_non_admin_does_not_count() {
        let (ana, bruno, carla) = (key(1), key(2), key(3));
        let mut t = TeamFile::create(&ana, "Estúdio", "Ana");
        t.add(&ana, &bruno.public(), "Bruno", Role::Editor).unwrap();
        t.add(&ana, &carla.public(), "Carla", Role::Editor).unwrap();
        let mut g = RoleGrant {
            key: carla.public().to_string(),
            role: Role::Viewer,
            by: bruno.public().to_string(),
            at: t.stamp(),
            upto: Upto::new(),
            sig: String::new(),
        };
        g.sig = hex::encode(bruno.sign(&grant_bytes(&t.id, &g)).to_bytes());
        t.roles.push(g);
        assert_eq!(t.roster().role(&carla.public()), Some(Role::Editor));
    }

    #[test]
    fn nobody_else_can_claim_a_team_id() {
        let (ana, eve) = (key(1), key(9));
        let t = TeamFile::create(&ana, "Estúdio", "Ana");
        let mut fake = TeamFile::create(&eve, "Estúdio", "Eve");
        fake.id = t.id.clone();
        assert!(fake.check_id().is_err());
        assert!(fake.members().is_empty());
    }

    #[test]
    fn a_member_renames_themselves_and_keeps_the_name_across_rotation() {
        let (ana, bruno, bruno_new, stranger) = (key(1), key(2), key(3), key(9));
        let mut t = TeamFile::create(&ana, "Estúdio", "Ana");
        t.add(&ana, &bruno.public(), "Bruno", Role::Editor).unwrap();
        let mut other = t.clone();

        assert!(t.rename(&stranger, "Intruso").is_err());
        assert!(t.rename(&bruno, "   ").is_err());
        assert!(t.rename(&bruno, "Bruno").unwrap().is_none());

        assert!(t.rename(&bruno, "Bruno Silva").unwrap().is_some());
        assert!(t.rename(&ana, "Ana Paula").unwrap().is_some());
        assert_eq!(t.roster().name(&bruno.public()), Some("Bruno Silva"));
        assert_eq!(t.roster().name(&ana.public()), Some("Ana Paula"));

        // Merging preserves both member entries and their updated names.
        assert!(other.merge(&t).unwrap());
        assert!(other.is_member(&ana.public()));
        assert!(other.is_member(&bruno.public()));
        assert_eq!(other.roster().name(&bruno.public()), Some("Bruno Silva"));
        assert_eq!(other.roster().name(&ana.public()), Some("Ana Paula"));

        // Forged rename signed by the wrong key is ignored.
        let forged_at = t.stamp();
        let forged_sig = hex::encode(
            stranger
                .sign(&rename_bytes(
                    &t.id,
                    &bruno.public().to_string(),
                    "Hackeado",
                    forged_at,
                ))
                .to_bytes(),
        );
        t.renames.push(NameChange {
            key: bruno.public().to_string(),
            name: "Hackeado".into(),
            at: forged_at,
            sig: forged_sig,
        });
        assert_eq!(t.roster().name(&bruno.public()), Some("Bruno Silva"));

        // Rotating a key inherits the latest renamed display name and still allows future renames.
        t.rotate(&bruno, &bruno_new, Upto::new()).unwrap();
        assert_eq!(t.roster().name(&bruno_new.public()), Some("Bruno Silva"));
        assert!(t.rename(&bruno_new, "Bruno S.").unwrap().is_some());
        assert_eq!(t.roster().name(&bruno_new.public()), Some("Bruno S."));
    }

    #[test]
    fn invites_are_single_use_and_expire() {
        let mut inv = Invites { list: vec![] };
        let (secret, _) = inv.create(3600, Role::Editor);
        inv.redeem(&secret).unwrap();
        assert_eq!(
            inv.redeem(&secret).unwrap_err().to_string(),
            "invite already used"
        );
        let (old, _) = inv.create(3600, Role::Editor);
        inv.list.last_mut().unwrap().expires = now() - 1;
        assert_eq!(inv.redeem(&old).unwrap_err().to_string(), "invite expired");
        let (revoked, _) = inv.create(3600, Role::Editor);
        inv.revoke_all();
        assert_eq!(
            inv.redeem(&revoked).unwrap_err().to_string(),
            "invite revoked or unknown"
        );
    }

    #[test]
    fn link_roundtrip() {
        let k = key(1);
        let l = InviteLink {
            team: "0123456789abcdef0123456789abcdef".into(),
            name: "Estúdio Norte".into(),
            addr: EndpointAddr::new(k.public()),
            secret: vec![7; 32],
            expires: 123,
        };
        let p = InviteLink::parse(&l.encode()).unwrap();
        assert_eq!(
            (p.team, p.name, p.addr, p.secret, p.expires),
            (l.team, l.name, l.addr, l.secret, l.expires)
        );
        assert!(InviteLink::parse("https://example.com").is_err());
    }

    #[test]
    fn cyclic_and_self_key_rotations_do_not_hang_roster() {
        let (ana, bruno, bruno2) = (key(1), key(2), key(3));
        let mut t = TeamFile::create(&ana, "Estúdio", "Ana");
        t.add(&ana, &bruno.public(), "Bruno", Role::Viewer).unwrap();
        // Valid rotation bruno -> bruno2
        t.rotate(&bruno, &bruno2, Upto::new()).unwrap();
        // Malicious cycle bruno2 -> bruno (signed validly by both keys)
        let make_rot = |old_sk: &SecretKey, new_sk: &SecretKey, at: u64| {
            let old = old_sk.public().to_string();
            let new = new_sk.public().to_string();
            let upto = Upto::new();
            let msg = rotation_bytes(&t.id, &old, &new, at, &upto);
            Rotation {
                old,
                new,
                at,
                upto,
                sig_old: hex::encode(old_sk.sign(&msg).to_bytes()),
                sig_new: hex::encode(new_sk.sign(&msg).to_bytes()),
            }
        };
        let back = make_rot(&bruno2, &bruno, t.stamp());
        assert!(back.verifies(&t.id));
        t.rotations.push(back);
        let self_rot = make_rot(&bruno2, &bruno2, t.stamp());
        assert!(!self_rot.verifies(&t.id));
        t.rotations.push(self_rot);

        let r = t.roster();
        assert!(r.members.contains_key(&bruno2.public()));
        assert!(!r.members.contains_key(&bruno.public()));
        assert_eq!(r.role(&bruno2.public()), Some(Role::Viewer));
    }
}
