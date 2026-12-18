"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { io, type Socket } from "socket.io-client";
import { getApiBaseUrl } from "@/lib/env";
import type { Payment } from "@/lib/payments-api";

/** Poll when the socket is silent for this long while connected. */
const POLL_FALLBACK_MS = 60_000;
/** Poll faster while disconnected so status catches up sooner. */
const DISCONNECTED_POLL_MS = 5_000;

interface PaymentUpdateEvent {
  paymentId: string;
  status: Payment["status"];
}

function resolveApiOrigin(): string {
  try {
    const base = getApiBaseUrl();
    if (base) return new URL(base).origin;
  } catch {
    // Fall back to the current origin when env config is invalid.
  }
  if (typeof window !== "undefined") return window.location.origin;
  return "";
}

/**
 * Subscribes to the backend `/payments` gateway and keeps the React Query
 * cache for `["payments", "detail", paymentId]` in sync. If the socket is
 * disconnected the query is refetched every 5 seconds; while connected, it is
 * refetched when no event arrives for 60 seconds.
 */
export function usePaymentStatus(paymentId: string, accessToken: string | null): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!paymentId) return;

    const queryKey = ["payments", "detail", paymentId];
    let lastEventAt = Date.now();
    const apiOrigin = resolveApiOrigin();

    const socket: Socket = io(`${apiOrigin}/payments`, {
      auth: accessToken ? { token: accessToken } : {},
      withCredentials: true,
      transports: ["websocket"],
    });

    const refetchNow = () => {
      lastEventAt = Date.now();
      void queryClient.invalidateQueries({ queryKey });
    };

    socket.on("connect", () => {
      socket.emit("subscribe", paymentId);
    });

    socket.on("payment:update", (event: PaymentUpdateEvent) => {
      if (event?.paymentId !== paymentId) return;
      lastEventAt = Date.now();
      queryClient.setQueryData<Payment | undefined>(queryKey, (current) =>
        current ? { ...current, status: event.status } : current,
      );
      void queryClient.invalidateQueries({ queryKey });
    });

    socket.on("connection:error", () => {
      refetchNow();
    });
    socket.on("subscribe:error", () => {
      refetchNow();
    });

    const timer = setInterval(() => {
      const disconnected = !socket.connected;
      const stale = Date.now() - lastEventAt >= POLL_FALLBACK_MS;
      if (disconnected || stale) {
        refetchNow();
      }
    }, DISCONNECTED_POLL_MS);

    return () => {
      clearInterval(timer);
      socket.disconnect();
    };
  }, [paymentId, accessToken, queryClient]);
}
