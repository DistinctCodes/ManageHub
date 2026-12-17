import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSettlementBatchApproval1790009000000 implements MigrationInterface {
  name = 'AddSettlementBatchApproval1790009000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "settlement_batches" ADD "created_by" uuid, ADD "approved_by" uuid`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "settlement_batches" DROP COLUMN "approved_by", DROP COLUMN "created_by"`,
    );
  }
}
