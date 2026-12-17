import { CORS_METHODS } from './cors-methods';

describe('CORS_METHODS', () => {
  it('lets browsers preflight DELETE and HEAD', () => {
    expect(CORS_METHODS).toEqual(expect.arrayContaining(['DELETE', 'HEAD']));
  });
});
