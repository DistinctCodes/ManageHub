// Copied from contracts/shared/error-codes.ts by scripts/sync-contract-errors.js.
// Do not edit by hand: the backend image is built without contracts/.

/** Error codes returned by the payment_escrow contract. */
export enum PaymentEscrowError {
  NotFound = 1,
  AlreadyResolved = 2,
  InvalidAmount = 3,
  AlreadyExists = 4,
  ArithmeticOverflow = 5,
  AlreadyReleased = 6,
  AlreadyRefunded = 7,
  AlreadyInitialized = 10,
  NotInitialized = 11,
  Unauthorized = 12,
  Paused = 13,
  NoPendingAdmin = 14,
  AmountExceedsEscrow = 20,
  NothingToRefund = 21,
  TokenNotAllowed = 22,
  TransferShortfall = 23,
}
