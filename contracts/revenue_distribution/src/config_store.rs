//! Split configs keyed by id, with pure getters (#2350, #2351, #2352).
//!
//! - Configs are stored per `config_id`, so `distribute(token, from, amount, config_id)`
//!   uses the config attached to that payment, matching the off-chain model.
//! - `get` never writes: TTL is extended only by `save` (configure) and `touch` (distribute).
//! - `MAX_RECIPIENTS_PER_DISTRIBUTE` keeps one invocation within per-transaction
//!   write/CPU limits; keep the backend DTO cap in sync.
use soroban_sdk::{contracttype, Address, Env, Vec};

pub const MAX_RECIPIENTS_PER_DISTRIBUTE: u32 = 32;
const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 60 * DAY_IN_LEDGERS;

#[contracttype]
#[derive(Clone)]
pub enum ConfigKey {
    Config(u64),
}

/// Stores a config and extends its TTL (called from `configure`).
pub fn save(env: &Env, config_id: u64, recipients: &Vec<(Address, u32)>) -> bool {
    if recipients.len() > MAX_RECIPIENTS_PER_DISTRIBUTE {
        return false;
    }
    let key = ConfigKey::Config(config_id);
    env.storage().persistent().set(&key, recipients);
    env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    true
}

/// Pure read: no TTL bump, so simulation has a read-only footprint.
pub fn get(env: &Env, config_id: u64) -> Option<Vec<(Address, u32)>> {
    env.storage().persistent().get(&ConfigKey::Config(config_id))
}

/// Extends the TTL of a config that is in use (called from `distribute`).
pub fn touch(env: &Env, config_id: u64) {
    let key = ConfigKey::Config(config_id);
    if env.storage().persistent().has(&key) {
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    }
}
