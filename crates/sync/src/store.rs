use std::{
    collections::{BTreeSet, HashMap},
    fs,
    io::Write,
    path::Path,
};

use anyhow::{Context, Result, bail};
use iroh::{PublicKey, SecretKey};
use serde_json::Value;

use crate::{
    crdt::{Change, Crdt},
    envelope::{Cert, Envelope},
    keys,
    seal::{Disk, is_sealed},
    team::{CHAT_SUFFIX, PINS_SUFFIX, VERSIONS_SUFFIX, is_subdoc},
};

const DELETED: &str = "$deleted";

pub fn pins_doc(doc: &str) -> String {
    format!("{doc}{PINS_SUFFIX}")
}

pub fn chat_doc(doc: &str) -> String {
    format!("{doc}{CHAT_SUFFIX}")
}

pub fn versions_doc(doc: &str) -> String {
    format!("{doc}{VERSIONS_SUFFIX}")
}

pub fn base_doc(doc: &str) -> &str {
    doc.strip_suffix(PINS_SUFFIX)
        .or_else(|| doc.strip_suffix(CHAT_SUFFIX))
        .or_else(|| doc.strip_suffix(VERSIONS_SUFFIX))
        .unwrap_or(doc)
}

fn log_name(doc: &str) -> String {
    doc.replace('/', ".")
}

type SplitChanges = (Vec<Change>, Vec<Change>, Vec<Change>, Vec<Change>);

fn split_changes(changes: &[Change]) -> SplitChanges {
    let mut canvas = Vec::new();
    let mut pins = Vec::new();
    let mut chat = Vec::new();
    let mut versions = Vec::new();
    for c in changes {
        match c {
            Change::Pin { id, value } => pins.push(Change::Pin {
                id: id.clone(),
                value: tombstone(value),
            }),
            Change::Reply { id, value } => pins.push(Change::Reply {
                id: id.clone(),
                value: tombstone(value),
            }),
            Change::Chat { id, value } => chat.push(Change::Chat {
                id: id.clone(),
                value: tombstone(value),
            }),
            Change::Version { .. } => versions.push(c.clone()),
            other => canvas.push(other.clone()),
        }
    }
    (canvas, pins, chat, versions)
}

fn tombstone(value: &Value) -> Value {
    if value.is_null() {
        serde_json::json!({ DELETED: true })
    } else {
        value.clone()
    }
}

fn overlay(target: &mut Value, key: &str, from: serde_json::Map<String, Value>) {
    let Some(map) = target.get_mut(key).and_then(Value::as_object_mut) else {
        return;
    };
    for (id, v) in from {
        if v.get(DELETED).and_then(Value::as_bool) == Some(true) {
            map.remove(&id);
        } else {
            map.insert(id, v);
        }
    }
}

pub struct SharedDoc {
    pub crdt: Crdt,
    pub envs: Vec<Envelope>,
    pub have: HashMap<String, BTreeSet<u64>>,
}

impl SharedDoc {
    fn new() -> Self {
        SharedDoc {
            crdt: Crdt::new(),
            envs: Vec::new(),
            have: HashMap::new(),
        }
    }

    pub fn summary(&self) -> HashMap<String, u64> {
        self.have
            .iter()
            .filter_map(|(a, s)| s.last().map(|m| (a.clone(), *m)))
            .collect()
    }

    fn next_seq(&self, author: &str) -> u64 {
        self.have
            .get(author)
            .and_then(|s| s.last())
            .map_or(1, |m| m + 1)
    }
}

pub fn reseal(disk: &Disk) -> Result<usize> {
    if disk.seal.is_none() {
        return Ok(0);
    }
    let mut changed = 0;
    for name in ["team.json", "invites.json"] {
        let Ok(bytes) = fs::read(disk.path(name)) else {
            continue;
        };
        if !is_sealed(&bytes) {
            disk.write(name, &bytes)?;
            changed += 1;
        }
    }
    let Ok(entries) = fs::read_dir(disk.path("docs")) else {
        return Ok(changed);
    };
    for entry in entries {
        let path = entry?.path();
        if path.extension().and_then(|e| e.to_str()) != Some("log") {
            continue;
        }
        let text =
            fs::read_to_string(&path).with_context(|| format!("reading {}", path.display()))?;
        let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
        if lines.iter().all(|l| is_sealed(l.as_bytes())) {
            continue;
        }
        let context = log_context(&path);
        let mut out = Vec::with_capacity(text.len() * 2);
        for line in lines {
            let plain = disk.decode(&context, line.as_bytes())?;
            out.extend(disk.encode(&context, &plain));
            out.push(b'\n');
        }
        let tmp = path.with_extension("log.tmp");
        fs::write(&tmp, out)?;
        fs::rename(&tmp, &path)?;
        changed += 1;
    }
    Ok(changed)
}

