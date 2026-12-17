// Helpers for the new-payment form and the return page (#2318, #2319, #2320).

export const RAIL_LABELS: Record<string, { label: string; description: string }> = {
  STELLAR_CUSTODIAL: {
    label: 'Stellar (custodial)',
    description: 'Paid from a wallet we hold for you',
  },
  STELLAR_EXTERNAL: {
    label: 'Stellar (external wallet)',
    description: 'Paid from your own Stellar wallet',
  },
};

export function railLabel(rail: string): string {
  return RAIL_LABELS[rail]?.label ?? rail;
}

// Convert a major-unit amount ("12.50") to integer minor units using the currency exponent.
export function toMinorUnits(amount: string, exponent: number): number {
  const [whole, frac = ''] = amount.trim().split('.');
  if (!/^\d+$/.test(whole) || !/^\d*$/.test(frac) || frac.length > exponent) {
    throw new Error('Invalid amount');
  }
  return Number(whole + frac.padEnd(exponent, '0'));
}

// Combine an external abort signal with a request timeout, so the timeout really cancels fetch.
export function combineSignals(external: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const abort = () => {
    clearTimeout(timer);
    controller.abort();
  };
  if (external?.aborted) abort();
  else external?.addEventListener('abort', abort, { once: true });
  controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  return controller.signal;
}

// Call an imported API function directly; no `typeof fn === 'function'` guard that hides wiring bugs.
export function callApi<T>(fn: () => Promise<T>): Promise<T> {
  return fn();
}
