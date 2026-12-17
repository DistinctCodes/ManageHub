import { request } from "@/lib/http";

export type PaymentRail = "FIAT" | "STELLAR_CUSTODIAL" | "STELLAR_EXTERNAL";

export type PaymentStatus =
  | "INITIATED"
  | "AWAITING_CONFIRMATION"
  | "CONFIRMED"
  | "FAILED"
  | "EXPIRED"
  | "REFUNDED"
  | "PARTIALLY_REFUNDED"
  | "MANUAL_REVIEW"
  | "DISPUTED"
  | "VOIDED"
  | "CANCELLED";

export interface Payment {
  id: string;
  bookingId: string;
  userId: string;
  amount: number;
  currency: string;
  currencyExponent?: number;
  rail: PaymentRail;
  status: PaymentStatus;
  provider: string | null;
  providerReference: string | null;
  expiresAt: string | null;
  failureReason: string | null;
  reconciliationAttempts: number;
  manualReviewReason: string | null;
  refundedAmount: number;
  remainingAmount: number;
  refunds?: Refund[];
  createdAt: string;
  updatedAt: string;
}

export interface InitiatePaymentInput {
  bookingId: string;
  amount: number;
  currency: string;
  rail: PaymentRail;
  provider?: string;
  metadata?: Record<string, unknown>;
}

export interface MeteredUsageEvent {
  id: string;
  userId: string;
  resource: string;
  units: number;
  unitPrice: number;
  amount: number;
  currency: string;
  usageReference: string;
  ledgerTransactionId: string;
  createdAt: string;
  charged?: boolean;
}

export interface LedgerTransaction {
  id: string;
  kind: string;
  reference: string;
  currency: string;
  amount: number;
  description: string | null;
  createdAt: string;
}

export interface ChargeCreditsResponse {
  transaction: LedgerTransaction;
  posted: boolean;
  balanceAfter: number;
  currency: string;
}

export interface Refund {
  id: string;
  paymentId: string;
  amount: number;
  reason: string;
  actorId: string | null;
  createdAt: string;
}

export interface RequestRefundResponse {
  payment: Payment;
  refund: Refund;
}

export interface ManualReviewPage {
  items: Payment[];
  total: number;
}

export interface PaymentPage {
  items: Payment[];
  total: number;
}

export interface PaymentListFilters {
  id?: string;
  userId?: string;
  bookingId?: string;
  status?: PaymentStatus;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export interface ReconciliationMetrics {
  manualReviewQueueDepth: number;
  alertThreshold: number;
  alerting: boolean;
}

export interface ReconciliationRun {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  candidates: number;
  resolved: number;
  pending: number;
  providerErrors: number;
  escalatedToManualReview: number;
  expiredSwept: number;
  outcome: "succeeded" | "failed" | null;
  error: string | null;
  details: Record<string, unknown> | null;
}

export interface PaymentCursorPage {
  data: Payment[];
  nextCursor: string | null;
}

export interface GetPaymentsOptions {
  cursor?: string | null;
  limit?: number;
  status?: PaymentStatus | "";
  from?: string;
  to?: string;
}

function apiFetch<T>(
  path: string,
  init?: RequestInit,
  idempotencyKey?: string,
): Promise<T> {
  return request<T>(path, {
    service: "payments",
    method: init?.method,
    body: init?.body,
    idempotencyKey,
    // One extra attempt for idempotent methods on network errors or
    // transient response statuses; request() limits it to GET.
    retriable: true,
  });
}

// ── payments (FE-102) ────────────────────────────────────────────────────

export function initiatePayment(
  input: InitiatePaymentInput,
  idempotencyKey: string,
): Promise<Payment & { checkoutUrl?: string | null }> {
  return apiFetch<Payment & { checkoutUrl?: string | null }>("/payments/initiate", {
    method: "POST",
    body: JSON.stringify(input),
  }, idempotencyKey);
}

export function getPayments(): Promise<Payment[]> {
  return apiFetch<Payment[]>("/payments");
}

export function getPaymentsPage(
  options: GetPaymentsOptions = {},
): Promise<PaymentCursorPage> {
  const params = new URLSearchParams();
  if (options.cursor) params.set("cursor", options.cursor);
  if (options.limit) params.set("limit", String(options.limit));
  if (options.status) params.set("status", options.status);
  if (options.from) params.set("from", options.from);
  if (options.to) params.set("to", options.to);
  const query = params.toString();
  return apiFetch<PaymentCursorPage>(
    `/payments/page${query ? `?${query}` : ""}`,
  );
}

export function getPayment(id: string): Promise<Payment> {
  return apiFetch<Payment>(`/payments/${id}`);
}

export function listPayments(
  filters: PaymentListFilters = {},
): Promise<PaymentPage> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== null && value !== "") {
      params.set(key, String(value));
    }
  }
  const query = params.toString();
  return apiFetch<PaymentPage>(`/payments${query ? `?${query}` : ""}`);
}