fn log_context(path: &Path) -> String {
    format!(
        "docs/{}",
        path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default()
    )
}

pub struct DocStore {
    disk: Disk,
    pub docs: HashMap<String, SharedDoc>,
}

pub fn check_doc_id(id: &str) -> Result<()> {
    let id = base_doc(id);
    if id.is_empty()
        || id.len() > 128
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        bail!("invalid workspace id {id:?}");
    }
    Ok(())
}

pub fn state_changes(state: &Value) -> Vec<Change> {
    let mut out = Vec::new();
    let nodes = state["nodes"].as_object().cloned().unwrap_or_default();
    let mut seen = std::collections::HashSet::new();
    fn walk(
        ids: &[Value],
        parent: Option<&str>,
        nodes: &serde_json::Map<String, Value>,
        out: &mut Vec<Change>,
        seen: &mut std::collections::HashSet<String>,
        depth: usize,
    ) {
        const MAX_DEPTH: usize = 128;
        if depth >= MAX_DEPTH {
            return;
        }
        for id in ids.iter().filter_map(Value::as_str) {
            if !seen.insert(id.to_string()) {
                continue;
            }
            let Some(n) = nodes.get(id).and_then(Value::as_object) else {
                continue;
            };
            let mut fields = n.clone();
            fields.remove("children");
            fields.remove("parentId");
            fields.remove("id");
            out.push(Change::Create {
                id: id.to_string(),
                parent: parent.map(str::to_string),
                fields,
            });
            if let Some(kids) = n.get("children").and_then(Value::as_array) {
                walk(kids, Some(id), nodes, out, seen, depth + 1);
            }
        }
    }
    walk(
        state["rootIds"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or(&[]),
        None,
        &nodes,
        &mut out,
        &mut seen,
        0,
    );
    if let Some(t) = state["tokens"].as_object()
        && !t.is_empty()
    {
        out.push(Change::Tokens {
            mode: String::new(),
            set: t.clone(),
        });
    }
    if let Some(modes) = state["modes"].as_object() {
        for (m, t) in modes {
            if let Some(t) = t.as_object() {
                out.push(Change::Tokens {
                    mode: m.clone(),
                    set: t.clone(),
                });
            }
        }
    }
    if let Some(name) = state["name"].as_str() {
        out.push(Change::Name {
            value: name.to_string(),
        });
    }
    if let Some(meta) = state["meta"].as_object() {
        for (key, v) in meta {
            if !v.is_null() && crate::crdt::META_KEYS.contains(&key.as_str()) {
                out.push(Change::Meta {
                    key: key.clone(),
                    value: v.clone(),
                });
            }
        }
    }
    if let Some(pins) = state["pins"].as_object() {
        for (id, v) in pins {
            if !v.is_null() {
                out.push(Change::Pin {
                    id: id.clone(),
                    value: v.clone(),
                });
            }
        }
    }
    if let Some(replies) = state["replies"].as_object() {
        for (id, v) in replies {
            if !v.is_null() {
                out.push(Change::Reply {
                    id: id.clone(),
                    value: v.clone(),
                });
            }
        }
    }
    if let Some(chat) = state["chat"].as_object() {
        for (id, v) in chat {
            if !v.is_null() {
                out.push(Change::Chat {
                    id: id.clone(),
                    value: v.clone(),
                });
            }
        }
    }
    out
}

#[derive(Debug, PartialEq, Eq)]
pub enum Accepted {
    New,
    Known,
}

impl DocStore {
    pub fn open(disk: &Disk) -> Result<Self> {
        let dir = disk.path("docs");
        fs::create_dir_all(&dir)?;
        let mut docs = HashMap::new();
        for entry in fs::read_dir(&dir)? {
            let path = entry?.path();
            if path.extension().and_then(|e| e.to_str()) != Some("log") {
                continue;
            }
            let stem = path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or_default();
            let id = if let Some(base) = stem.strip_suffix(".pins") {
                pins_doc(base)
            } else if let Some(base) = stem.strip_suffix(".chat") {
                chat_doc(base)
            } else if let Some(base) = stem.strip_suffix(".versions") {
                versions_doc(base)
            } else {
                stem.to_string()
            };
            if check_doc_id(&id).is_err() {
                continue;
            }
            let mut doc = SharedDoc::new();
            let text =
                fs::read_to_string(&path).with_context(|| format!("reading {}", path.display()))?;
            let context = log_context(&path);
            for line in text.lines().filter(|l| !l.trim().is_empty()) {
                let line = disk.decode(&context, line.as_bytes())?;
                let Ok(env) = serde_json::from_slice::<Envelope>(&line) else {
                    continue;
                };
                if let Ok((blob, _)) = env.verify() {
                    let _ = doc.crdt.import(&blob);
                    doc.have
                        .entry(env.author.clone())
                        .or_default()
                        .insert(env.seq);
                    doc.envs.push(env);
                }
            }
            docs.insert(id, doc);
        }
        Ok(DocStore {
            disk: Disk {
                dir,
                seal: disk.seal.clone(),
            },
            docs,
        })
    }

    fn append(&self, env: &Envelope) -> Result<()> {
        let path = self.disk.path(&format!("{}.log", log_name(&env.doc)));
        let mut f = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)?;
        let mut line = self
            .disk
            .encode(&log_context(&path), &serde_json::to_vec(env)?);
        line.push(b'\n');
        f.write_all(&line)?;
        Ok(())
    }

    pub fn is_shared(&self, doc: &str) -> bool {
        self.docs.contains_key(base_doc(doc))
    }

    pub fn state(&self, doc: &str) -> Option<Value> {
        let base = base_doc(doc);
        let mut state = self.docs.get(base)?.crdt.materialize();
        if let Some(p) = self.docs.get(&pins_doc(base)) {
            let (pins, replies) = p.crdt.pin_maps();
            overlay(&mut state, "pins", pins);
            overlay(&mut state, "replies", replies);
        }
        if let Some(c) = self.docs.get(&chat_doc(base)) {
            overlay(&mut state, "chat", c.crdt.chat_map());
        }
        if let Some(v) = self.docs.get(&versions_doc(base))
            && let Some(map) = state.as_object_mut()
        {
            map.insert("versions".into(), Value::Object(v.crdt.version_map()));
        }
        Some(state)
    }

    pub fn local(
        &mut self,
        doc: &str,
        author: &SecretKey,
        cert: Option<Cert>,
        changes: &[Change],
    ) -> Result<Vec<Envelope>> {
        check_doc_id(doc)?;
        let base = base_doc(doc).to_string();
        if !self.docs.contains_key(&base) {
            bail!("workspace {base} is not shared with the team");
        }
        let (canvas, pins, chat, versions) = split_changes(changes);
        let mut out = Vec::new();
        if !canvas.is_empty()
            && let Some(env) = self.local_one(&base, author, cert.clone(), &canvas)?
        {
            out.push(env);
        }
        if !pins.is_empty() {
            let p = pins_doc(&base);
            self.docs.entry(p.clone()).or_insert_with(SharedDoc::new);
            if let Some(env) = self.local_one(&p, author, cert.clone(), &pins)? {
                out.push(env);
            }
        }
        if !chat.is_empty() {
            let c = chat_doc(&base);
            self.docs.entry(c.clone()).or_insert_with(SharedDoc::new);
            if let Some(env) = self.local_one(&c, author, cert.clone(), &chat)? {
                out.push(env);
            }
        }
        if !versions.is_empty() {
            let v = versions_doc(&base);
            self.docs.entry(v.clone()).or_insert_with(SharedDoc::new);
            if let Some(env) = self.local_one(&v, author, cert, &versions)? {
                out.push(env);
            }
        }
        Ok(out)
    }

    fn local_one(
        &mut self,
        doc: &str,
        author: &SecretKey,
        cert: Option<Cert>,
        changes: &[Change],
    ) -> Result<Option<Envelope>> {
        let shared = self
            .docs
            .get(doc)
            .with_context(|| format!("workspace {doc} is not shared with the team"))?;
        let a = author.public().to_string();
        let seq = shared.next_seq(&a);
        let Some(blob) = shared
            .crdt
            .apply_local(keys::peer_id(&author.public()), changes)?
        else {
            return Ok(None);
        };
        let env = Envelope::sign(doc, author, seq, &blob, cert);
        self.append(&env)?;
        let shared = self.docs.get_mut(doc).unwrap();
        shared.have.entry(a).or_default().insert(seq);
        shared.envs.push(env.clone());
        Ok(Some(env))
    }

    pub fn share(
        &mut self,
        doc: &str,
        author: &SecretKey,
        cert: Option<Cert>,
        state: &Value,
    ) -> Result<Vec<Envelope>> {
        check_doc_id(doc)?;
        if is_subdoc(doc) {
            bail!(
                "share the workspace {}, not its comments or versions",
                base_doc(doc)
            );
        }
        if self.docs.contains_key(doc) {
            bail!("workspace {doc} is already shared");
        }
        self.docs.insert(doc.to_string(), SharedDoc::new());
        match self.local(doc, author, cert, &state_changes(state)) {
            Ok(envs) if envs.iter().any(|e| e.doc == doc) => Ok(envs),
            Ok(_) => {
                self.docs.remove(doc);
                self.docs.remove(&pins_doc(doc));
                self.docs.remove(&chat_doc(doc));
                self.docs.remove(&versions_doc(doc));
                bail!("nothing to share")
            }
            Err(e) => {
                self.docs.remove(doc);
                self.docs.remove(&pins_doc(doc));
                self.docs.remove(&chat_doc(doc));
                self.docs.remove(&versions_doc(doc));
                Err(e)
            }
        }
    }

    pub fn accept(
        &mut self,
        env: &Envelope,
        allowed: impl Fn(&PublicKey, &Envelope) -> bool,
    ) -> Result<Accepted> {
        check_doc_id(&env.doc)?;
        if self
            .docs
            .get(&env.doc)
            .and_then(|d| d.have.get(&env.author))
            .is_some_and(|s| s.contains(&env.seq))
        {
            return Ok(Accepted::Known);
        }
        let (blob, member) = env.verify()?;
        if !allowed(&member, env) {
            bail!(
                "{} may not write {}: not a team member, or its role does not allow it",
                member.fmt_short(),
                env.doc
            );
        }
        let shared = self
            .docs
            .entry(env.doc.clone())
            .or_insert_with(SharedDoc::new);
        shared.crdt.import(&blob)?;
        shared
            .have
            .entry(env.author.clone())
            .or_default()
            .insert(env.seq);
        shared.envs.push(env.clone());
        self.append(env)?;
        Ok(Accepted::New)
    }

    pub fn missing_for(&self, have: &HashMap<String, HashMap<String, u64>>) -> Vec<Envelope> {
        let mut out = Vec::new();
        for (id, doc) in &self.docs {
            let theirs = have.get(id);
            for env in &doc.envs {
                let max = theirs
                    .and_then(|t| t.get(&env.author))
                    .copied()
                    .unwrap_or(0);
                if env.seq > max {
                    out.push(env.clone());
                }
            }
        }
        out
    }

    pub fn cut_for(&self, member: &str) -> crate::team::Upto {
        let mut out = crate::team::Upto::new();
        for (id, doc) in &self.docs {
            for env in &doc.envs {
                let m = env
                    .cert
                    .as_ref()
                    .map_or(env.author.as_str(), |c| c.member.as_str());
                if m == member {
                    let max = out
                        .entry(id.clone())
                        .or_default()
                        .entry(env.author.clone())
                        .or_insert(0);
                    *max = (*max).max(env.seq);
                }
            }
        }
        out
    }

    pub fn summary(&self) -> HashMap<String, HashMap<String, u64>> {
        self.docs
            .iter()
            .map(|(id, d)| (id.clone(), d.summary()))
            .collect()
    }

    pub fn envelopes_for_base(&self, doc: &str) -> Vec<Envelope> {
        let base = base_doc(doc);
        let mut out = Vec::new();
        for (id, shared) in &self.docs {
            if base_doc(id) == base {
                out.extend(shared.envs.iter().cloned());
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn share_local_reload_and_catch_up() {
        let dir = tempfile::tempdir().unwrap();
        let ana = SecretKey::from_bytes(&[1; 32]);
        let mut s = DocStore::open(&Disk::plain(dir.path())).unwrap();
        let state = json!({"name": "D", "rootIds": ["f"], "nodes": {"f": {"type": "frame", "name": "F", "children": ["r"], "parentId": null},
                           "r": {"type": "rect", "name": "R", "parentId": "f"}}, "tokens": {"a": 1}, "modes": {}});
        s.share("d1", &ana, None, &state).unwrap();
        s.local(
            "d1",
            &ana,
            None,
            &[Change::Set {
                id: "r".into(),
                fields: serde_json::from_value(json!({"fill": "#fff"})).unwrap(),
            }],
        )
        .unwrap();
        let m = s.docs["d1"].crdt.materialize();
        assert_eq!(m["nodes"]["f"]["children"], json!(["r"]));
        assert_eq!(m["nodes"]["r"]["fill"], json!("#fff"));

        let s2 = DocStore::open(&Disk::plain(dir.path())).unwrap();
        assert_eq!(s2.docs["d1"].crdt.materialize(), m);

        let mut have = HashMap::new();
        assert_eq!(s2.missing_for(&have).len(), 2);
        have.insert(
            "d1".to_string(),
            HashMap::from([(ana.public().to_string(), 1)]),
        );
        assert_eq!(
            s2.missing_for(&have)
                .iter()
                .map(|e| e.seq)
                .collect::<Vec<_>>(),
            vec![2]
        );

        let dir2 = tempfile::tempdir().unwrap();
        let mut other = DocStore::open(&Disk::plain(dir2.path())).unwrap();
        for env in s2.missing_for(&HashMap::new()) {
            assert_eq!(other.accept(&env, |_, _| true).unwrap(), Accepted::New);
            assert_eq!(other.accept(&env, |_, _| true).unwrap(), Accepted::Known);
        }
        assert_eq!(other.docs["d1"].crdt.materialize(), m);
    }

    #[test]
    fn strangers_envelopes_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        let eve = SecretKey::from_bytes(&[6; 32]);
        let mut a = DocStore::open(&Disk::plain(dir.path())).unwrap();
        let env = a
            .share(
                "d",
                &eve,
                None,
                &json!({"name": "x", "rootIds": [], "nodes": {}}),
            )
            .unwrap();
        let dir2 = tempfile::tempdir().unwrap();
        let mut b = DocStore::open(&Disk::plain(dir2.path())).unwrap();
        assert!(b.accept(&env[0], |_, _| false).is_err());
        assert!(!b.is_shared("d"));
    }

    #[test]
    fn pins_live_in_their_own_document() {
        let dir = tempfile::tempdir().unwrap();
        let ana = SecretKey::from_bytes(&[1; 32]);
        let mut s = DocStore::open(&Disk::plain(dir.path())).unwrap();
        let state = json!({"name": "D", "rootIds": [], "nodes": {},
                           "pins": {"p1": {"text": "maior"}}, "replies": {}});
        let envs = s.share("d1", &ana, None, &state).unwrap();
        assert_eq!(
            envs.iter().map(|e| e.doc.as_str()).collect::<Vec<_>>(),
            vec!["d1", "d1/pins"]
        );
        assert!(s.docs["d1"].crdt.pin_maps().0.is_empty());
        let envs = s
            .local(
                "d1",
                &ana,
                None,
                &[
                    Change::Pin {
                        id: "p2".into(),
                        value: json!({"text": "cor"}),
                    },
                    Change::Pin {
                        id: "p1".into(),
                        value: Value::Null,
                    },
                ],
            )
            .unwrap();
        assert_eq!(envs.len(), 1);
        assert_eq!(envs[0].doc, "d1/pins");
        let m = s.state("d1").unwrap();
        assert_eq!(m["pins"], json!({"p2": {"text": "cor"}}));
        let s2 = DocStore::open(&Disk::plain(dir.path())).unwrap();
        assert_eq!(s2.state("d1").unwrap(), m);
        assert!(s2.is_shared("d1") && s2.is_shared("d1/pins"));
        assert!(check_doc_id("d1/pins").is_ok());
        assert!(check_doc_id("d1/other").is_err());
        assert!(s.share("d2/pins", &ana, None, &state).is_err());
    }

    #[test]
    fn versions_live_in_their_own_document_and_only_editors_write_them() {
        let dir = tempfile::tempdir().unwrap();
        let ana = SecretKey::from_bytes(&[1; 32]);
        let mut s = DocStore::open(&Disk::plain(dir.path())).unwrap();
        let state =
            json!({"name": "Marca", "meta": {"kind": "library"}, "rootIds": [], "nodes": {}});
        s.share("lib1", &ana, None, &state).unwrap();
        let v1 =
            json!({"version": 1, "fingerprint": "f1", "createdAt": 10, "snapshot": {"nodes": {}}});
        let envs = s
            .local(
                "lib1",
                &ana,
                None,
                &[Change::Version {
                    key: "f1@10".into(),
                    value: v1.clone(),
                }],
            )
            .unwrap();
        assert_eq!(envs.len(), 1);
        assert_eq!(envs[0].doc, "lib1/versions");
        assert_eq!(s.state("lib1").unwrap()["versions"], json!({"f1@10": v1}));
        assert!(
            s.local(
                "lib1",
                &ana,
                None,
                &[Change::Version {
                    key: "f1@10".into(),
                    value: Value::Null,
                }],
            )
            .is_err()
        );
        let s2 = DocStore::open(&Disk::plain(dir.path())).unwrap();
        assert_eq!(
            s2.state("lib1").unwrap()["versions"]["f1@10"]["version"],
            json!(1)
        );
        assert!(check_doc_id("lib1/versions").is_ok());
        assert!(s.share("lib2/versions", &ana, None, &state).is_err());
        assert!(crate::team::Role::Editor.writes("lib1/versions"));
        assert!(!crate::team::Role::Commenter.writes("lib1/versions"));
        assert!(!crate::team::Role::Viewer.writes("lib1/versions"));
    }

    #[test]
    fn older_pins_in_the_canvas_document_still_show_until_changed() {
        let dir = tempfile::tempdir().unwrap();
        let ana = SecretKey::from_bytes(&[1; 32]);
        let mut s = DocStore::open(&Disk::plain(dir.path())).unwrap();
        s.share(
            "d1",
            &ana,
            None,
            &json!({"name": "D", "rootIds": [], "nodes": {}}),
        )
        .unwrap();
        s.docs["d1"]
            .crdt
            .apply_local(
                keys::peer_id(&ana.public()),
                &[Change::Pin {
                    id: "old".into(),
                    value: json!({"text": "antigo"}),
                }],
            )
            .unwrap();
        assert_eq!(s.state("d1").unwrap()["pins"]["old"]["text"], "antigo");
        s.local(
            "d1",
            &ana,
            None,
            &[Change::Pin {
                id: "old".into(),
                value: Value::Null,
            }],
        )
        .unwrap();
        assert!(s.state("d1").unwrap()["pins"].get("old").is_none());
    }

    #[test]
    fn chat_travels_in_its_own_subdoc_and_respects_roles() {
        let dir = tempfile::tempdir().unwrap();
        let ana = SecretKey::from_bytes(&[1; 32]);
        let carla = SecretKey::from_bytes(&[2; 32]);
        let dani = SecretKey::from_bytes(&[3; 32]);
        let mut s = DocStore::open(&Disk::plain(dir.path())).unwrap();
        let state = json!({"name": "D", "rootIds": [], "nodes": {}});
        s.share("d1", &ana, None, &state).unwrap();
        let msg = json!({"author": "user", "to": "", "text": "Alinhar o cabeçalho", "nodeIds": ["login"], "createdAt": 1700000000000_i64});
        let envs = s
            .local(
                "d1",
                &carla,
                None,
                &[Change::Chat {
                    id: "c1".into(),
                    value: msg.clone(),
                }],
            )
            .unwrap();
        assert_eq!(envs.len(), 1);
        assert_eq!(envs[0].doc, "d1/chat");
        assert_eq!(s.state("d1").unwrap()["chat"]["c1"], msg);

        let s2 = DocStore::open(&Disk::plain(dir.path())).unwrap();
        assert_eq!(
            s2.state("d1").unwrap()["chat"]["c1"]["text"],
            "Alinhar o cabeçalho"
        );
        assert!(check_doc_id("d1/chat").is_ok());
        assert!(s.share("d2/chat", &ana, None, &state).is_err());

        assert!(crate::team::Role::Admin.writes("d1/chat"));
        assert!(crate::team::Role::Editor.writes("d1/chat"));
        assert!(crate::team::Role::Commenter.writes("d1/chat"));
        assert!(!crate::team::Role::Viewer.writes("d1/chat"));

        // Receiving peer enforces role on signed chat envelopes.
        let rx_dir = tempfile::tempdir().unwrap();
        let mut rx = DocStore::open(&Disk::plain(rx_dir.path())).unwrap();
        assert!(
            rx.accept(&envs[0], |_, e| crate::team::Role::Commenter.writes(&e.doc))
                .is_ok()
        );
        let viewer_envs = s
            .local(
                "d1",
                &dani,
                None,
                &[Change::Chat {
                    id: "c2".into(),
                    value: json!({"author": "user", "to": "", "text": "bloqueado", "createdAt": 1700000001000_i64}),
                }],
            )
            .unwrap();
        assert!(
            rx.accept(&viewer_envs[0], |_, e| crate::team::Role::Viewer
                .writes(&e.doc))
                .is_err()
        );
    }
}
