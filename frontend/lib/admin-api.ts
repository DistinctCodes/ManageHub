"use client";

import { request } from "@/lib/http";

export type LedgerAccountKind =
  | "USER"
  | "TREASURY"
  | "REVENUE"
  | "PLATFORM_FEE"
  | "HUB_OPERATOR"
  | "REFERRAL";

export type SettlementBatchStatus =
  | "PENDING"
  | "IN_PROGRESS"
  | "SETTLED"
  | "PARTIALLY_SETTLED"
  | "FAILED"
  | "ABANDONED";

export type SettlementBatchMode = "DISTRIBUTION" | "NET_PAYABLE";

export interface AdminUser {
  id: string;
  email: string;
  role: "user" | "admin";
}

export interface LedgerAccount {
  id: string;
  kind: LedgerAccountKind;
  ownerId: string | null;
  currency: string;
  balance: number;
  overdraftLimit: number;
  externalPayoutAddress: string | null;
  frozen: boolean;
  label: string | null;
}

export interface LedgerAccountPage {
  data: LedgerAccount[];
  nextCursor: string | null;
}

export interface CreateLedgerAccountInput {
  kind: LedgerAccountKind;
  ownerId?: string;
  currency?: string;
  overdraftLimit?: number;
  externalPayoutAddress?: string;
  label?: string;
}

export interface UpdateLedgerAccountInput {
  overdraftLimit?: number;
  externalPayoutAddress?: string;
  frozen?: boolean;
  label?: string;
}

export interface LedgerIntegrityReport {
  accountsChecked: number;
  balanceDrift: Array<{
    accountId: string;
    materialized: number;
    derived: number;
  }>;
  unbalancedTransactions: Array<{
    transactionId: string;
    debits: number;
    credits: number;
  }>;
}

export interface RevenueSplitRecipient {
  id: string;
  label: string;
  basisPoints: number;
  accountId: string | null;
  externalAddress: string | null;
  sortOrder: number;
}

export interface RevenueSplitConfig {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  recipients: RevenueSplitRecipient[];
  totalBasisPoints: number;
  createdAt: string;
}

export type PaymentCreditApplicationKind = "TOP_UP" | "REVENUE_SPLIT";

export interface PaymentCreditApplication {
  id: string;
  paymentId: string;
  kind: PaymentCreditApplicationKind;
  splitConfigId: string | null;
  ledgerTransactionId: string | null;
  appliedAt: string | null;
  lastError: string | null;
}

export interface SplitRecipientInput {
  label: string;
  basisPoints: number;
  accountId?: string;
  externalAddress?: string;
  sortOrder?: number;
}

export interface SplitPreview {
  amount: number;
  allocatedTotal: number;
  shares: Array<{
    recipientId: string;
    label: string;
    basisPoints: number;
    amount: number;
    remainderUnits: number;
  }>;
}

