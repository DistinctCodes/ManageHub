//! Test helpers that pin event topics and payloads (#2337, #2339, #2340).
//!
//! Use from the test module: `assert_last_event(&env, &contract_id, topics, data)`
//! after each lifecycle call (created, released, partial, refunded, paused,
//! unpaused, upgraded, admin transfer, token removed).
#![cfg(test)]

use soroban_sdk::testutils::Events as _;
use soroban_sdk::{Address, Env, IntoVal, Val, Vec};

/// Asserts the most recent event was published by `contract` with exactly
/// these topics and data.
pub fn assert_last_event(env: &Env, contract: &Address, topics: Vec<Val>, data: Val) {
    let events = env.events().all();
    let last = events.last().expect("no events were published");
    assert_eq!(&last.0, contract, "event came from a different contract");
    assert_eq!(last.1, topics, "event topics differ");
    let expected: Val = data;
    assert_eq!(
        last.2.get_payload(),
        expected.get_payload(),
        "event data differs"
    );
}

/// Asserts no event was published (e.g. a no-op remove of an unlisted token).
pub fn assert_no_events(env: &Env) {
    assert_eq!(env.events().all().len(), 0, "unexpected events were published");
}

/// Builds a topics vector from a tuple, e.g. `topics(&env, (symbol_short!("released"), payer, id))`.
pub fn topics<T: IntoVal<Env, Vec<Val>>>(env: &Env, t: T) -> Vec<Val> {
    t.into_val(env)
}
