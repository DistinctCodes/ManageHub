//! Escrow lifecycle events that identify the escrow by `(payer, escrow_id)` (#2335, #2336).
//!
//! Schema (topics -> data):
//! - `released(payer, escrow_id)` -> `(beneficiary, amount)`
//! - `partial(payer, escrow_id)`  -> `(beneficiary, amount)`
//! - `refunded(payer, escrow_id)` -> `(payer, amount)`  (funds go back to the payer)
//!
//! `amount` is what actually moved in that call, not the original escrow amount.
use soroban_sdk::{symbol_short, Address, BytesN, Env};

pub fn emit_released(
    env: &Env,
    payer: &Address,
    escrow_id: &BytesN<32>,
    beneficiary: &Address,
    amount: i128,
) {
    env.events().publish(
        (symbol_short!("released"), payer.clone(), escrow_id.clone()),
        (beneficiary.clone(), amount),
    );
}

pub fn emit_partial(
    env: &Env,
    payer: &Address,
    escrow_id: &BytesN<32>,
    beneficiary: &Address,
    amount: i128,
) {
    env.events().publish(
        (symbol_short!("partial"), payer.clone(), escrow_id.clone()),
        (beneficiary.clone(), amount),
    );
}

pub fn emit_refunded(env: &Env, payer: &Address, escrow_id: &BytesN<32>, amount: i128) {
    env.events().publish(
        (symbol_short!("refunded"), payer.clone(), escrow_id.clone()),
        (payer.clone(), amount),
    );
}
