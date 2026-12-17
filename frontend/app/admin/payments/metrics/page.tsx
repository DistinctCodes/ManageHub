"use client";

import { RequireAdmin } from "@/components/admin/require-admin";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, RefreshCw, } from "lucide-react";
import {
  fetchPaymentMetrics,
  PAYMENT_METRICS_REFETCH_INTERVAL,
} from "@/lib/payment-metrics";

export default function AdminPaymentMetricsPage() {
  return (
    <RequireAdmin>
      <PaymentMetricsDashboard />
    </RequireAdmin>
  );
}

function PaymentMetricsDashboard() {
  const metrics = useQuery({
    queryKey: ["payment-metrics"],
    queryFn: () => fetchPaymentMetrics(),
    refetchInterval: PAYMENT_METRICS_REFETCH_INTERVAL,
    refetchIntervalInBackground: false,
  });
  const { data, error, isError, isFetching, isLoading, refetch } = metrics;
  const errorMessage =
    error instanceof Error ? error.message : "An unexpected error occurred.";

  if (isLoading) {
    return (
      <div className="flex h-96 items-center justify-center">
        <RefreshCw className="h-8 w-8 animate-spin text-indigo-600" />
      </div>
    );
  }

  if (isError && !data) {
    return (
      <div className="rounded-lg bg-red-50 p-4 border border-red-200 text-red-700 flex items-center gap-3" role="alert">
        <AlertCircle className="h-5 w-5" />
        <span>{errorMessage}</span>
      </div>
    );
  }

  if (!data) {
    return null;
  }

  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Payment Metrics Dashboard</h1>
          <p className="text-sm text-gray-500">Payment reconciliation health.</p>
        </div>
        <button
          type="button"
          onClick={() => refetch()}
          disabled={isFetching}
          className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-md hover:bg-gray-50 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
          {isFetching ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {isError && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800" role="alert">
          Showing the last successful snapshot. Refresh failed: {errorMessage}
        </div>
      )}

      <dl className="grid grid-cols-1 gap-5 sm:grid-cols-3">
        {[
          ["Manual review queue", data.manualReviewQueueDepth.toLocaleString()],
          ["Alert threshold", data.alertThreshold.toLocaleString()],
          ["Status", data.alerting ? "Alerting" : "Healthy"],
        ].map(([label, value]) => (
          <div key={label} className="bg-white shadow rounded-lg p-5 border border-gray-200">
            <dt className="text-sm font-medium text-gray-500">{label}</dt>
            <dd className="text-lg font-semibold text-gray-900">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}