import test from 'node:test';
import assert from 'node:assert/strict';
import { discover, inspect, HORIZON } from '../public/horizon.mjs';

const id = '00000000' + 'a'.repeat(64);
const ledger = { sequence: 17, hash: 'b'.repeat(64), closed_at: '2026-12-20T00:00:00Z' };
const balance = { id, asset: 'native', amount: '900719925474.0993001', last_modified_ledger: 4,
  last_modified_time: '2025-02-10T00:00:00Z', claimants: [{ destination: 'Alice', predicate: { unconditional: true } }] };
const operation = { type: 'create_claimable_balance', transaction_hash: 'c'.repeat(64), created_at: '2025-01-01T00:00:00Z',
  asset: balance.asset, amount: balance.amount, transaction_successful: true };

function stub({ data = balance, height = '17', snapshot = ledger, ops = [operation] } = {}) {
  return async (url, options) => {
    assert.equal(options.method, undefined);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.redirect, 'error');
    if (url === `${HORIZON}/ledgers/17`) return Response.json(snapshot);
    if (url === `${HORIZON}/claimable_balances/${id}/operations?order=asc&limit=10`) {
      return ops ? Response.json({ _embedded: { records: ops } }) : new Response(null, { status: 503 });
    }
    assert.ok([`${HORIZON}/claimable_balances/${id}`, `${HORIZON}/claimable_balances?order=desc&limit=100`].includes(url));
    return Response.json(data, { headers: height ? { 'Latest-Ledger': height } : {} });
  };
}

test('ties the audit to the balance response ledger, preserves amount and provenance', async () => {
  const { input, evidence } = await inspect(id, stub());
  assert.equal(input.from, '1797724800');
  assert.equal(evidence.amount, balance.amount);
  assert.equal(evidence.creation.hash, operation.transaction_hash);
  assert.deepEqual(evidence.ledger, ledger);
});

test('unavailable, failed or mismatched history cannot supply a transaction hash', async () => {
  for (const ops of [null, [], [{ ...operation, transaction_successful: false }], [{ ...operation, amount: '2' }]]) {
    const { evidence } = await inspect(id, stub({ ops }));
    assert.equal(evidence.creation, null);
  }
});

test('fails closed for missing snapshot height, wrong ledger, future modification and incorrect ID', async () => {
  await assert.rejects(inspect(id, stub({ height: null })), /height/);
  await assert.rejects(inspect(id, stub({ snapshot: { ...ledger, sequence: 18 } })), /mismatch/);
  await assert.rejects(inspect(id, stub({ data: { ...balance, last_modified_ledger: 18 } })), /inconsistent/);
  await assert.rejects(inspect(id, stub({ data: { ...balance, id: '0'.repeat(72) } })), /does not match/);
  await assert.rejects(inspect('../accounts', stub()), /balance ID/);
  await assert.rejects(inspect(id, async () => new Response(null, { status: 404 })), /claimed or reset/);
});

test('counts unsupported records separately and never infers creation from last modification', async () => {
  const relative = { ...balance, claimants: [{ destination: 'Alice', predicate: { rel_before: '86400' } }] };
  const data = { _embedded: { records: [relative, balance] } };
  const scan = await discover(stub({ data }));
  assert.equal(scan.skipped, 1);
  assert.equal(scan.rows.length, 1);
  await assert.rejects(inspect(id, stub({ data: relative })), /creation ledger/);
});
