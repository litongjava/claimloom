import test from 'node:test';
import assert from 'node:assert/strict';
import { audit, creationRanges, epoch, payout, utc } from '../public/windows.mjs';

const always = { unconditional: true };
const before = n => ({ abs_before_epoch: String(n) });
const not = p => ({ not: p });
const input = (...predicates) => ({ from: '0', claimants: predicates.map((predicate, i) => ({ destination: `C${i}`, predicate })) });

test('before is exclusive; the refund owns the exact expiration second', () => {
  assert.deepEqual(audit(payout('10', 1, 0)), {
    windows: [
      { from: '10', until: '3610', eligible: ['Recipient'], kind: 'single' },
      { from: '3610', until: null, eligible: ['Treasury'], kind: 'single' }
    ], neverEligible: []
  });
});

test('detects one-second races and gaps without sampling', () => {
  for (const [offset, kind] of [[-1, 'race'], [1, 'gap']]) {
    const window = audit(payout('10', 1, offset)).windows[1];
    assert.equal(window.kind, kind);
    assert.equal(Number(window.until) - Number(window.from), 1);
  }
});

test('a lock is not a temporary gap and a never-eligible destination is identified', () => {
  const { windows, neverEligible } = audit(input(before(90), not(always)));
  assert.equal(windows.at(-1).kind, 'locked');
  assert.deepEqual(neverEligible, ['C1']);
  assert.equal(audit(input(not(always))).windows[0].kind, 'locked');
});

test('constant OR merges redundant cuts, AND can make a claimant unreachable', () => {
  const a = before(45);
  const report = audit(input({ or: [a, not(a)] }, { and: [a, not(a)] }));
  assert.deepEqual(report.windows, [{ from: '0', until: null, kind: 'single', eligible: ['C0'] }]);
  assert.deepEqual(report.neverEligible, ['C1']);
});

test('from trims history but does not rebase a relative deadline', () => {
  const later = { ...payout('100', 1, 0), from: '3699' };
  assert.equal(audit(later).windows[0].until, '3700');
  assert.deepEqual(audit({ ...later, from: '3700' }).neverEligible, ['Recipient']);
  assert.throws(() => audit({ ...later, createdAt: null }), /creation ledger/);
  assert.throws(() => audit({ ...later, from: '99' }), /precede/);
});

test('preserves exact int64 seconds and clamps overflow per CAP-0023', () => {
  const max = '9223372036854775807';
  const data = { ...input({ rel_before: max }, before('9007199254740993')), from: '1', createdAt: '1' };
  assert.deepEqual(audit(data).windows.map(w => w.from), ['1', '9007199254740993', max]);
  assert.equal(utc(max), `Unix ${max}`);
  for (const bad of ['9223372036854775808', '-1', '0.5', 'NaN', 9007199254740992, null]) {
    assert.throws(() => audit(input({ abs_before_epoch: bad })), /int64/);
  }
});

test('rejects contradictory timestamps and invalid dates', () => {
  const iso = '2026-12-20T00:00:00Z';
  const p = { abs_before: iso, abs_before_epoch: epoch(iso) };
  assert.equal(audit(input(p)).windows[0].until, '1797724800');
  assert.equal(audit(input({ abs_before: iso })).windows[0].until, '1797724800');
  assert.throws(() => audit(input({ ...p, abs_before_epoch: '1' })), /Conflicting/);
  assert.throws(() => epoch('2026-02-30T00:00:00Z'));
  assert.throws(() => epoch('2026-02-01T00:00:00'));
});

test('rejects bad trees and duplicate or excess claimants instead of returning clear', () => {
  for (const p of [null, {}, { and: [always] }, { or: [always, always, always] }, { not: null },
    not(not(not(not(always)))), { unconditional: false }, { ...always, ...before(3) }, { unknown: true }]) {
    assert.throws(() => audit(input(p)));
  }
  assert.doesNotThrow(() => audit(input(not(not(not(always))))));
  const duplicate = input(always, always);
  duplicate.claimants[1].destination = 'C0';
  assert.throws(() => audit(duplicate), /unique/);
  assert.throws(() => audit(input()));
  assert.throws(() => audit(input(...Array(11).fill(always))));
  assert.throws(() => payout('10', 1, -3601));
});

test('all two-slot handoffs in a small time domain match direct per-second eligibility', () => {
  for (let end = 0; end <= 12; end++) for (let begin = 0; begin <= 12; begin++) {
    const { windows } = audit(input(before(end), not(before(begin))));
    for (let t = 0; t <= 13; t++) {
      const active = windows.filter(w => t >= Number(w.from) && (w.until === null || t < Number(w.until)));
      assert.equal(active.length, 1);
      assert.deepEqual(active[0].eligible, [t < end && 'C0', t >= begin && 'C1'].filter(Boolean));
    }
  }
});

test('creation ranges agree with an exhaustive mixed-clock oracle, including equality and both endpoints', () => {
  for (let relative = 1; relative <= 6; relative++) for (let fixed = 0; fixed <= 18; fixed++) {
    const { claimants } = input({ rel_before: relative }, not(before(fixed)));
    const { ranges } = creationRanges(claimants, '1', '12');
    for (let second = 1; second <= 12; second++) {
      const rows = ranges.filter(r => Number(r.from) <= second && second <= Number(r.through));
      assert.equal(rows.length, 1);
      const expires = second + relative;
      assert.deepEqual(rows[0].risks, expires < fixed ? ['gap'] : expires > fixed ? ['race'] : []);
    }
  }
});

test('creation sweep includes relative-time saturation and rejects reversed bounds', () => {
  const max = 9223372036854775807n;
  const { claimants } = input({ rel_before: '4' }, not({ rel_before: '5' }));
  const { ranges } = creationRanges(claimants, String(max - 6n), String(max - 1n));
  assert.deepEqual(ranges.map(r => [r.from, r.risks]), [[String(max - 6n), ['gap']], [String(max - 4n), []]]);
  assert.throws(() => creationRanges(claimants, '12', '11'), /bounds/);
});
