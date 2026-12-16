import assert from 'node:assert/strict';
import { discover, inspect } from '../public/horizon.mjs';
import { audit, epoch } from '../public/windows.mjs';

const sample = await discover();
assert.ok(sample.rows.length, 'No supported balances on Testnet');
const { input, evidence } = await inspect(sample.rows[0].id);
assert.equal(input.from, epoch(evidence.ledger.closed_at));
const { windows } = audit(input);
assert.equal(windows[0].from, input.from);
console.log({ network: evidence.network, sampleLedger: sample.ledger.sequence, analyzed: sample.rows.length,
  skipped: sample.skipped, races: sample.rows.filter(r => r.kinds.includes('race')).length,
  balance: evidence.id, snapshot: evidence.ledger, publicCreation: evidence.creation?.hash,
  kinds: windows.map(w => w.kind) });
