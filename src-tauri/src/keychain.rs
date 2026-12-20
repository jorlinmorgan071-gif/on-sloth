//! OS keychain storage for provider API keys.
//!
//! Keys are written to the platform credential store (Windows Credential
//! Manager, macOS Keychain, Secret Service on Linux) — never to config files
//! on disk. The `username` is the provider id; the service is always
//! "GhostType Studio".

const SERVICE: &str = "GhostType Studio";

fn entry(provider_id: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, provider_id).map_err(|e| {
        format!(
            "the OS keychain is unavailable ({}). On Linux make sure \
Secret Service / gnome-keyring is running; on macOS allow keychain access.",
            e
        )
    })
}

/// Store (or overwrite) the API key for a provider.
pub fn set_api_key(provider_id: &str, key: &str) -> Result<(), String> {
    if key.trim().is_empty() {
        return clear_api_key(provider_id);
    }
    entry(provider_id)?
        .set_password(key.trim())
        .map_err(|e| format!("could not store the key in the keychain: {e}"))
}

/// Fetch the stored key; `Ok(None)` when no key has been saved.
pub fn get_api_key(provider_id: &str) -> Result<Option<String>, String> {
    let entry = entry(provider_id)?;
    match entry.get_password() {
        Ok(password) => Ok(Some(password)),
        Err(e) => {
            // "no entry stored" is not an error — everything else is.
            let debug = format!("{e:?}");
            if debug.contains("NoEntry") || debug.contains("NotFound") {
                Ok(None)
            } else {
                Err(format!("could not read the key from the keychain: {e}"))
            }
        }
    }
}

/// Whether a key exists for the provider.
pub fn has_api_key(provider_id: &str) -> bool {
    matches!(get_api_key(provider_id), Ok(Some(_)))
}

/// Remove the stored key.
pub fn clear_api_key(provider_id: &str) -> Result<(), String> {
    let entry = entry(provider_id)?;
    match entry.delete_credential() {
        Ok(()) => Ok(()),
        // Deleting something that isn't there is fine.
        Err(e) => {
            let debug = format!("{e:?}");
            if debug.contains("NoEntry") || debug.contains("NotFound") {
                Ok(())
            } else {
                Err(format!("could not delete the key from the keychain: {e}"))
            }
        }
    }
}
