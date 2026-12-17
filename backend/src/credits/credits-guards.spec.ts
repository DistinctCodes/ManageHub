import { CreditsController } from './credits.controller';

describe('CreditsController auth', () => {
  const prototype = CreditsController.prototype as any;
  const handlers = Object.getOwnPropertyNames(prototype).filter(
    (name) =>
      name !== 'constructor' && Reflect.hasMetadata('path', prototype[name]),
  );

  it.each(handlers)('%s declares a guard', (name) => {
    expect(Reflect.getMetadata('__guards__', prototype[name])?.length).toBeGreaterThan(0);
  });
});
