# Upgrade, error-code and versioning decisions

## v1 -> v2 escrow upgrades (#2341)

**Decision: v1 deployments must be drained, not upgraded in place.**

#2162 changed the storage key from `Escrow(escrow_id)` to `Escrow(payer, escrow_id)`.
v2 code never reads the old key, so an in-place `upgrade` strands every v1 escrow
(`NotFound`, funds locked). There is no `migrate` entrypoint; the "migration step"
described in `UPGRADE.md` does not exist.

Procedure:
1. Pause the v1 contract so no new escrows are created.
2. Release or refund every open v1 escrow.
3. Deploy v2 as a new contract and point the backend at the new id.

## Reserved error codes (#2343)

`Error::AlreadyInitialized` (10) is no longer returned by either contract:
with `__constructor`, `initialize` returns `Unauthorized` for a different admin
and is a no-op otherwise. The code stays **reserved** for numbering stability
and must not be reused. `shared/error-codes.ts` and the backend mapping keep it
only so old transactions still decode.

## Interface version (#2344)

Each contract declares the version twice:
`contractmeta!(key = "interface_version", val = "N")` and `pub const VERSION: u32 = N`.
Bump both in the same commit. A test should read the contract meta and assert it
equals `VERSION` for both crates.

## Escrow expiry (#2342)

Escrows may carry an optional `expires_at_ledger`. After it passes, the payer can
reclaim the remainder without the beneficiary's signature. See
`payment_escrow/src/expiry.rs`. Adding the field bumps the interface version.
