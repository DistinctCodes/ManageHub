//! Misbehaving fee-on-transfer token for tests (#2338).
//!
//! `transfer` moves only 90% of `amount`, so `create` must fail with
//! `Error::TransferShortfall` (code 23) and leave no escrow stored
//! (`get_status` -> NotFound afterwards).
#![cfg(test)]

use soroban_sdk::{contract, contractimpl, contracttype, Address, Env};

#[contracttype]
pub enum SkimKey {
    Balance(Address),
}

#[contract]
pub struct SkimToken;

#[contractimpl]
impl SkimToken {
    pub fn mint(env: Env, to: Address, amount: i128) {
        let b = Self::balance(env.clone(), to.clone());
        env.storage().persistent().set(&SkimKey::Balance(to), &(b + amount));
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage().persistent().get(&SkimKey::Balance(id)).unwrap_or(0)
    }

    /// Debits the full amount but credits only 90% to the receiver.
    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
        from.require_auth();
        let from_bal = Self::balance(env.clone(), from.clone());
        let to_bal = Self::balance(env.clone(), to.clone());
        env.storage().persistent().set(&SkimKey::Balance(from), &(from_bal - amount));
        env.storage().persistent().set(&SkimKey::Balance(to), &(to_bal + amount * 9 / 10));
    }
}
