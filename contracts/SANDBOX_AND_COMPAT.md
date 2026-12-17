# Escrow lifecycle, local sandbox and compatibility

## Escrow lifecycle (#2026)

Interface version 2. An escrow is keyed by `(payer, escrow_id)`, where
`escrow_id` is 32 bytes chosen by the caller.

```
create ──> Locked (1) ── release ──────────────────> Released (2)
              │  ├───── release_partial (all paid) ─> Completed (4)
              │  └───── refund / refund_remaining ──> Refunded (3)
              └─ release_partial (some left) ──> Locked (1)
```

`Released`, `Refunded` and `Completed` are terminal. Calling `release` or
`refund` again fails without side effects, so the backend treats that error as
"already done".

## Local sandbox (#2027)

```sh
stellar network container start local
stellar keys generate dev --network local --fund
cd contracts && cargo build --release --target wasm32-unknown-unknown
stellar contract deploy --wasm target/wasm32-unknown-unknown/release/payment_escrow.wasm \
  --source dev --network local -- --admin "$(stellar keys address dev)"
stellar contract invoke --id <ID> --source dev --network local -- version
stellar contract invoke --id <ID> --source dev --network local -- \
  get_escrow --escrow_id <64 hex characters> --payer <PAYER ADDRESS>
```

`get_escrow` returns `NotFound` until an escrow has been created.

## Compatibility table (#2028)

The backend constant is `PAYMENT_ESCROW_INTERFACE_VERSION` in
`backend/src/payments/soroban/soroban-contract-version.ts`.

| Interface version | Backend constant | Notes |
|---|---|---|
| 1 | `1` | Initial ABI: `u64` escrow ids, no payer in the key. No longer supported. |
| 2 | `2` | `(payer, escrow_id)` keys, partial releases, token allow-list. Current. |
