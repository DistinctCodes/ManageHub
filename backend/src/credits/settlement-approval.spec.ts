import { ForbiddenException, UnprocessableEntityException } from '@nestjs/common';
import { SettlementService } from './settlement.service';

describe('SettlementService dual approval', () => {
  const batch = {
    id: 'b1',
    status: 'PENDING',
    totalAmount: 5000,
    createdBy: 'creator',
    approvedBy: null as string | null,
  };
  const service = Object.assign(Object.create(SettlementService.prototype), {
    config: { get: () => '1000' },
    getBatch: async () => batch,
  }) as SettlementService;
  const execute = (actor: string) =>
    service.executeBatch('b1', new Date(), undefined, actor);

  it('needs a second admin, who may not execute', async () => {
    await expect(execute('creator')).rejects.toThrow(UnprocessableEntityException);

    batch.approvedBy = 'approver';
    await expect(execute('approver')).rejects.toThrow(ForbiddenException);
    await expect(execute('creator')).rejects.toThrow(ForbiddenException);
  });
});
