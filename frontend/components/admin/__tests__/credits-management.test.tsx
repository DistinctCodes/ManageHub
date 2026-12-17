import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import AdminCreditsManagement from "../credits-management";

const api = vi.hoisted(() => ({
  adjustCredits: vi.fn().mockResolvedValue({}),
  markPaymentAsTopUp: vi.fn().mockResolvedValue({}),
  sweepPayments: vi.fn().mockResolvedValue({}),
}));

vi.mock("@/lib/admin-api", () => api);
vi.mock("@/components/admin/entity-pickers", () => ({
  UserPicker: ({ onSelect }: { onSelect: (u: object) => void }) => (
    <button type="button" onClick={() => onSelect({ id: "u1", email: "a@b.co" })}>
      pick
    </button>
  ),
}));

describe("AdminCreditsManagement", () => {
  it("sends the adjustment as integer minor units", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AdminCreditsManagement />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByText("pick"));
    fireEvent.change(screen.getByLabelText("Adjustment Amount (+/-)"), {
      target: { value: "-12.5" },
    });
    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "correction" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply Adjustment" }));

    await waitFor(() => expect(api.adjustCredits).toHaveBeenCalled());
    expect(api.adjustCredits.mock.calls[0][0]).toEqual({
      userId: "u1",
      delta: -1250,
      currency: "USD",
      reason: "correction",
      reference: expect.stringMatching(/^adjustment-/),
    });
  });
});
