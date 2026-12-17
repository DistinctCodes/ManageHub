import { registerDecorator, ValidationOptions } from 'class-validator';
import { StrKey } from '@stellar/stellar-sdk';

/**
 * Accepts a Stellar ed25519 public key (G...). Muxed (M...) addresses are
 * rejected. The empty string passes so update DTOs can still clear the field.
 */
export function IsStellarPublicKey(options?: ValidationOptions) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      name: 'isStellarPublicKey',
      target: object.constructor,
      propertyName,
      options: {
        message: `${propertyName} must be a valid Stellar public key`,
        ...options,
      },
      validator: {
        validate: (value: unknown) =>
          value === '' ||
          (typeof value === 'string' && StrKey.isValidEd25519PublicKey(value)),
      },
    });
  };
}
