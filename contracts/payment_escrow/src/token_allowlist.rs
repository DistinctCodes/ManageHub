//! Token allow-list in persistent storage (#2333, #2334).
//!
//! Entries live in `persistent()` with their own TTL, so instance storage only
//! holds small singletons. Upgrade note: entries stored in instance storage by
//! earlier versions must be re-added with `allow` after upgrading.
use soroban_sdk::{contracttype, symbol_short, Address, Env};

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 60 * DAY_IN_LEDGERS;

#[contracttype]
#[derive(Clone)]
pub enum AllowKey {
    AllowedToken(Address),
}

/// Returns whether `token` is allowed, extending the entry TTL on read.
pub fn is_allowed(env: &Env, token: &Address) -> bool {
    let key = AllowKey::AllowedToken(token.clone());
    let store = env.storage().persistent();
    if store.has(&key) {
        store.extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        return true;
    }
    false
}

/// Adds `token`; publishes `("token", "allowed")` only when the state changes.
pub fn allow(env: &Env, admin: &Address, token: &Address) {
    let key = AllowKey::AllowedToken(token.clone());
    let store = env.storage().persistent();
    if store.has(&key) { return; }
    store.set(&key, &true);
    store.extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    env.events()
        .publish((symbol_short!("token"), symbol_short!("allowed")), (admin.clone(), token.clone()));
}

/// Removes `token`; publishes `("token", "removed")` only when the state changes.
pub fn remove(env: &Env, admin: &Address, token: &Address) {
    let key = AllowKey::AllowedToken(token.clone());
    if !env.storage().persistent().has(&key) {
        return;
    }
    env.storage().persistent().remove(&key);
    env.events()
        .publish((symbol_short!("token"), symbol_short!("removed")), (admin.clone(), token.clone()));
}
