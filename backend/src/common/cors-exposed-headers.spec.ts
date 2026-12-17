import { CORS_EXPOSED_HEADERS } from './cors-exposed-headers';

describe('CORS_EXPOSED_HEADERS', () => {
  it('lets the frontend read the headers it relies on', () => {
    expect(CORS_EXPOSED_HEADERS).toEqual(
      expect.arrayContaining(['Retry-After', 'X-Request-Id', 'Content-Disposition']),
    );
  });
});
