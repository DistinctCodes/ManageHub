import { getReconciliationMetrics } from "@/lib/payments-api";

export const PAYMENT_METRICS_REFETCH_INTERVAL = 30_000;

export const fetchPaymentMetrics = getReconciliationMetrics;
