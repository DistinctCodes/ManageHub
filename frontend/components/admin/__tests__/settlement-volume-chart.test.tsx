import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { SettlementBatch } from "@/lib/admin-api";
import {
  formatAxisAmount,
  formatTooltipAmount,
  groupByCurrency,
  SettlementVolumeChart,
} from "../settlement-volume-chart";

const base: SettlementBatch = {
  id: "b",
  status: "PENDING",
  currency: "USD",
  mode: "DISTRIBUTION",
  splitConfigId: null,
  periodEnd: "2026-01-01T00:00:00Z",
  totalAmount: 0,
  claimedEntryCount: 0,
  notes: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

describe("SettlementVolumeChart", () => {
  beforeAll(() => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  });

  it("charts mixed-currency batches separately instead of summing them", () => {
    render(
      <SettlementVolumeChart
        batches={[
          { ...base, id: "usd", currency: "USD", totalAmount: 12345 },
          { ...base, id: "xlm", currency: "XLM", totalAmount: 67890 },
        ]}
      />,
    );

    expect(screen.getByRole("heading", { name: "USD" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "XLM" })).toBeInTheDocument();
  });

  it("groups by currency then status without adding across currencies", () => {
    const groups = groupByCurrency([
      { ...base, id: "1", currency: "USD", status: "SETTLED", totalAmount: 1000 },
      { ...base, id: "2", currency: "USD", status: "SETTLED", totalAmount: 234 },
      { ...base, id: "3", currency: "USD", status: "PENDING", totalAmount: 50 },
      { ...base, id: "4", currency: "XLM", status: "SETTLED", totalAmount: 67890 },
    ]);

    expect(groups).toEqual([
      {
        currency: "USD",
        data: [
          { status: "SETTLED", totalAmount: 1234 },
          { status: "PENDING", totalAmount: 50 },
        ],
      },
      {
        currency: "XLM",
        data: [{ status: "SETTLED", totalAmount: 67890 }],
      },
    ]);
  });

  it("formats tooltip values in major units for the batch currency", () => {
    expect(formatTooltipAmount(12345, "USD")).toBe("$123.45");
    expect(formatTooltipAmount(12345, "USD")).not.toContain("12345");
  });

  it("formats axis values in major units, abbreviated", () => {
    expect(formatAxisAmount(1234500, "USD")).toBe("12.3k");
  });
});