export interface SettlementBatch {
  id: string;
  status: SettlementBatchStatus;
  currency: string;
  mode: SettlementBatchMode;
  splitConfigId: string | null;
  periodEnd: string;
  totalAmount: number;
  claimedEntryCount: number;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SettlementPayout {
  id: string;
  label: string;
  accountId: string | null;
  externalAddress: string | null;
  basisPoints: number | null;
  amount: number;
  currency: string;
  status: string;
  idempotencyKey: string;
  onChainReference: string | null;
  ledgerTransactionId: string | null;
  attempts: number;
  lastError: string | null;
  confirmedAt: string | null;
}

export interface KeyRotationStatus {
  activeKeyId: string;
  configuredKeyIds: string[];
  keys: Array<{ keyId: string; count: number }>;
}

export interface KeyRotationSummary {
  fromKeyId: string;
  toKeyId: string;
  rotated: number;
  failed: number;
  remaining: number;
}

export interface RotateKeysInput {
  fromKeyId: string;
  toKeyId: string;
  batchSize?: number;
  maxBatches?: number;
}

export interface LedgerEntry {
  id: string;
  transactionId: string;
  accountId: string;
  direction: string;
  amount: number;
  currency: string;
  settlementBatchId: string | null;
  settledAt: string | null;
  createdAt: string;
}

export interface SettlementBatchBreakdown {
  batch: SettlementBatch;
  payouts: SettlementPayout[];
  entries: LedgerEntry[];
  onChainReferences: Array<{ payoutId: string; reference: string }>;
}

function adminFetch<T>(path: string, init?: RequestInit): Promise<T> {
  return request<T>(path, {
    service: "admin",
    method: init?.method,
    body: init?.body,
    fallbackMessage: (status) => `Admin request failed (${status})`,
  });
}

// ── ledger accounts (FE-111) ─────────────────────────────────────────────

export function listAccounts(
  currency?: string,
  cursor?: string,
  limit?: number,
): Promise<LedgerAccountPage> {
  const params = new URLSearchParams();
  if (currency) params.set("currency", currency);
  if (cursor) params.set("cursor", cursor);
  if (limit) params.set("limit", String(limit));
  const serialized = params.toString();
  const query = serialized ? `?${serialized}` : "";
  return adminFetch<LedgerAccountPage>(`/credits/admin/accounts${query}`);
}

export function searchUsers(query: string): Promise<AdminUser[]> {
  return adminFetch<AdminUser[]>(
    `/auth/users/search?email=${encodeURIComponent(query)}`,
  );
}

export function updateUserRole(
  userId: string,
  role: AdminUser["role"],
): Promise<AdminUser> {
  return adminFetch<AdminUser>(`/auth/users/${encodeURIComponent(userId)}/role`, {
    method: "PATCH",
    body: JSON.stringify({ role }),
  });
}

export function createAccount(
  input: CreateLedgerAccountInput,
): Promise<LedgerAccount> {
  return adminFetch<LedgerAccount>("/credits/admin/accounts", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateAccount(
  id: string,
  input: UpdateLedgerAccountInput,
): Promise<LedgerAccount> {
  return adminFetch<LedgerAccount>(`/credits/admin/accounts/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

// ── ledger integrity (FE-112) ────────────────────────────────────────────

export function checkIntegrity(
  currency?: string,
): Promise<LedgerIntegrityReport> {
  const query = currency ? `?currency=${encodeURIComponent(currency)}` : "";
  return adminFetch<LedgerIntegrityReport>(
    `/credits/admin/ledger/integrity${query}`,
  );
}

// ── revenue splits (FE-113) ──────────────────────────────────────────────

export function listSplits(): Promise<RevenueSplitConfig[]> {
  return adminFetch<RevenueSplitConfig[]>("/credits/admin/splits");
}

export function createSplit(
  input: {
    name: string;
    description?: string;
    recipients: SplitRecipientInput[];
  },
): Promise<RevenueSplitConfig> {
  return adminFetch<RevenueSplitConfig>("/credits/admin/splits", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function setSplitActive(
  id: string,
  active: boolean,
): Promise<RevenueSplitConfig> {
  return adminFetch<RevenueSplitConfig>(
    `/credits/admin/splits/${id}/active`,
    { method: "POST", body: JSON.stringify({ active }) },
  );
}

export function replaceSplitRecipients(
  id: string,
  recipients: SplitRecipientInput[],
): Promise<RevenueSplitConfig> {
  return adminFetch<RevenueSplitConfig>(
    `/credits/admin/splits/${id}/recipients`,
    { method: "PUT", body: JSON.stringify({ recipients }) },
  );
}

export function previewSplit(
  configId: string,
  amount: number,
): Promise<SplitPreview> {
  return adminFetch<SplitPreview>("/credits/admin/splits/preview", {
    method: "POST",
    body: JSON.stringify({ configId, amount }),
  });
}

// ── settlement (FE-114) ──────────────────────────────────────────────────

export function runSettlement(): Promise<unknown> {
  return adminFetch<unknown>("/credits/admin/settlement/run", {
    method: "POST",
  });
}

export function listBatches(
  status?: SettlementBatchStatus,
): Promise<SettlementBatch[]> {
  const query = status ? `?status=${encodeURIComponent(status)}` : "";
  return adminFetch<SettlementBatch[]>(
    `/credits/admin/settlement/batches${query}`,
  );
}

export function getBatchBreakdown(
  id: string,
): Promise<SettlementBatchBreakdown> {
  return adminFetch<SettlementBatchBreakdown>(
    `/credits/admin/settlement/batches/${id}`,
  );
}

export function executeBatch(
  id: string,
): Promise<SettlementBatch> {
  return adminFetch<SettlementBatch>(
    `/credits/admin/settlement/batches/${id}/execute`,
    { method: "POST" },
  );
}

export function retryBatch(
  id: string,
): Promise<SettlementBatch> {
  return adminFetch<SettlementBatch>(
    `/credits/admin/settlement/batches/${id}/retry`,
    { method: "POST" },
  );
}

export function abandonBatch(
  id: string,
  reason: string,
): Promise<SettlementBatch> {
  return adminFetch<SettlementBatch>(
    `/credits/admin/settlement/batches/${id}/abandon`,
    { method: "POST", body: JSON.stringify({ reason }) },
  );
}

export function getPaymentCreditApplication(
  paymentId: string,
): Promise<PaymentCreditApplication | null> {
  return adminFetch<PaymentCreditApplication | null>(
    `/credits/admin/payments/${paymentId}/credit-application`,
  );
}

export function attachSplitConfig(
  paymentId: string,
  splitConfigId: string,
): Promise<PaymentCreditApplication> {
  return adminFetch<PaymentCreditApplication>(
    `/credits/admin/payments/${paymentId}/split-config`,
    { method: "POST", body: JSON.stringify({ splitConfigId }) },
  );
}

export const attachSplitConfigToPayment = attachSplitConfig;

export function getKeyRotationStatus(): Promise<KeyRotationStatus> {
  return adminFetch<KeyRotationStatus>("/wallets/admin/key-rotation");
}

export function rotateKeys(
  input: RotateKeysInput,
): Promise<KeyRotationSummary> {
  return adminFetch<KeyRotationSummary>("/wallets/admin/key-rotation", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export const rotateWalletKeys = rotateKeys;

export {
  listPayments,
  getReconciliationMetrics,
  listReconciliationRuns,
} from "@/lib/payments-api";
export type {
  PaymentPage,
  PaymentListFilters,
  ReconciliationMetrics,
  ReconciliationRun,
} from "@/lib/payments-api";

// ── manual credit actions ────────────────────────────────────────────────

export interface AdjustCreditsInput {
  userId: string;
  /** Signed integer in minor units. */
  delta: number;
  currency: string;
  reference: string;
  reason: string;
}

export function adjustCredits(input: AdjustCreditsInput): Promise<unknown> {
  return request("/credits/admin/adjustments", {
    service: "admin",
    method: "POST",
    body: input,
  });
}

export function markPaymentAsTopUp(paymentId: string): Promise<unknown> {
  return request(
    `/credits/admin/payments/${encodeURIComponent(paymentId)}/top-up`,
    { service: "admin", method: "POST" },
  );
}

export function sweepPayments(): Promise<unknown> {
  return request("/credits/admin/payments/sweep", {
    service: "admin",
    method: "POST",
  });
}
// -- audit actions (admin) ------------------------------------------------

export interface AuditAction {
  id: string;
  action: string;
  actorId: string | null;
  actorEmail?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  createdAt: string;
  metadata?: Record<string, unknown> | null;
}

export interface AuditActionPage {
  data: AuditAction[];
  nextCursor?: string | null;
}

export function listAuditActions(params?: {
  action?: string;
  from?: string;
  to?: string;
  cursor?: string;
  limit?: number;
}): Promise<AuditActionPage> {
  const search = new URLSearchParams();
  if (params?.action) search.set("action", params.action);
  if (params?.from) search.set("from", params.from);
  if (params?.to) search.set("to", params.to);
  if (params?.cursor) search.set("cursor", params.cursor);
  if (params?.limit) search.set("limit", String(params.limit));
  const query = search.toString();
  return adminFetch<AuditActionPage>(`/admin/audit/actions${query ? `?${query}` : ""}`);
}
