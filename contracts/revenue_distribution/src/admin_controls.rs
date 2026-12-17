//! Admin `upgrade`, `pause` and `unpause` for revenue_distribution (#2349).
//!
//! Mirrors payment_escrow: the stored admin must authorize, `distribute` and
//! `configure` call `ensure_not_paused` first, and each change publishes an event.
use soroban_sdk::{contracttype, symbol_short, Address, BytesN, Env};

#[contracttype]
#[derive(Clone)]
pub enum AdminKey {
    Paused,
}

pub fn is_paused(env: &Env) -> bool {
    env.storage().instance().get(&AdminKey::Paused).unwrap_or(false)
}

/// Returns false when paused; callers map this to `Error::Paused`.
pub fn ensure_not_paused(env: &Env) -> bool {
    !is_paused(env)
}

pub fn pause(env: &Env, admin: &Address) {
    admin.require_auth();
    env.storage().instance().set(&AdminKey::Paused, &true);
    env.events().publish((symbol_short!("paused"),), admin.clone());
}

pub fn unpause(env: &Env, admin: &Address) {
    admin.require_auth();
    env.storage().instance().set(&AdminKey::Paused, &false);
    env.events().publish((symbol_short!("unpaused"),), admin.clone());
}

pub fn upgrade(env: &Env, admin: &Address, new_wasm_hash: BytesN<32>) {
    admin.require_auth();
    env.deployer().update_current_contract_wasm(new_wasm_hash.clone());
    env.events().publish((symbol_short!("upgraded"),), new_wasm_hash);
}
