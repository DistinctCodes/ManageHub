import { toPaymentResponses } from './payments.controller';

describe('toPaymentResponses', () => {
  it('runs one refund-total query for the whole page', async () => {
    const getRefundedAmounts = jest.fn().mockResolvedValue(new Map());
    const payments = [{ id: 'a' }, { id: 'b' }] as any;

    await toPaymentResponses(payments, { getRefundedAmounts } as any);

    expect(getRefundedAmounts).toHaveBeenCalledTimes(1);
    expect(getRefundedAmounts).toHaveBeenCalledWith(['a', 'b']);
  });
});
