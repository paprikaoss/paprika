use std::time::{Duration, SystemTime, UNIX_EPOCH};

use iroh::SecretKey;
use paprika_sync::explore::{self, ExploreNode};
use serde_json::{Value, json};
use tokio::sync::mpsc::UnboundedReceiver;

async fn node(
    dir: &std::path::Path,
    bootstrap: Vec<String>,
) -> (ExploreNode, UnboundedReceiver<Value>) {
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
    let cfg = explore::Config {
        data: dir.to_path_buf(),
        relay: false,
        bind: Some("127.0.0.1:0".parse().unwrap()),
        bootstrap,
    };
    (ExploreNode::start(cfg, tx).await.unwrap(), rx)
}

fn addr(n: &ExploreNode) -> String {
    serde_json::to_string(&n.addr()).unwrap()
}

async fn next(rx: &mut UnboundedReceiver<Value>, t: &str, within: Duration) -> Option<Value> {
    tokio::time::timeout(within, async {
        while let Some(v) = rx.recv().await {
            if v["t"] == t {
                return Some(v);
            }
        }
        None
    })
    .await
    .ok()
    .flatten()
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
}

fn entry(k: &SecretKey, library: &str, version: u64, ticket: Option<&str>) -> String {
    let t = now();
    let mut e = json!({
        "v": 1, "publisher": explore::publisher_id(&k.public()), "library": library, "version": version,
        "name": "Marca", "description": "Botões", "license": "MIT", "time": t, "expires": t + 86400,
    });
    if let Some(ticket) = ticket {
        e["ticket"] = json!(ticket);
    }
    explore::sign(k, &e.to_string())
}

#[tokio::test]
async fn entries_cross_the_topic_and_packages_travel_by_ticket() {
    let dirs: Vec<_> = (0..4).map(|_| tempfile::tempdir().unwrap()).collect();
    let (a, _ea) = node(dirs[0].path(), vec![]).await;
    let (b, mut eb) = node(dirs[1].path(), vec![addr(&a)]).await;
    let (c, mut ec) = node(dirs[2].path(), vec![addr(&b)]).await;
    assert!(
        next(&mut eb, "neighbors", Duration::from_secs(10))
            .await
            .is_some()
    );
    assert!(
        next(&mut ec, "neighbors", Duration::from_secs(10))
            .await
            .is_some()
    );

    // A package served by a, with its ticket inside the signed entry.
    let pkg = dirs[0].path().join("marca.paprika-lib");
    let data: Vec<u8> = (0..200_000u32).map(|i| (i % 251) as u8).collect();
    std::fs::write(&pkg, &data).unwrap();
    let blob = a
        .command(&json!({"cmd": "add_blob", "path": pkg}))
        .await
        .unwrap();
    assert_eq!(blob["size"], data.len());
    let key = SecretKey::from_bytes(&[11; 32]);
    let raw = entry(&key, "lib1", 1, blob["ticket"].as_str());
    assert!(raw.len() < explore::MAX_ENTRY, "{} bytes", raw.len());
    let r = a
        .command(&json!({"cmd": "announce", "entry": raw}))
        .await
        .unwrap();
    assert_eq!(r["fresh"], true);

    let got = next(&mut ec, "entry", Duration::from_secs(10))
        .await
        .expect("c hears the entry two hops away");
    let inner: Value = serde_json::from_str(got["entry"]["entry"].as_str().unwrap()).unwrap();
    assert_eq!(inner["library"], "lib1");
    let ticket = inner["ticket"].as_str().unwrap();
    let out = dirs[2].path().join("got.paprika-lib");
    let f = c
        .command(&json!({"cmd": "fetch_blob", "ticket": ticket, "path": out}))
        .await
        .unwrap();
    assert_eq!(f["size"], data.len());
    assert_eq!(std::fs::read(&out).unwrap(), data);
    let small = c
        .command(&json!({"cmd": "fetch_blob", "ticket": ticket, "path": out, "max": 10}))
        .await;
    assert!(small.is_err(), "over the cap the caller sets");

    // Announcing the same entry again is not news; a forged one is never passed on.
    a.command(&json!({"cmd": "announce", "entry": raw}))
        .await
        .unwrap();
    let mut forged: explore::Signed = serde_json::from_str(&raw).unwrap();
    forged.entry = forged.entry.replace("Botões", "Botões falsos");
    let bad = a
        .command(&json!({"cmd": "announce", "entry": serde_json::to_string(&forged).unwrap()}))
        .await;
    assert!(
        bad.is_err(),
        "the sidecar refuses to announce an entry that does not verify"
    );
    assert!(
        next(&mut ec, "entry", Duration::from_millis(800))
            .await
            .is_none()
    );

    // A newcomer joining later hears what its neighbour holds.
    let (_d, mut ed) = node(dirs[3].path(), vec![addr(&c)]).await;
    let late = next(&mut ed, "entry", Duration::from_secs(10))
        .await
        .expect("late joiner gets the entry");
    assert_eq!(late["entry"]["sig"], got["entry"]["sig"]);

    let st = c.command(&json!({"cmd": "status"})).await.unwrap();
    assert_eq!(st["held"], 1);
    let all = c.command(&json!({"cmd": "entries"})).await.unwrap();
    assert_eq!(all["entries"].as_array().unwrap().len(), 1);
    for n in [&a, &b, &c] {
        n.shutdown().await;
    }
    // What c held survives a restart.
    let (c2, _) = node(dirs[2].path(), vec![]).await;
    assert_eq!(
        c2.command(&json!({"cmd": "status"})).await.unwrap()["held"],
        1
    );
    assert_eq!(c2.id(), c.id(), "the explore identity is kept");
}

