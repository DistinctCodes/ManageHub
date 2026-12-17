#!/usr/bin/env bash
# Post-deploy step (#2322, #2323, #2324): allow-list tokens and print backend env vars.
# Build WASM with the Soroban-compatible target first:
#   cargo build --release --target wasm32v1-none   (or: stellar contract build)
# Usage: ALLOWED_TOKENS=C...,C... NETWORK=testnet SOURCE=admin ./post-deploy.sh deployment.json
# Use the same ids as STELLAR_ESCROW_TOKEN_ADDRESSES in backend/.env.example.
# SAC id for an asset: stellar contract id asset --asset native --network "$NETWORK"
set -euo pipefail

FILE="${1:-deployment.json}"
NETWORK="${NETWORK:-testnet}"
SOURCE="${SOURCE:-admin}"
: "${ALLOWED_TOKENS:?ALLOWED_TOKENS is required (comma-separated token contract ids)}"
command -v jq >/dev/null || { echo "jq is required" >&2; exit 1; }

ESCROW_ID="${ESCROW_ID:-$(jq -r '.payment_escrow // .escrow // empty' "$FILE")}"
REVENUE_ID="${REVENUE_ID:-$(jq -r '.revenue_distribution // .revenue // empty' "$FILE")}"
[ -n "$ESCROW_ID" ] && [ -n "$REVENUE_ID" ] || { echo "contract ids missing in $FILE" >&2; exit 1; }

invoke() {
  stellar contract invoke --id "$1" --source "$SOURCE" --network "$NETWORK" -- "${@:2}"
}

IFS=',' read -ra TOKENS <<< "$ALLOWED_TOKENS"
for token in "${TOKENS[@]}"; do
  token="$(echo "$token" | xargs)"
  echo "Allow-listing $token"
  invoke "$ESCROW_ID" add_allowed_token --token "$token" \
    || { echo "add_allowed_token failed for $token" >&2; exit 1; }
  invoke "$REVENUE_ID" set_payment_token --token "$token" --allowed true \
    || { echo "set_payment_token failed for $token" >&2; exit 1; }
  [ "$(invoke "$ESCROW_ID" is_token_allowed --token "$token")" = "true" ] \
    || { echo "token $token is not allowed after allow-listing" >&2; exit 1; }
done

echo
echo "# Add to backend/.env:"
echo "STELLAR_ESCROW_CONTRACT_ID=$ESCROW_ID"
echo "STELLAR_REVENUE_DISTRIBUTION_CONTRACT_ID=$REVENUE_ID"
echo "STELLAR_ESCROW_TOKEN_ADDRESSES=$ALLOWED_TOKENS"
