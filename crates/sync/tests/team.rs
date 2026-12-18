mod common;

use std::time::Duration;

use common::{start, start_keyed, wait_for};
use paprika_sync::node::{Config, KeyInput, Node};
use serde_json::{Value, json};

fn members(n: &Node) -> Vec<String> {
    let mut v: Vec<String> = n.status()["team"]["members"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["name"].as_str().unwrap().to_string())
        .collect();
    v.sort();
    v
}

#[tokio::test]
async fn invite_join_and_sync() {
    let (da, db, dc) = (
        tempfile::tempdir().unwrap(),
        tempfile::tempdir().unwrap(),
        tempfile::tempdir().unwrap(),
    );
    let (a, mut ea) = start(da.path(), "Ana").await;
    let (b, mut eb) = start(db.path(), "Bruno").await;
    let (c, mut ec) = start(dc.path(), "Carla").await;

    a.command(&json!({"t": "team.create", "name": "Estúdio Norte"}))
        .await
        .unwrap();
    let inv = a
        .command(&json!({"t": "invite.create", "ttlSecs": 600}))
        .await
        .unwrap();
    let link = inv["link"].as_str().unwrap().to_string();
    let peek = b
        .command(&json!({"t": "invite.inspect", "link": link}))
        .await
        .unwrap();
    assert_eq!(peek["name"], "Estúdio Norte");
    assert_eq!(peek["expired"], false);

    b.command(&json!({"t": "join", "link": link}))
        .await
        .unwrap();
    wait_for(&mut ea, |v| v["t"] == "joined" && v["name"] == "Bruno").await;
    assert_eq!(members(&a), vec!["Ana", "Bruno"]);
    assert_eq!(members(&b), vec!["Ana", "Bruno"]);
    wait_for(&mut eb, |v| v["t"] == "peer" && v["state"] == "connected").await;

    let err = c
        .command(&json!({"t": "join", "link": link}))
        .await
        .unwrap_err();
    assert!(err.to_string().contains("already used"), "{err}");
    wait_for(&mut ea, |v| v["t"] == "rejected").await;

    let err = b
        .command(&json!({"t": "invite.create", "ttlSecs": 600}))
        .await
        .unwrap_err();
    assert_eq!(err.to_string(), "only an admin invites");
    assert_eq!(b.status()["team"]["role"], "editor");
    a.command(&json!({"t": "member.role", "key": b.id().to_string(), "role": "admin"}))
        .await
        .unwrap();
    until("Bruno is admin", || b.status()["team"]["role"] == "admin").await;
    let link2 = b
        .command(&json!({"t": "invite.create", "ttlSecs": 600}))
        .await
        .unwrap()["link"]
        .as_str()
        .unwrap()
        .to_string();
    c.command(&json!({"t": "join", "link": link2}))
        .await
        .unwrap();
    for _ in 0..100 {
        if members(&a).len() == 3 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(members(&a), vec!["Ana", "Bruno", "Carla"]);

    a.command(&json!({"t": "share", "doc": "w1", "author": "user", "state": {"name": "W", "rootIds": [], "nodes": {}}})).await.unwrap();
    let r = wait_for(&mut ec, |v| v["t"] == "remote" && v["doc"] == "w1").await;
    assert_eq!(r["state"]["name"], "W");

    let link3 = a
        .command(&json!({"t": "invite.create", "ttlSecs": 600}))
        .await
        .unwrap()["link"]
        .as_str()
        .unwrap()
        .to_string();
    a.command(&json!({"t": "invite.revoke"})).await.unwrap();
    let (dd, _) = (tempfile::tempdir().unwrap(), ());
    let (d, _ed) = start(dd.path(), "Davi").await;
    let err = d
        .command(&json!({"t": "join", "link": link3}))
        .await
        .unwrap_err();
    assert!(err.to_string().contains("revoked"), "{err}");
}

#[tokio::test]
async fn expired_links_are_refused_before_dialing() {
    let (da, db) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (a, _ea) = start(da.path(), "Ana").await;
    let (b, _eb) = start(db.path(), "Bruno").await;
    a.command(&json!({"t": "team.create", "name": "T"}))
        .await
        .unwrap();
    let link = a
        .command(&json!({"t": "invite.create", "ttlSecs": 600}))
        .await
        .unwrap()["link"]
        .as_str()
        .unwrap()
        .to_string();
    let (head, _) = link.rsplit_once("&e=").unwrap();
    let err = b
        .command(&json!({"t": "join", "link": format!("{head}&e=1")}))
        .await
        .unwrap_err();
    assert_eq!(err.to_string(), "invite expired");
}

#[tokio::test]
async fn non_members_cannot_sync_with_a_team() {
    let (da, de) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (a, mut ea) = start(da.path(), "Ana").await;
    let (e, _ee) = start(de.path(), "Eve").await;
    a.command(&json!({"t": "team.create", "name": "T"}))
        .await
        .unwrap();
    let _ = e.command(&json!({"t": "peer.add", "addr": a.addr()})).await;
    let r = wait_for(&mut ea, |v| v["t"] == "rejected").await;
    assert_eq!(r["reason"], "not a team member");
}

async fn invite(by: &Node, who: &Node) {
    let link = by
        .command(&json!({"t": "invite.create", "ttlSecs": 600}))
        .await
        .unwrap()["link"]
        .as_str()
        .unwrap()
        .to_string();
    who.command(&json!({"t": "join", "link": link}))
        .await
        .unwrap();
}

async fn until(what: &str, cond: impl Fn() -> bool) {
    for _ in 0..200 {
        if cond() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("timed out: {what}");
}

fn text(n: &Node) -> Value {
    tokio::task::block_in_place(|| {
        tokio::runtime::Handle::current()
            .block_on(n.command(&json!({"t": "state", "doc": "w1"})))
            .map(|s| s["nodes"]["t"]["text"].clone())
            .unwrap_or(Value::Null)
    })
}

fn set_text(v: &str) -> Value {
    json!({"t": "local", "doc": "w1", "author": "user", "changes": [{"k": "set", "id": "t", "fields": {"text": v}}]})
}

fn doc() -> Value {
    json!({"name": "W", "rootIds": ["t"], "nodes": {"t": {"type": "text", "name": "T", "text": "Oi", "parentId": null}}})
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_founder_removes_a_member() {
    let dirs: Vec<_> = (0..4).map(|_| tempfile::tempdir().unwrap()).collect();
    let (a, _ea) = start(dirs[0].path(), "Ana").await;
    let (b, _eb) = start(dirs[1].path(), "Bruno").await;
    let (c, _ec) = start(dirs[2].path(), "Carla").await;
    a.command(&json!({"t": "team.create", "name": "T"}))
        .await
        .unwrap();
    invite(&a, &b).await;
    invite(&a, &c).await;
    a.command(&json!({"t": "share", "doc": "w1", "author": "user", "state": doc()}))
        .await
        .unwrap();
    until("C has the workspace", || text(&c) == "Oi").await;
    b.command(&set_text("de Bruno")).await.unwrap();
    until("A and C get Bruno's edit", || {
        text(&a) == "de Bruno" && text(&c) == "de Bruno"
    })
    .await;

    let err = c
        .command(&json!({"t": "member.remove", "key": b.id().to_string()}))
        .await
        .unwrap_err();
    assert!(err.to_string().contains("only an admin"), "{err}");
    a.command(&json!({"t": "member.remove", "key": b.id().to_string()}))
        .await
        .unwrap();
    assert_eq!(members(&a), vec!["Ana", "Carla"]);
    until("C learns Bruno left", || {
        members(&c) == vec!["Ana", "Carla"]
    })
    .await;
    until("B knows it was removed", || {
        b.status()["team"]["member"] == false
    })
    .await;
    let removed = &a.status()["team"]["removed"];
    assert_eq!(removed[0]["name"], "Bruno");
    assert_eq!(a.status()["team"]["canRemove"], true);
    assert_eq!(c.status()["team"]["canRemove"], false);

    b.command(&set_text("depois")).await.unwrap();
    tokio::time::sleep(Duration::from_secs(2)).await;
    assert_eq!(text(&a), "de Bruno");
    assert_eq!(text(&c), "de Bruno");

    let (d, _ed) = start(dirs[3].path(), "Davi").await;
    invite(&a, &d).await;
    until("D replays the history", || text(&d) == "de Bruno").await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_member_rotates_its_key_and_keeps_syncing() {
    let (da, dc) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (a, _ea) = start(da.path(), "Ana").await;
    let (c, mut ec) = start(dc.path(), "Carla").await;
    a.command(&json!({"t": "team.create", "name": "T"}))
        .await
        .unwrap();
    invite(&a, &c).await;
    a.command(&json!({"t": "share", "doc": "w1", "author": "user", "state": doc()}))
        .await
        .unwrap();
    until("C has the workspace", || text(&c) == "Oi").await;
    wait_for(&mut ec, |v| v["t"] == "peer" && v["state"] == "connected").await;
    c.command(&set_text("chave velha")).await.unwrap();
    until("A gets it", || text(&a) == "chave velha").await;

    let old = c.id();
    let r = c.command(&json!({"t": "key.rotate"})).await.unwrap();
    assert_eq!(r["restart"], true);
    until("A sees the new key", || {
        a.status()["team"]["members"]
            .as_array()
            .unwrap()
            .iter()
            .any(|m| m["key"] == r["new"] && m["name"] == "Carla" && m["rotated"] == true)
    })
    .await;
    c.shutdown().await;
    drop(c);
    let (c, _ec) = start(dc.path(), "Carla").await;
    assert_ne!(c.id(), old);
    assert_eq!(c.id().to_string(), r["new"]);
    assert_eq!(
        text(&c),
        "chave velha",
        "the log signed by the old key still loads"
    );
    c.command(&set_text("chave nova")).await.unwrap();
    until("A gets the edit signed by the new key", || {
        text(&a) == "chave nova"
    })
    .await;
    assert_eq!(members(&a), vec!["Ana", "Carla"]);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_viewer_receives_but_its_edits_are_refused() {
    let (da, db) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (a, mut ea) = start(da.path(), "Ana").await;
    let (b, mut eb) = start(db.path(), "Bruno").await;
    a.command(&json!({"t": "team.create", "name": "T"}))
        .await
        .unwrap();
    let link = a
        .command(&json!({"t": "invite.create", "ttlSecs": 600, "role": "viewer"}))
        .await
        .unwrap();
    assert_eq!(link["role"], "viewer");
    b.command(&json!({"t": "join", "link": link["link"]}))
        .await
        .unwrap();
    wait_for(&mut eb, |v| v["t"] == "peer" && v["state"] == "connected").await;
    assert_eq!(b.status()["team"]["role"], "viewer");
    assert_eq!(b.status()["team"]["canInvite"], false);
    a.command(&json!({"t": "share", "doc": "w1", "author": "user", "state": doc()}))
        .await
        .unwrap();
    wait_for(&mut eb, |v| v["t"] == "remote" && v["doc"] == "w1").await;
    b.command(&set_text("de Bruno")).await.unwrap();
    let r = wait_for(&mut ea, |v| {
        v["t"] == "rejected" && v["author"] == b.id().to_string()
    })
    .await;
    assert_eq!(r["doc"], "w1");
    assert_eq!(text(&a), "Oi");
    assert_eq!(text(&b), "de Bruno");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_agent_capped_at_commenter_comments_but_cannot_edit() {
    let (da, db) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (a, mut ea) = start(da.path(), "Ana").await;
    let (b, mut eb) = start(db.path(), "Bruno").await;
    a.command(&json!({"t": "team.create", "name": "T"}))
        .await
        .unwrap();
    invite(&a, &b).await;
    wait_for(&mut eb, |v| v["t"] == "peer" && v["state"] == "connected").await;
    assert!(
        b.command(&json!({"t": "agents.cap", "role": "admin"}))
            .await
            .is_err()
    );
    b.command(&json!({"t": "agents.cap", "role": "commenter"}))
        .await
        .unwrap();
    assert_eq!(b.status()["team"]["agentCap"], "commenter");
    a.command(&json!({"t": "share", "doc": "w1", "author": "user", "state": doc()}))
        .await
        .unwrap();
    wait_for(&mut eb, |v| v["t"] == "remote" && v["doc"] == "w1").await;
    b.command(&json!({"t": "local", "doc": "w1", "author": "agent:codex",
                      "changes": [{"k": "pin", "id": "p1", "value": {"text": "olha"}}]}))
        .await
        .unwrap();
    until("A gets the agent's comment", || {
        tokio::task::block_in_place(|| {
            tokio::runtime::Handle::current()
                .block_on(a.command(&json!({"t": "state", "doc": "w1"})))
                .is_ok_and(|s| s["pins"]["p1"]["text"] == "olha")
        })
    })
    .await;
    b.command(&json!({"t": "local", "doc": "w1", "author": "agent:codex",
                      "changes": [{"k": "set", "id": "t", "fields": {"text": "do agente"}}]}))
        .await
        .unwrap();
    let r = wait_for(&mut ea, |v| v["t"] == "rejected" && v["doc"] == "w1").await;
    assert!(r["reason"].as_str().unwrap().contains("may not write"));
    assert_eq!(text(&a), "Oi");
    b.command(&json!({"t": "agents.cap"})).await.unwrap();
    assert!(b.status()["team"]["agentCap"].is_null());
    assert!(!db.path().join("agent-cap").exists());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_token_scope_replaces_the_instance_cap_in_the_certificate() {
    let (da, db) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (a, mut ea) = start(da.path(), "Ana").await;
    let (b, mut eb) = start(db.path(), "Bruno").await;
    a.command(&json!({"t": "team.create", "name": "T"}))
        .await
        .unwrap();
    invite(&a, &b).await;
    wait_for(&mut eb, |v| v["t"] == "peer" && v["state"] == "connected").await;
    b.command(&json!({"t": "agents.cap", "role": "commenter"}))
        .await
        .unwrap();
    a.command(&json!({"t": "share", "doc": "w1", "author": "user", "state": doc()}))
        .await
        .unwrap();
    wait_for(&mut eb, |v| v["t"] == "remote" && v["doc"] == "w1").await;
    b.command(
        &json!({"t": "local", "doc": "w1", "author": "agent:editor", "scope": "editor",
                      "changes": [{"k": "set", "id": "t", "fields": {"text": "do editor"}}]}),
    )
    .await
    .unwrap();
    until(
        "A takes the edit of an editor token over the instance cap",
        || text(&a) == "do editor",
    )
    .await;
    b.command(
        &json!({"t": "local", "doc": "w1", "author": "agent:leitor", "scope": "viewer",
                      "changes": [{"k": "set", "id": "t", "fields": {"text": "do leitor"}}]}),
    )
    .await
    .unwrap();
    let r = wait_for(&mut ea, |v| v["t"] == "rejected" && v["doc"] == "w1").await;
    assert!(r["reason"].as_str().unwrap().contains("may not write"));
    assert_eq!(text(&a), "do editor");
}

fn hex32(v: &Value) -> [u8; 32] {
    hex::decode(v.as_str().unwrap())
        .unwrap()
        .try_into()
        .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_key_from_stdin_never_touches_the_disk_and_rotates_through_the_reply() {
    let (da, dc) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (a, _ea) = start(da.path(), "Ana").await;
    let first = [7u8; 32];
    let (c, mut ec) = start_keyed(
        dc.path(),
        "Carla",
        KeyInput {
            key: first,
            next: None,
            data: None,
        },
    )
    .await;
    assert_eq!(c.adopted(), None);
    assert!(
        !dc.path().join("key").exists(),
        "a keyed sidecar wrote its key"
    );
    a.command(&json!({"t": "team.create", "name": "T"}))
        .await
        .unwrap();
    invite(&a, &c).await;
    wait_for(&mut ec, |v| v["t"] == "peer" && v["state"] == "connected").await;

    let r = c.command(&json!({"t": "key.rotate"})).await.unwrap();
    let next = hex32(&r["nextSecret"]);
    assert!(
        !dc.path().join("key.next").exists(),
        "the next key reached the disk"
    );
    until("A sees the new key", || {
        a.status()["team"]["members"]
            .as_array()
            .unwrap()
            .iter()
            .any(|m| m["key"] == r["new"] && m["rotated"] == true)
    })
    .await;
    c.shutdown().await;
    drop(c);

    let (c, _ec) = start_keyed(
        dc.path(),
        "Carla",
        KeyInput {
            key: first,
            next: Some(next),
            data: None,
        },
    )
    .await;
    assert_eq!(c.adopted(), Some(true));
    assert_eq!(c.id().to_string(), r["new"]);
    c.shutdown().await;
    drop(c);

    let stranger = [9u8; 32];
    let (c, _ec) = start_keyed(
        dc.path(),
        "Carla",
        KeyInput {
            key: next,
            next: Some(stranger),
            data: None,
        },
    )
    .await;
    assert_eq!(
        c.adopted(),
        Some(false),
        "a next key outside the team is dropped"
    );
    assert_eq!(c.id().to_string(), r["new"]);
}

fn files_under(dir: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(dir).unwrap() {
        let p = entry.unwrap().path();
        if p.is_dir() {
            out.extend(files_under(&p));
        } else {
            out.push(p);
        }
    }
    out
}

fn assert_sealed_file(p: &std::path::Path, forbidden: &[&str]) {
    let raw = std::fs::read(p).unwrap();
    let text = String::from_utf8_lossy(&raw);
    let name = p.file_name().unwrap().to_string_lossy();
    if name.ends_with(".log") {
        let mut lines = text.lines().filter(|l| !l.trim().is_empty()).peekable();
        assert!(lines.peek().is_some(), "empty log {}", p.display());
        for line in lines {
            assert!(
                paprika_sync::seal::is_sealed(line.as_bytes()),
                "unsealed log line in {}",
                p.display()
            );
        }
    } else if name == "team.json" || name == "invites.json" {
        assert!(
            paprika_sync::seal::is_sealed(&raw),
            "unsealed file {}",
            p.display()
        );
    }
    for needle in forbidden {
        assert!(
            !text.contains(needle),
            "plain text {needle:?} in {}",
            p.display()
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_data_key_keeps_the_team_folder_encrypted() {
    let dir = tempfile::tempdir().unwrap();
    let keys = KeyInput {
        key: [3u8; 32],
        next: None,
        data: Some([4u8; 32]),
    };
    let (a, _ea) = start_keyed(dir.path(), "Ana", keys.clone()).await;
    a.command(&json!({"t": "team.create", "name": "Estúdio Sigiloso"}))
        .await
        .unwrap();
    a.command(&json!({"t": "invite.create", "ttlSecs": 600}))
        .await
        .unwrap();
    a.command(&json!({"t": "share", "doc": "w1", "author": "user", "state": doc()}))
        .await
        .unwrap();
    a.command(&set_text("texto sigiloso")).await.unwrap();
    a.shutdown().await;
    drop(a);

    let files = files_under(dir.path());
    for name in ["team.json", "invites.json", "w1.log"] {
        assert!(
            files.iter().any(|p| p.file_name().unwrap() == name),
            "{name} missing: {files:?}"
        );
    }
    for p in &files {
        assert_sealed_file(p, &["Estúdio Sigiloso", "texto sigiloso", "\"Ana\""]);
    }

    let (a, _ea) = start_keyed(dir.path(), "Ana", keys.clone()).await;
    assert_eq!(text(&a), "texto sigiloso");
    assert_eq!(a.status()["team"]["name"], "Estúdio Sigiloso");
    a.shutdown().await;
    drop(a);

    let (tx, _rx) = tokio::sync::mpsc::unbounded_channel();
    let mut cfg = Config::test(dir.path().to_path_buf(), "Ana");
    cfg.keys = Some(KeyInput {
        data: None,
        ..keys.clone()
    });
    let err = Node::start(cfg, tx)
        .await
        .err()
        .expect("started without the data key");
    assert!(err.to_string().contains("team data key"), "{err}");
    let (tx, _rx) = tokio::sync::mpsc::unbounded_channel();
    let mut cfg = Config::test(dir.path().to_path_buf(), "Ana");
    cfg.keys = Some(KeyInput {
        data: Some([5u8; 32]),
        ..keys
    });
    assert!(
        Node::start(cfg, tx).await.is_err(),
        "a wrong data key opened the folder"
    );
}

#[test]
fn key_lines_parse_and_reject_bad_input() {
    let k = KeyInput::parse(&format!(r#"{{"key":"{}"}}"#, "ab".repeat(32))).unwrap();
    assert_eq!(k.key, [0xab; 32]);
    assert!(k.next.is_none());
    let k = KeyInput::parse(&format!(
        r#"{{"key":"{}","next":"{}"}}"#,
        "01".repeat(32),
        "02".repeat(32)
    ))
    .unwrap();
    assert_eq!(k.next, Some([2; 32]));
    assert!(k.data.is_none());
    let k = KeyInput::parse(&format!(
        r#"{{"key":"{}","data":"{}"}}"#,
        "01".repeat(32),
        "03".repeat(32)
    ))
    .unwrap();
    assert_eq!(k.data, Some([3; 32]));
    assert!(KeyInput::parse("{}").is_err());
    assert!(KeyInput::parse(r#"{"key":"zz"}"#).is_err());
    assert!(KeyInput::parse(r#"{"key":"abcd"}"#).is_err());
    assert!(KeyInput::parse("not json").is_err());
    assert!(
        !format!("{k:?}").contains("0101"),
        "Debug must not print the key"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_data_key_seals_a_plain_team_folder_on_start() {
    let dir = tempfile::tempdir().unwrap();
    let plain = KeyInput {
        key: [3u8; 32],
        next: None,
        data: None,
    };
    let (a, _ea) = start_keyed(dir.path(), "Ana", plain.clone()).await;
    a.command(&json!({"t": "team.create", "name": "Estúdio Antigo"}))
        .await
        .unwrap();
    a.command(&json!({"t": "invite.create", "ttlSecs": 600}))
        .await
        .unwrap();
    a.command(&json!({"t": "share", "doc": "w1", "author": "user", "state": doc()}))
        .await
        .unwrap();
    a.command(&set_text("texto antigo")).await.unwrap();
    a.shutdown().await;
    drop(a);
    assert!(
        files_under(dir.path())
            .iter()
            .any(|p| String::from_utf8_lossy(&std::fs::read(p).unwrap()).contains("Antigo")),
        "the plain run should leave plain files"
    );

    let sealed = KeyInput {
        data: Some([4u8; 32]),
        ..plain
    };
    let (a, _ea) = start_keyed(dir.path(), "Ana", sealed.clone()).await;
    assert_eq!(text(&a), "texto antigo");
    assert_eq!(a.status()["team"]["name"], "Estúdio Antigo");
    a.shutdown().await;
    drop(a);
    for p in files_under(dir.path()) {
        let name = p.file_name().unwrap().to_string_lossy().to_string();
        if !(name.ends_with(".log") || name == "team.json" || name == "invites.json") {
            continue;
        }
        assert_sealed_file(&p, &["Estúdio Antigo", "texto antigo", "\"Ana\""]);
    }
    let (a, _ea) = start_keyed(dir.path(), "Ana", sealed).await;
    assert_eq!(text(&a), "texto antigo");
    a.shutdown().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn unshare_stops_sync_for_the_team_and_reshare_resumes_it() {
    let (da, db, dc) = (
        tempfile::tempdir().unwrap(),
        tempfile::tempdir().unwrap(),
        tempfile::tempdir().unwrap(),
    );
    let (a, _ea) = start(da.path(), "Ana").await;
    let (b, mut eb) = start(db.path(), "Bruno").await;
    let (c, _ec) = start(dc.path(), "Carla").await;
    a.command(&json!({"t": "team.create", "name": "Estúdio"}))
        .await
        .unwrap();
    invite(&a, &b).await;
    wait_for(&mut eb, |v| v["t"] == "peer" && v["state"] == "connected").await;

    // Carla joins as viewer: she cannot unshare or share.
    let inv = a
        .command(&json!({"t": "invite.create", "ttlSecs": 600, "role": "viewer"}))
        .await
        .unwrap();
    c.command(&json!({"t": "join", "link": inv["link"]}))
        .await
        .unwrap();
    until("A sees Carla", || members(&a).len() == 3).await;

    a.command(&json!({"t": "share", "doc": "w1", "author": "user", "state": doc()}))
        .await
        .unwrap();
    until("B receives w1", || {
        b.status()["docs"]
            .as_array()
            .is_some_and(|ds| ds.iter().any(|d| d["id"] == "w1"))
    })
    .await;

    // Viewer cannot unshare.
    assert!(
        c.command(&json!({"t": "unshare", "doc": "w1"}))
            .await
            .is_err()
    );

    // Ana unshares w1: both A and B drop it from status.docs and local edits no longer sync.
    a.command(&json!({"t": "unshare", "doc": "w1"}))
        .await
        .unwrap();
    assert_eq!(a.status()["docs"], json!([]));
    until("B drops w1 from shared docs", || {
        b.status()["docs"] == json!([])
    })
    .await;

    let res = a.command(&set_text("somente local")).await.unwrap();
    assert_eq!(res["shared"], json!(false));

    // Re-sharing w1 resumes syncing cleanly without seq collision.
    let reshare = a
        .command(&json!({"t": "share", "doc": "w1", "author": "user", "state": doc()}))
        .await
        .unwrap();
    assert_eq!(reshare["reshared"], json!(true));
    assert!(
        a.status()["docs"]
            .as_array()
            .is_some_and(|ds| ds.iter().any(|d| d["id"] == "w1"))
    );
    until("B sees w1 shared again", || {
        b.status()["docs"]
            .as_array()
            .is_some_and(|ds| ds.iter().any(|d| d["id"] == "w1"))
    })
    .await;

    a.command(&set_text("sincronizado de novo")).await.unwrap();
    until("B receives new edit after reshare", || {
        text(&b) == "sincronizado de novo"
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn member_rename_syncs_and_startup_name_updates_roster() {
    let (da, db) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (a, _ea) = start(da.path(), "Ana").await;
    let (b, mut eb) = start(db.path(), "Bruno").await;
    a.command(&json!({"t": "team.create", "name": "Estúdio"}))
        .await
        .unwrap();
    invite(&a, &b).await;
    wait_for(&mut eb, |v| v["t"] == "peer" && v["state"] == "connected").await;

    a.command(&json!({"t": "member.rename", "name": "Ana Paula"}))
        .await
        .unwrap();
    assert_eq!(a.status()["name"], "Ana Paula");
    assert_eq!(members(&a), vec!["Ana Paula", "Bruno"]);
    until("B sees Ana Paula in team members and peer list", || {
        members(&b) == vec!["Ana Paula", "Bruno"]
            && b.status()["peers"]
                .as_array()
                .is_some_and(|ps| ps.iter().any(|p| p["name"] == "Ana Paula"))
    })
    .await;

    // Restarting B with a newly configured startup name signs a rename and updates the roster.
    b.shutdown().await;
    drop(b);
    let (b, _eb) = start(db.path(), "Bruno Costa").await;
    assert_eq!(b.status()["name"], "Bruno Costa");
    assert_eq!(members(&b), vec!["Ana Paula", "Bruno Costa"]);
    b.command(&json!({"t": "peer.add", "addr": a.addr()}))
        .await
        .unwrap();
    until("A receives Bruno Costa after reconnect", || {
        members(&a) == vec!["Ana Paula", "Bruno Costa"]
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn cursor_presence_travels_without_clobbering_agent_presence() {
    let (da, db) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (a, _ea) = start(da.path(), "Ana").await;
    let (b, mut eb) = start(db.path(), "Bruno").await;
    a.command(&json!({"t": "team.create", "name": "Estúdio"}))
        .await
        .unwrap();
    invite(&a, &b).await;
    wait_for(&mut eb, |v| v["t"] == "peer" && v["state"] == "connected").await;

    a.command(&json!({"t": "presence", "data": {"agent": "s:1", "actor": "agent:claude", "tool": "update_nodes", "nodes": ["n1"], "doc": "w1"}}))
        .await
        .unwrap();
    wait_for(&mut eb, |v| {
        v["t"] == "presence" && v["data"]["agent"] == "s:1"
    })
    .await;

    a.command(&json!({"t": "presence", "data": {"kind": "cursor", "doc": "w1", "page": "p1", "x": 120.5, "y": 240.0}}))
        .await
        .unwrap();
    let cur = wait_for(&mut eb, |v| {
        v["t"] == "presence" && v["data"]["kind"] == "cursor"
    })
    .await;
    assert_eq!(cur["name"], "Ana");
    assert_eq!(cur["data"]["x"], 120.5);
    assert_eq!(cur["data"]["y"], 240.0);

    // Agent presence stored on B's peer status was not overwritten by cursor updates.
    assert_eq!(b.status()["peers"][0]["presence"]["agent"], "s:1");
}
