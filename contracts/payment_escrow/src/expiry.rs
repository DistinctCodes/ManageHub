//! Optional escrow expiry (#2342).
//!
//! An escrow created with `expires_at_ledger = Some(n)` can be reclaimed by the
//! payer once the current ledger is past `n`, without the beneficiary's signature.
use soroban_sdk::{symbol_short, Address, BytesN, Env};

/// True when the escrow has a deadline and the current ledger is past it.
pub fn is_expired(env: &Env, expires_at_ledger: Option<u32>) -> bool {
    match expires_at_ledger {
        Some(deadline) => env.ledger().sequence() > deadline,
        None => false,
    }
}

/// Validates a deadline passed to `create`: it must be in the future.
pub fn validate_deadline(env: &Env, expires_at_ledger: Option<u32>) -> bool {
    match expires_at_ledger {
        Some(deadline) => deadline > env.ledger().sequence(),
        None => true,
    }
}

/// Checks the payer may call `reclaim_expired` and emits `expired(payer, id) -> (payer, amount)`.
/// Returns false if the escrow has not expired yet.
pub fn reclaim_expired(
    env: &Env,
    payer: &Address,
    escrow_id: &BytesN<32>,
    expires_at_ledger: Option<u32>,
    remaining: i128,
) -> bool {
    payer.require_auth();
    if !is_expired(env, expires_at_ledger) {
        return false;
    }
    env.events().publish(
        (symbol_short!("expired"), payer.clone(), escrow_id.clone()),
        (payer.clone(), remaining),
    );
    true
}
