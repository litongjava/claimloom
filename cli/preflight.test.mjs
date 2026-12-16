import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { Claimant as C } from '@stellar/stellar-sdk';
import { envelope, handoff } from './example.mjs';
import { preflight } from './preflight.mjs';

test('one safe creation second sits between gap and race', () => {
  const report = preflight(envelope([handoff(false)]));
  assert.equal(report.blocked, true);
  assert.deepEqual(report.operations[0].ranges, [
    { from: '1800000000', through: '1800000029', risks: ['gap'] },
    { from: '1800000030', through: '1800000030', risks: [] },
    { from: '1800000031', through: '1800000060', risks: ['race'] }
  ]);
});

test('checking just the endpoints would miss a one-second interior race', () => {
  // A second destination is eligible only if creation is exactly 102.
  const extra = C.predicateAnd(C.predicateBeforeAbsoluteTime('104'), C.predicateNot(C.predicateBeforeRelativeTime('1')));
  const gate = C.predicateAnd(C.predicateNot(C.predicateBeforeAbsoluteTime('103')), C.predicateBeforeRelativeTime('2'));
  const p = C.predicateAnd(extra, gate);
  const report = preflight(envelope([[C.predicateUnconditional(), p]], '100', '105'));
  assert.deepEqual(report.operations[0].ranges, [
    { from: '100', through: '101', risks: ['unreachable'] },
    { from: '102', through: '102', risks: ['race'] },
    { from: '103', through: '105', risks: ['unreachable'] }
  ]);
});

test('all operations in a batch are checked, including a locked last operation', () => {
  const report = preflight(envelope([handoff(true), [C.predicateBeforeRelativeTime('1')]]));
  assert.equal(report.blocked, true);
  assert.deepEqual(report.operations.map(op => op.witness.risks), [[], ['locked']]);
  assert.equal(report.operations[1].index, 1);
});

test('mixed OR and NOT reduce to a single regime over a large time range', () => {
  const b = C.predicateBeforeAbsoluteTime('1800000020');
  const predicate = C.predicateOr(b, C.predicateNot(b));
  const out = preflight(envelope([[predicate]], '1', '9007199254740993'));
  assert.deepEqual(out.operations[0].ranges, [{ from: '1', through: '9007199254740993', risks: [] }]);
});

test('invalid input and open-ended envelopes are never approved', () => {
  assert.throws(() => preflight('not base64'), /base64/);
  assert.throws(() => preflight(envelope([handoff(true)], '1', '0')), /finite/);
});

test('exit codes distinguish clean timing, flagged timing and invalid input', () => {
  for (const [input, code] of [[envelope([handoff(true)]), 0], [envelope([handoff(false)]), 1], ['invalid', 2]]) {
    const result = spawnSync(process.execPath, ['preflight.mjs'], { cwd: import.meta.dirname, input, encoding: 'utf8' });
    assert.equal(result.status, code, result.stderr);
    if (code !== 2) assert.equal(JSON.parse(result.stdout).blocked, code === 1);
  }
});
