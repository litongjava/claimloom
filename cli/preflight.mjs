import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Networks, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import { creationRanges } from '../public/windows.mjs';

function convert(p, depth = 1) {
  if (depth > 4 || !p) throw new Error('Invalid predicate depth or missing predicate.');
  const child = node => convert(node, depth + 1);
  switch (p.type) {
    case 'claimPredicateUnconditional': return { unconditional: true };
    case 'claimPredicateNot': return { not: child(p.notPredicate) };
    case 'claimPredicateAnd': return { and: p.andPredicates.map(child) };
    case 'claimPredicateOr': return { or: p.orPredicates.map(child) };
    case 'claimPredicateBeforeAbsoluteTime': return { abs_before_epoch: String(p.absBefore) };
    case 'claimPredicateBeforeRelativeTime': return { rel_before: String(p.relBefore) };
    default: throw new Error('Unsupported Stellar predicate.');
  }
}

function analyzeOp(op, index, bounds) {
  const claimants = op.claimants.map(c => ({
    destination: c.destination, predicate: convert(c.predicate)
  }));
  const { ranges, witness } = creationRanges(claimants, bounds.minTime, bounds.maxTime);
  return { index, amount: op.amount, asset: op.asset.toString(), ranges, witness };
}

export function preflight(base64) {
  if (!base64 || base64.length > 150000 || Buffer.from(base64, 'base64').toString('base64') !== base64) {
    throw new Error('Expected a single base64 Stellar transaction envelope.');
  }
  const tx = TransactionBuilder.fromXDR(base64, Networks.TESTNET);
  if (!(tx instanceof Transaction) || tx.signatures.length || tx.toXDR() !== base64) {
    throw new Error('Use an unsigned, canonical, non-fee-bump envelope.');
  }
  if (!tx.timeBounds || tx.timeBounds.maxTime === '0') throw new Error('Set a finite transaction maxTime.');
  if (!tx.operations.length || tx.operations.some(op => op.type !== 'createClaimableBalance')) {
    throw new Error('Only batches of createClaimableBalance operations are supported.');
  }
  const operations = tx.operations.map((op, i) => analyzeOp(op, i, tx.timeBounds));
  const blocked = operations.some(op => op.witness.risks.length > 0);
  return { scope: 'Unsigned XDR · predicate timing only', timeBounds: tx.timeBounds, blocked, operations };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const report = preflight(readFileSync(0, 'utf8').trim());
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.blocked ? 1 : 0;
  } catch (error) {
    console.error('No timing verdict:', error.message);
    process.exitCode = 2;
  }
}
