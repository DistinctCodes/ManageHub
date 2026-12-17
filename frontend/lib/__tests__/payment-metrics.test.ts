import { afterEach, describe, expect, it, vi } from "vitest";

import {
  fetchPaymentMetrics,
  PAYMENT_METRICS_REFETCH_INTERVAL,
} from "../payment-metrics";

describe("payment-metrics", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("configures a 30-second refresh interval", () => {
    expect(PAYMENT_METRICS_REFETCH_INTERVAL).toBe(30_000);
  });

  it("fetches from the API base URL with the session cookie", async () => {
    const metrics = {
      manualReviewQueueDepth: 2,
      alertThreshold: 10,
      alerting: false,
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(metrics), {
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchPaymentMetrics()).resolves.toEqual(metrics);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/^https?:\/\/.+\/payments\/admin\/metrics$/);
    expect(init).toMatchObject({ credentials: "include" });
  });
});
