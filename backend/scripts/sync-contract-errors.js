#!/usr/bin/env node
// Copies the payment_escrow error enum into the backend. `--check` fails
// instead of writing when the copy is stale.
const { readFileSync, writeFileSync } = require('fs');
const { join } = require('path');

const source = join(__dirname, '../../contracts/shared/error-codes.ts');
const target = join(__dirname, '../src/payments/soroban/contract-error-codes.ts');

const block = readFileSync(source, 'utf8').match(
  /\/\*\* Error codes returned by the payment_escrow contract\. \*\/\nexport enum PaymentEscrowError \{[\s\S]*?\n\}\n/,
);
if (!block) {
  console.error('PaymentEscrowError not found in ' + source);
  process.exit(1);
}
const expected = [
  '// Copied from contracts/shared/error-codes.ts by scripts/sync-contract-errors.js.',
  '// Do not edit by hand: the backend image is built without contracts/.',
  '',
  block[0],
].join('\n');

if (!process.argv.includes('--check')) {
  writeFileSync(target, expected);
} else if (readFileSync(target, 'utf8') !== expected) {
  console.error('Stale contract error codes. Run: npm run sync:contract-errors');
  process.exit(1);
}
