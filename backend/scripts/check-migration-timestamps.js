#!/usr/bin/env node
// Fails when two migrations share a timestamp, which makes their order depend
// on file-glob order. The two pairs below already ran on real databases; see
// src/database/migrations/README.md for why they are left alone.
const { readdirSync } = require('fs');
const { join } = require('path');

const GRANDFATHERED = new Set(['1790006000000', '1790007000000']);
const dir = join(__dirname, '..', 'src', 'database', 'migrations');

const byTimestamp = new Map();
for (const file of readdirSync(dir).filter((f) => /^\d+-.*\.ts$/.test(f))) {
  const stamp = file.split('-')[0];
  byTimestamp.set(stamp, [...(byTimestamp.get(stamp) || []), file]);
}

const clashes = [...byTimestamp].filter(
  ([stamp, files]) => files.length > (GRANDFATHERED.has(stamp) ? 2 : 1),
);
if (clashes.length) {
  for (const [stamp, files] of clashes) {
    console.error(`Duplicate migration timestamp ${stamp}: ${files.join(', ')}`);
  }
  process.exit(1);
}
console.log('Migration timestamps are unique.');
