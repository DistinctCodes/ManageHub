import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddMxllvUserEmailVerification1790009000000
  implements MigrationInterface
{
  name = 'AddMxllvUserEmailVerification1790009000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "users"
      ADD COLUMN "email_verified_at" TIMESTAMP NULL,
      ADD COLUMN "email_verification_token_hash" varchar NULL,
      ADD COLUMN "email_verification_expires_at" TIMESTAMP NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "users"
      DROP COLUMN "email_verification_expires_at",
      DROP COLUMN "email_verification_token_hash",
      DROP COLUMN "email_verified_at"
    `);
  }
}
