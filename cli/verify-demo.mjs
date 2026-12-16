// Read-only cross-check. No signing material or wallet is required.
import assert from 'node:assert/strict';
import { Keypair, Networks, TransactionBuilder } from '@stellar/stellar-sdk';
import demo from '../public/demo.json' with { type: 'json' };
import { HORIZON, inspect } from '../public/horizon.mjs';
import { audit, epoch, utc } from '../public/windows.mjs';
import { preflight } from './preflight.mjs';

async function get(path) {
  const response = await fetch(HORIZON + path, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw Error(`HTTP ${response.status} for ${path}. Testnet data can expire.`);
  return response.json();
}

const [root, tx, ledger] = await Promise.all([get('/'), get(`/transactions/${demo.transaction}`), get(`/ledgers/${demo.ledger}`)]);
assert.equal(root.network_passphrase, Networks.TESTNET);
assert.equal(tx.successful, true);
assert.equal(tx.hash, demo.transaction);
assert.equal(tx.memo, 'Claimloom / create');
assert.equal(tx.ledger, demo.ledger);
assert.equal(ledger.sequence, demo.ledger);
assert.equal(ledger.hash, demo.ledgerHash);
assert.equal(ledger.closed_at, tx.created_at);
assert.equal(epoch(ledger.closed_at), demo.input.createdAt);
const decoded = TransactionBuilder.fromXDR(tx.envelope_xdr, Networks.TESTNET);
assert.equal(Buffer.from(decoded.hash()).toString('hex'), demo.transaction);
assert.equal(decoded.source, demo.input.claimants[1].destination);
assert.equal(decoded.source, tx.source_account);
assert.equal(decoded.signatures.length, 1);
assert.ok(Keypair.fromPublicKey(decoded.source).verify(decoded.hash(), decoded.signatures[0].signature));
assert.equal(decoded.operations.length, 1);
assert.equal(decoded.operations[0].type, 'createClaimableBalance');
assert.equal(decoded.getClaimableBalanceId(0), demo.balanceId);

// Reconstruct the unsigned envelope in memory, without modifying any ledger state.
decoded.signatures.length = 0;
const plan = preflight(decoded.toXDR());
assert.equal(plan.blocked, false);
const [op] = plan.operations;
assert.equal(op.asset, 'native');
assert.equal(op.amount, '1.0000000');
assert.deepEqual(op.witness.input.claimants, demo.input.claimants);
const expected = audit(demo.input);
const { input, evidence } = await inspect(demo.balanceId);
assert.equal(evidence.amount, op.amount);
assert.equal(evidence.asset, op.asset);
assert.equal(evidence.creation?.hash, demo.transaction);
assert.ok(evidence.ledger.sequence >= demo.ledger);
assert.deepEqual(audit({ ...input, from: demo.input.from }), expected);
const actual = audit(input);
assert.deepEqual(actual, audit({ ...demo.input, from: input.from }));
console.log(JSON.stringify({ network: demo.network, transaction: demo.transaction, balanceId: demo.balanceId,
  originalClose: ledger.closed_at, handoff: utc(expected.windows[1].from), observedAt: evidence.ledger,
  eligibleAtSnapshot: actual.windows[0].eligible, preflight: op.ranges }, null, 2));
