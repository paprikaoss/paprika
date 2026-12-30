//! OS keychain adapter isolating `keyring-core` from desktop IPC protocol handling.

use std::sync::Arc;
use zeroize::Zeroize;

const KEYRING_SERVICE: &str = "org.paprikaspice.desktop";
const KEYRING_USER: &str = "vault-key";

pub trait Keychain {
    fn kind(&self) -> &'static str;
    fn get(&self) -> Result<Option<String>, String>;
    fn set(&self, secret: &str) -> Result<(), String>;
    fn delete(&self) -> Result<(), String>;
}

pub struct OsKeychain;

#[cfg(target_os = "macos")]
fn default_store() -> keyring_core::Result<Arc<keyring_core::CredentialStore>> {
    let store: Arc<keyring_core::CredentialStore> =
        apple_native_keyring_store::keychain::Store::new()?;
    Ok(store)
}

#[cfg(windows)]
fn default_store() -> keyring_core::Result<Arc<keyring_core::CredentialStore>> {
    let store: Arc<keyring_core::CredentialStore> = windows_native_keyring_store::Store::new()?;
    Ok(store)
}

#[cfg(target_os = "linux")]
fn default_store() -> keyring_core::Result<Arc<keyring_core::CredentialStore>> {
    let store: Arc<keyring_core::CredentialStore> =
        dbus_secret_service_keyring_store::Store::new()?;
    Ok(store)
}

#[cfg(not(any(target_os = "macos", windows, target_os = "linux")))]
fn default_store() -> keyring_core::Result<Arc<keyring_core::CredentialStore>> {
    Err(keyring_core::Error::NoDefaultStore)
}

impl OsKeychain {
    fn entry() -> keyring_core::Result<keyring_core::Entry> {
        let store = default_store()?;
        keyring_core::Entry::new_in_store(&store, KEYRING_SERVICE, KEYRING_USER)
    }
}

impl Keychain for OsKeychain {
    fn kind(&self) -> &'static str {
        if cfg!(target_os = "macos") {
            "macos"
        } else if cfg!(windows) {
            "windows"
        } else {
            "secret-service"
        }
    }

    fn get(&self) -> Result<Option<String>, String> {
        match Self::entry().and_then(|entry| entry.get_password()) {
            Ok(key) => Ok(Some(key)),
            Err(keyring_core::Error::NoEntry) => Ok(None),
            Err(err) => Err(err.to_string()),
        }
    }

    fn set(&self, secret: &str) -> Result<(), String> {
        Self::entry()
            .and_then(|entry| entry.set_password(secret))
            .map_err(|err| err.to_string())
    }

    fn delete(&self) -> Result<(), String> {
        Self::entry()
            .and_then(|entry| match entry.delete_credential() {
                Err(keyring_core::Error::NoEntry) => Ok(()),
                other => other,
            })
            .map_err(|err| err.to_string())
    }
}

pub fn probe(store: &dyn Keychain) -> (&'static str, String) {
    match store.get() {
        Ok(Some(key)) => (store.kind(), key),
        Ok(None) => (store.kind(), String::new()),
        Err(_) => ("none", String::new()),
    }
}

pub fn handle_request(line: &str, store: &dyn Keychain) -> serde_json::Value {
    let mut request: serde_json::Value = serde_json::from_str(line).unwrap_or_default();
    let result = match request["op"].as_str() {
        Some("remember") => match request["key"].as_str() {
            Some(key) if !key.is_empty() => store.set(key),
            _ => Err("key: missing".to_string()),
        },
        Some("forget") => store.delete(),
        _ => Err("op: unknown".to_string()),
    };
    if let Some(serde_json::Value::String(ref mut k)) = request.get_mut("key") {
        k.zeroize();
    }
    match result {
        Ok(()) => serde_json::json!({ "id": request["id"] }),
        Err(err) => serde_json::json!({ "id": request["id"], "error": err }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    struct FakeKeychain {
        kind: &'static str,
        value: RefCell<Option<String>>,
        fail: Option<&'static str>,
    }

    impl FakeKeychain {
        fn new() -> Self {
            Self {
                kind: "secret-service",
                value: RefCell::new(None),
                fail: None,
            }
        }

        fn failing(msg: &'static str) -> Self {
            Self {
                kind: "secret-service",
                value: RefCell::new(None),
                fail: Some(msg),
            }
        }
    }

    impl Keychain for FakeKeychain {
        fn kind(&self) -> &'static str {
            self.kind
        }

        fn get(&self) -> Result<Option<String>, String> {
            if let Some(err) = self.fail {
                return Err(err.to_string());
            }
            Ok(self.value.borrow().clone())
        }

        fn set(&self, secret: &str) -> Result<(), String> {
            if let Some(err) = self.fail {
                return Err(err.to_string());
            }
            *self.value.borrow_mut() = Some(secret.to_string());
            Ok(())
        }

        fn delete(&self) -> Result<(), String> {
            if let Some(err) = self.fail {
                return Err(err.to_string());
            }
            *self.value.borrow_mut() = None;
            Ok(())
        }
    }

    #[test]
    fn probe_reports_kind_secret_and_unavailable() {
        let store = FakeKeychain::new();
        assert_eq!(probe(&store), ("secret-service", String::new()));

        store.set("deadbeef").unwrap();
        assert_eq!(probe(&store), ("secret-service", "deadbeef".to_string()));

        let broken = FakeKeychain::failing("locked");
        assert_eq!(probe(&broken), ("none", String::new()));
    }

    #[test]
    fn handle_request_remember_forget_and_errors() {
        let store = FakeKeychain::new();
        let res = handle_request(r#"{"id":1,"op":"remember","key":"abc123"}"#, &store);
        assert_eq!(res, serde_json::json!({ "id": 1 }));
        assert_eq!(store.get().unwrap(), Some("abc123".to_string()));

        let res = handle_request(r#"{"id":2,"op":"forget"}"#, &store);
        assert_eq!(res, serde_json::json!({ "id": 2 }));
        assert_eq!(store.get().unwrap(), None);

        let missing = handle_request(r#"{"id":3,"op":"remember","key":""}"#, &store);
        assert_eq!(missing["id"], 3);
        assert!(missing["error"].as_str().unwrap().contains("missing"));

        let unknown = handle_request(r#"{"id":4,"op":"bogus"}"#, &store);
        assert_eq!(unknown["id"], 4);
        assert!(unknown["error"].as_str().unwrap().contains("unknown"));
    }
}