export function verifyPaymentReturn(
  id: string,
): Promise<{ payment: Payment; verified: boolean }> {
  return apiFetch<{ payment: Payment; verified: boolean }>(
    `/payments/${id}/verify-return`,
    { method: "POST" },
  );
}

export function cancelPayment(id: string): Promise<Payment> {
  return apiFetch<Payment>(`/payments/${id}/cancel`, { method: "POST" });
}

// ── metered usage (FE-109) ───────────────────────────────────────────────

export interface MeteredUsagePage {
  data: MeteredUsageEvent[];
  nextCursor: string | null;
}

export interface ListMyUsageOptions {
  cursor?: string;
  from?: string;
  to?: string;
  limit?: number;
}

export function listMyUsage({
  cursor,
  from,
  to,
  limit = 20,
}: ListMyUsageOptions = {}): Promise<MeteredUsagePage> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) params.set("cursor", cursor);
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  return apiFetch<MeteredUsagePage>(`/credits/usage?${params.toString()}`);
}

export function listManualReviewPayments(
  limit = 25,
  offset = 0,
): Promise<ManualReviewPage> {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  return apiFetch<ManualReviewPage>(
    `/payments/admin/manual-review?${params.toString()}`,
  );
}

export function getReconciliationMetrics(): Promise<ReconciliationMetrics> {
  return apiFetch<ReconciliationMetrics>("/payments/admin/metrics");
}

export function listReconciliationRuns(
  limit = 1,
): Promise<ReconciliationRun[]> {
  return apiFetch<ReconciliationRun[]>(
    `/payments/admin/reconciliation-runs?limit=${limit}`,
  );
}

// ── admin payment actions (FE-104 / FE-106) ──────────────────────────────

export function forceReconcilePayment(
  id: string,
): Promise<Payment> {
  return apiFetch<Payment>(
    `/payments/admin/${id}/force-reconcile`,
    { method: "POST" },
  );
}

export function resolvePaymentManually(
  id: string,
  resolution: string,
): Promise<Payment> {
  return apiFetch<Payment>(
    `/payments/admin/${id}/resolve-manually`,
    { method: "POST", body: JSON.stringify({ resolution }) },
  );
}

export function voidPayment(
  id: string,
  reason: string,
): Promise<Payment> {
  return apiFetch<Payment>(
    `/payments/admin/${id}/void`,
    { method: "POST", body: JSON.stringify({ reason }) },
  );
}

// ── refunds (FE-107) ─────────────────────────────────────────────────────

export function requestRefund(
  paymentId: string,
  amount: number,
  reason: string,
): Promise<RequestRefundResponse> {
  return apiFetch<RequestRefundResponse>(
    `/payments/admin/${paymentId}/refunds`,
    { method: "POST", body: JSON.stringify({ amount, reason }) },
  );
}

// ── charge credits (FE-110) ──────────────────────────────────────────────

export function chargeCredits(
  input: {
    userId: string;
    amount: number;
    reference: string;
    reason: string;
    currency?: string;
    metadata?: Record<string, unknown>;
  },
): Promise<ChargeCreditsResponse> {
  return apiFetch<ChargeCreditsResponse>("/credits/charge", {
    method: "POST",
    body: JSON.stringify(input),
  });
}