#[tokio::test]
async fn a_blocked_publisher_is_dropped_and_not_heard_again() {
    let dirs: Vec<_> = (0..2).map(|_| tempfile::tempdir().unwrap()).collect();
    let (a, _ea) = node(dirs[0].path(), vec![]).await;
    let (b, mut eb) = node(dirs[1].path(), vec![addr(&a)]).await;
    assert!(
        next(&mut eb, "neighbors", Duration::from_secs(10))
            .await
            .is_some()
    );
    let k = SecretKey::from_bytes(&[9; 32]);
    a.command(&json!({"cmd": "announce", "entry": entry(&k, "spam", 1, None)}))
        .await
        .unwrap();
    assert!(
        next(&mut eb, "entry", Duration::from_secs(10))
            .await
            .is_some()
    );
    let r = b
        .command(&json!({"cmd": "block", "publishers": [explore::publisher_id(&k.public())]}))
        .await
        .unwrap();
    assert_eq!(r["dropped"], 1);
    a.command(&json!({"cmd": "announce", "entry": entry(&k, "spam", 2, None)}))
        .await
        .unwrap();
    assert!(
        next(&mut eb, "entry", Duration::from_secs(2))
            .await
            .is_none(),
        "the server is not told"
    );
    let held = b.command(&json!({"cmd": "entries"})).await.unwrap();
    assert_eq!(held["entries"].as_array().unwrap().len(), 0);
    a.shutdown().await;
    b.shutdown().await;
}

#[tokio::test]
async fn shutdown_is_bounded_with_unreachable_bootstrap_peer() {
    let blackhole = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
    let silent_addr = blackhole.local_addr().unwrap();
    let offline = iroh::EndpointAddr::new(SecretKey::from_bytes(&[11; 32]).public())
        .with_ip_addr(silent_addr);
    let bootstrap = serde_json::to_string(&offline).unwrap();

    let dir = tempfile::tempdir().unwrap();
    let (n, _ev) = node(dir.path(), vec![bootstrap]).await;
    tokio::time::sleep(Duration::from_millis(100)).await;

    let started = std::time::Instant::now();
    n.shutdown().await;
    let elapsed = started.elapsed();
    assert!(
        elapsed < Duration::from_secs(1),
        "explore shutdown stalled with unreachable bootstrap peer: {elapsed:?}"
    );
}
