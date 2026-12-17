import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUserDisabledAtEniolaAgoro1790099270000
  implements MigrationInterface
{
  name = 'AddUserDisabledAtEniolaAgoro1790099270000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "users"
      ADD COLUMN "disabled_at" timestamptz NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "users"
      DROP COLUMN "disabled_at"
    `);
  }
}
