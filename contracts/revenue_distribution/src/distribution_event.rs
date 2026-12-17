//! `distributed` event with config version and per-recipient shares (#2348).
//!
//! Schema: `("distributed", token)` -> `(from, amount, config_version, shares)`
//! where `shares` is the list of `(recipient, amount)` actually transferred by
//! the largest-remainder `allocate`, so indexers can reconcile without re-running it.
//!
//! Note (#2346): `fuzz_guard::checked_amount` is unused; tests should use
//! `is_valid_amount` only and `checked_amount` can be deleted.
use soroban_sdk::{symbol_short, Address, Env, Vec};

pub fn emit_distributed(
    env: &Env,
    token: &Address,
    from: &Address,
    amount: i128,
    config_version: u32,
    shares: &Vec<(Address, i128)>,
) {
    env.events().publish(
        (symbol_short!("distrib"), token.clone()),
        (from.clone(), amount, config_version, shares.clone()),
    );
}

/// Sum of all shares; must equal `amount` for a valid distribution.
pub fn shares_total(shares: &Vec<(Address, i128)>) -> i128 {
    let mut total: i128 = 0;
    for (_, share) in shares.iter() {
        total += share;
    }
    total
}
