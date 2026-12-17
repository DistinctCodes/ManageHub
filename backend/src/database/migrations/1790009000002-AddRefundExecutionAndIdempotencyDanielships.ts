import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddRefundExecutionAndIdempotencyDanielships1790009000002
  implements MigrationInterface
{
  name = 'AddRefundExecutionAndIdempotencyDanielships1790009000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "payment_refunds"
      ADD COLUMN "status" varchar(16) NOT NULL DEFAULT 'pending',
      ADD COLUMN "provider_reference" varchar NULL,
      ADD COLUMN "last_error" text NULL,
      ADD COLUMN "idempotency_key" varchar(128) NULL,
      ADD COLUMN "request_hash" varchar(64) NULL
    `);
    // Refunds that predate this column were executed best-effort already.
    await queryRunner.query(`UPDATE "payment_refunds" SET "status" = 'succeeded'`);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_payment_refunds_payment_idempotency_key"
      ON "payment_refunds" ("payment_id", "idempotency_key")
      WHERE "idempotency_key" IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "uq_payment_refunds_payment_idempotency_key"`,
    );
    await queryRunner.query(`
      ALTER TABLE "payment_refunds"
      DROP COLUMN "request_hash",
      DROP COLUMN "idempotency_key",
      DROP COLUMN "last_error",
      DROP COLUMN "provider_reference",
      DROP COLUMN "status"
    `);
  }
}
