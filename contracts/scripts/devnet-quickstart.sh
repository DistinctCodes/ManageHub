#!/usr/bin/env bash
# Local devnet quickstart using the `stellar` CLI (#2325, #2326, #2327).
# Requires stellar-cli >= 22.0 and Docker. Run from the repository root.
set -euo pipefail

NET=local
stellar network container start local
stellar network add "$NET" \
  --rpc-url http://localhost:8000/soroban/rpc \
  --network-passphrase "Standalone Network ; February 2017" 2>/dev/null || true

stellar keys generate payer --network "$NET" --fund 2>/dev/null || true
stellar keys generate beneficiary --network "$NET" --fund 2>/dev/null || true
PAYER=$(stellar keys address payer)
BENEFICIARY=$(stellar keys address beneficiary)

# 1. Build Soroban-compatible WASM
stellar contract build --manifest-path contracts/payment_escrow/Cargo.toml
WASM=contracts/target/wasm32v1-none/release/payment_escrow.wasm

# 2. Deploy with the payer as admin
ESCROW=$(stellar contract deploy --wasm "$WASM" --source payer --network "$NET" -- --admin "$PAYER")

# 3. Use the native XLM SAC as the test token and allow-list it
stellar contract asset deploy --asset native --source payer --network "$NET" 2>/dev/null || true
TOKEN=$(stellar contract id asset --asset native --network "$NET")
stellar contract invoke --id "$ESCROW" --source payer --network "$NET" -- add_allowed_token --token "$TOKEN"

# 4. Seed one escrow with a 32-byte hex id
ESCROW_ID=$(openssl rand -hex 32)
stellar contract invoke --id "$ESCROW" --source payer --network "$NET" -- create \
  --payer "$PAYER" --beneficiary "$BENEFICIARY" --amount 1000 \
  --escrow_id "$ESCROW_ID" --token "$TOKEN"

# 5. Run the tests that exist
cargo test --manifest-path contracts/Cargo.toml --workspace

echo "ESCROW=$ESCROW TOKEN=$TOKEN ESCROW_ID=$ESCROW_ID"
