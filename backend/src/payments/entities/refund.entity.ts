import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { RefundExecutionStatus } from '../refund-execution.util';

/**
 * Append-only refund ledger (issue #1572) — a Payment can have many Refund
 * rows (partial refunds), so "amount refunded" is always
 * SUM(refunds.amount) for a payment, never a single boolean on Payment
 * itself. Presence of a row here means the refund was accepted into the
 * ledger atomically (see RefundsService); there is no separate pending
 * state because provider-side execution is best-effort/logged after the
 * ledger commit, not modeled as its own lifecycle in this MVP.
 */
@Entity('payment_refunds')
@Index('uq_payment_refunds_payment_idempotency_key', ['paymentId', 'idempotencyKey'], {
  unique: true,
  where: '"idempotency_key" IS NOT NULL',
})
export class Refund {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid', name: 'payment_id' })
  paymentId: string;

  /** Minor units — same convention as Payment#amount. */
  @Column({
    type: 'bigint',
    transformer: { to: (v: number) => v, from: (v: string) => parseInt(v, 10) },
  })
  amount: number;

  @Column({ type: 'text' })
  reason: string;

  /** Null for a system/automated refund; the admin's user id otherwise. */
  @Column({ type: 'uuid', name: 'actor_id', nullable: true })
  actorId: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  /** Provider-side execution state (issue #2244). */
  @Column({
    type: 'varchar',
    length: 16,
    default: RefundExecutionStatus.PENDING,
  })
  status: RefundExecutionStatus;

  @Column({ type: 'varchar', name: 'provider_reference', nullable: true })
  providerReference: string | null;

  @Column({ type: 'text', name: 'last_error', nullable: true })
  lastError: string | null;

  /** Client-supplied Idempotency-Key (issue #2245). */
  @Column({ type: 'varchar', length: 128, name: 'idempotency_key', nullable: true })
  idempotencyKey: string | null;

  @Column({ type: 'varchar', length: 64, name: 'request_hash', nullable: true })
  requestHash: string | null;
}
