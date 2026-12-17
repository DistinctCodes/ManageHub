import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import {
  assertAmountMatchesBooking,
  assertBookingOwner,
} from './payment-validation.util';

/**
 * #2242 / #2241: server-side checks run at the start of payment initiation.
 * - Ownership: if a `bookings` table exists, the booking must exist and belong
 *   to the caller (403 otherwise). Skipped when the table is absent.
 * - Price: if PAYMENT_BOOKING_PRICE_MINOR is configured, the client amount must
 *   equal it (400 otherwise).
 */
export async function assertBookingPayable(
  manager: EntityManager,
  config: { get(key: string): unknown },
  bookingId: string,
  userId: string,
  amount: number | string,
): Promise<void> {
  const [{ exists }] = await manager.query(
    "SELECT to_regclass('public.bookings') IS NOT NULL AS exists",
  );
  if (exists) {
    const rows = await manager.query(
      'SELECT "userId" FROM bookings WHERE id = $1',
      [bookingId],
    );
    if (!rows.length) throw new NotFoundException('Booking not found');
    assertBookingOwner(rows[0], userId);
  }
  const price = config.get('PAYMENT_BOOKING_PRICE_MINOR') as string | number | undefined;
  if (price !== undefined && price !== '') {
    if (Number.isNaN(Number(price))) {
      throw new BadRequestException('Server booking price is misconfigured');
    }
    assertAmountMatchesBooking(amount, price);
  }
}
