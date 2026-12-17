import { BadRequestException } from '@nestjs/common';
import { decodePaymentCursor, encodePaymentCursor } from './payment-cursor.util';

const ID = '3f2b8c1e-9a4d-4f6b-8c2a-1d5e7f9a0b3c';

describe('payment cursor', () => {
  it('keeps microsecond precision', () => {
    const precise = '2026-01-01 00:00:00.123456+00';
    const cursor = encodePaymentCursor(
      { id: ID, createdAt: new Date(precise) } as never,
      precise,
    );

    expect(decodePaymentCursor(cursor)).toEqual({ createdAt: precise, id: ID });
  });

  it('rejects an id that is not a uuid', () => {
    const cursor = Buffer.from('2026-01-01T00:00:00Z|x').toString('base64url');

    expect(() => decodePaymentCursor(cursor)).toThrow(BadRequestException);
  });
});
