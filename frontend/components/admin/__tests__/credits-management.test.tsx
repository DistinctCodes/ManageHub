import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
  beforeEach(() => {
    vi.clearAllMocks();
  });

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

  it("requires in-app dialog confirmation before triggering a global payment sweep", async () => {
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AdminCreditsManagement />
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Execute Global Sweep" }));

    const dialog = screen.getByRole("dialog", { name: "Trigger Global Payment Sweep" });
    expect(dialog).toBeInTheDocument();
    expect(api.sweepPayments).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Trigger Global Payment Sweep" })).not.toBeInTheDocument();
    expect(api.sweepPayments).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Execute Global Sweep" }));
    const reopenedDialog = screen.getByRole("dialog", { name: "Trigger Global Payment Sweep" });
    await user.click(within(reopenedDialog).getByRole("button", { name: "Execute Global Sweep" }));

    await waitFor(() => expect(api.sweepPayments).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog", { name: "Trigger Global Payment Sweep" })).not.toBeInTheDocument();
  });

  it("closes the sweep confirmation dialog on Escape without sweeping", async () => {
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AdminCreditsManagement />
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Execute Global Sweep" }));
    expect(screen.getByRole("dialog", { name: "Trigger Global Payment Sweep" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Trigger Global Payment Sweep" })).not.toBeInTheDocument();
    expect(api.sweepPayments).not.toHaveBeenCalled();
  });
});
