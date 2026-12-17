# Escrow walkthrough (current ABI)

Replaces the `soroban` CLI walkthrough in `RUNBOOK.md` (#2327, #2328).
Required tooling: **stellar-cli >= 22.0**. The old `soroban` binary is not used anywhere.

Escrows are keyed by `(payer, escrow_id)`. `escrow_id` is a 32-byte hex value.

```bash
NET=local
PAYER=$(stellar keys address payer)
BENEFICIARY=$(stellar keys address beneficiary)
TOKEN=$(stellar contract id asset --asset native --network $NET)
ID=$(openssl rand -hex 32)
inv() { stellar contract invoke --id "$ESCROW" --network $NET "$@"; }

# Allow-list the token (admin)
inv --source payer -- add_allowed_token --token "$TOKEN"

# Create
inv --source payer -- create --payer "$PAYER" --beneficiary "$BENEFICIARY" \
  --amount 1000 --escrow_id "$ID" --token "$TOKEN"

# Inspect
inv --source payer -- get_escrow --payer "$PAYER" --escrow_id "$ID"
inv --source payer -- get_status --payer "$PAYER" --escrow_id "$ID"

# Release part, then the rest (payer signs)
inv --source payer -- release_partial --payer "$PAYER" --escrow_id "$ID" --amount 400
inv --source payer -- release --payer "$PAYER" --escrow_id "$ID"

# Or refund what is left (beneficiary signs), on a different escrow
inv --source beneficiary -- refund_remaining --payer "$PAYER" --escrow_id "$ID"
```

Run each command against a local network (`contracts/scripts/devnet-quickstart.sh`)
when reviewing changes to this page.
