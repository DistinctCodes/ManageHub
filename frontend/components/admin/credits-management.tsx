// components/admin/credits-management.tsx
'use client';

import React, { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Sliders, ArrowUpRight, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { UserPicker } from '@/components/admin/entity-pickers';
import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { adjustCredits, markPaymentAsTopUp, sweepPayments } from '@/lib/admin-api';
import { minorUnitDecimals } from '@/lib/utils';

export default function AdminCreditsManagement() {
  const [userId, setUserId] = useState('');
  const [userEmail, setUserEmail] = useState('');
  const [adjustmentAmount, setAdjustmentAmount] = useState('');
  const [adjustmentReason, setAdjustmentReason] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [paymentId, setPaymentId] = useState('');
  const [confirmSweepOpen, setConfirmSweepOpen] = useState(false);
  // Kept until success or an edit, so a retry cannot post twice.
  const reference = useRef<string | null>(null);

  const onError = (err: Error) => toast.error(err.message);

  const adjustment = useMutation({
    mutationFn: adjustCredits,
    onSuccess: () => {
      toast.success('Manual credit adjustment applied successfully.');
      reference.current = null;
      setUserId('');
      setUserEmail('');
      setAdjustmentAmount('');
      setAdjustmentReason('');
    },
    onError,
  });
  const topUp = useMutation({
    mutationFn: markPaymentAsTopUp,
    onSuccess: () => {
      toast.success('Payment marked as a credit top-up.');
      setPaymentId('');
    },
    onError,
  });
  const sweep = useMutation({
    mutationFn: sweepPayments,
    onSuccess: () => toast.success('Payment sweep executed successfully.'),
    onError,
  });
  const loading = adjustment.isPending || topUp.isPending || sweep.isPending;

  const edit = (set: (value: string) => void) => (value: string) => {
    reference.current = null;
    set(value);
  };

  const handleManualAdjustment = (e: React.FormEvent) => {
    e.preventDefault();
    const delta = Math.round(
      Number(adjustmentAmount) * 10 ** minorUnitDecimals(currency),
    );
    if (!delta) {
      toast.error('Enter a non-zero amount.');
      return;
    }
    reference.current ??= `adjustment-${crypto.randomUUID()}`;
    adjustment.mutate({
      userId,
      delta,
      currency,
      reason: adjustmentReason,
      reference: reference.current,
    });
  };

  const handlePaymentTopUp = (e: React.FormEvent) => {
    e.preventDefault();
    topUp.mutate(paymentId);
  };

  const handleTriggerSweep = () => {
    setConfirmSweepOpen(true);
  };

  const handleConfirmSweep = () => {
    setConfirmSweepOpen(false);
    sweep.mutate();
  };

  return (
    <div className="space-y-6 p-6 max-w-4xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Admin Credits & Payment Management</h1>
        <p className="text-sm text-gray-500">Execute manual adjustments, top-ups, and sweeping operations.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Manual Credit Adjustments */}
        <div className="bg-white p-5 rounded-lg shadow border border-gray-200">
          <h2 className="text-lg font-medium text-gray-900 mb-4 flex items-center gap-2">
            <Sliders className="h-5 w-5 text-indigo-600" />
            Manual Credit Adjustment
          </h2>
          <form onSubmit={handleManualAdjustment} className="space-y-4">
            <UserPicker
              value={userId}
              selectedLabel={userEmail || null}
              onSelect={(user) => {
                reference.current = null;
                setUserId(user.id);
                setUserEmail(user.email);
              }}
            />
            <div>
              <label htmlFor="adjustment-amount" className="block text-sm font-medium text-gray-700">Adjustment Amount (+/-)</label>
              <input
                id="adjustment-amount"
                type="number"
                step="any"
                value={adjustmentAmount}
                onChange={(e) => edit(setAdjustmentAmount)(e.target.value)}
                className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md text-sm"
                required
              />
            </div>
            <div>
              <label htmlFor="adjustment-currency" className="block text-sm font-medium text-gray-700">Currency</label>
              <input
                id="adjustment-currency"
                value={currency}
                onChange={(e) => edit(setCurrency)(e.target.value.toUpperCase())}
                maxLength={3}
                className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md text-sm"
                required
              />
            </div>
            <div>
              <label htmlFor="adjustment-reason" className="block text-sm font-medium text-gray-700">Reason</label>
              <input
                id="adjustment-reason"
                type="text"
                value={adjustmentReason}
                onChange={(e) => edit(setAdjustmentReason)(e.target.value)}
                className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md text-sm"
                required
              />
            </div>
            <button
              type="submit"
              disabled={loading || !userId}
              className="w-full px-4 py-2 bg-indigo-600 text-white rounded-md text-sm font-medium hover:bg-indigo-700 disabled:opacity-50"
            >
              Apply Adjustment
            </button>
          </form>
        </div>

        {/* Payment Top-Up & Sweeps */}
        <div className="space-y-6">
          <div className="bg-white p-5 rounded-lg shadow border border-gray-200">
            <h2 className="text-lg font-medium text-gray-900 mb-4 flex items-center gap-2">
              <ArrowUpRight className="h-5 w-5 text-indigo-600" />
              Payment Top-Up
            </h2>
            <form onSubmit={handlePaymentTopUp} className="space-y-4">
              <div>
                <label htmlFor="payment-id" className="block text-sm font-medium text-gray-700">Payment ID</label>
                <input
                  id="payment-id"
                  type="text"
                  value={paymentId}
                  onChange={(e) => setPaymentId(e.target.value)}
                  className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md text-sm"
                  required
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full px-4 py-2 bg-indigo-600 text-white rounded-md text-sm font-medium hover:bg-indigo-700 disabled:opacity-50"
              >
                Mark as Top-Up
              </button>
            </form>
          </div>

          <div className="bg-white p-5 rounded-lg shadow border border-gray-200">
            <h2 className="text-lg font-medium text-gray-900 mb-2 flex items-center gap-2">
              <RefreshCw className="h-5 w-5 text-amber-600" />
              Payment Sweep
            </h2>
            <p className="text-sm text-gray-500 mb-4">Trigger an immediate manual sweep across pending payment gateways.</p>
            <button
              type="button"
              onClick={handleTriggerSweep}
              disabled={loading}
              className="w-full px-4 py-2 bg-amber-600 text-white rounded-md text-sm font-medium hover:bg-amber-700 disabled:opacity-50"
            >
              Execute Global Sweep
            </button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmSweepOpen}
        title="Trigger Global Payment Sweep"
        description="Are you sure you want to trigger a global payment sweep? This will sweep pending payment gateways immediately."
        confirmLabel="Execute Global Sweep"
        pending={sweep.isPending}
        onConfirm={handleConfirmSweep}
        onCancel={() => setConfirmSweepOpen(false)}
      />
    </div>
  );
}
