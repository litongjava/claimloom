// CAP-0023: each predicate is constant between consecutive before-times.
// Keep int64 values as decimal strings at the JSON boundary, BigInts inside.
const MAX = (1n << 63n) - 1n;

function seconds(value, label) {
  if (typeof value === 'number' && Number.isSafeInteger(value)) value = String(value);
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,18})$/.test(value) || BigInt(value) > MAX) {
    throw new Error(`${label} must be a nonnegative int64 second. Use a string for large values.`);
  }
  return BigInt(value);
}

export function epoch(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(iso)) {
    throw new Error('Expected a UTC timestamp such as 2026-12-21T00:00:00Z.');
  }
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().replace('.000', '') !== iso || ms < 0) {
    throw new Error('Invalid UTC timestamp.');
  }
  return String(ms / 1000);
}

export function utc(time) {
  if (time === null) return 'No end';
  if (BigInt(time) > 253402300799n) return `Unix ${time}`;
  return new Date(Number(time) * 1000).toISOString().replace('T', ' ').replace('.000Z', ' UTC');
}

function compile(predicate, created, cuts, depth = 1, clocks) {
  if (depth > 4 || !predicate || typeof predicate !== 'object' || Array.isArray(predicate)) {
    throw new Error('Expected a predicate tree of depth 1–4.');
  }
  const keys = Object.keys(predicate);
  const paired = keys.length === 2 && keys.includes('abs_before') && keys.includes('abs_before_epoch');
  if (!paired && keys.length !== 1) throw new Error('Use exactly one predicate per node.');
  const op = keys[0];
  const value = predicate[op];
  const child = p => compile(p, created, cuts, depth + 1, clocks);
  if (op === 'unconditional' && value === true) return () => true;
  if (op === 'not') {
    const test = child(value);
    return t => !test(t);
  }
  if (op === 'and' || op === 'or') {
    if (!Array.isArray(value) || value.length !== 2) throw new Error(`${op} needs exactly two predicates.`);
    const [left, right] = value.map(child);
    return op === 'and' ? t => left(t) && right(t) : t => left(t) || right(t);
  }
  let before;
  if (op === 'rel_before') {
    if (created === null) throw new Error('Relative time needs createdAt: the creation ledger close in Unix seconds.');
    const offset = seconds(value, op);
    clocks?.relative.add(offset);
    const sum = created + offset;
    before = sum > MAX ? MAX : sum;
  } else if (op === 'abs_before' || op === 'abs_before_epoch') {
    before = Object.hasOwn(predicate, 'abs_before_epoch')
      ? seconds(predicate.abs_before_epoch, 'abs_before_epoch') : BigInt(epoch(value));
    clocks?.absolute.add(before);
    if (paired && before <= 253402300799n && BigInt(epoch(predicate.abs_before)) !== before) {
      throw new Error('Conflicting abs_before and abs_before_epoch.');
    }
  } else {
    throw new Error('Unsupported or malformed claim predicate.');
  }
  cuts.add(before);
  return t => t < before;
}

export function audit({ claimants, from, createdAt }, clocks) {
  const start = seconds(from, 'from');
  const created = createdAt == null ? null : seconds(createdAt, 'createdAt');
  if (created !== null && start < created) throw new Error('from cannot precede creation.');
  if (!Array.isArray(claimants) || !claimants.length || claimants.length > 10) {
    throw new Error('Supply 1–10 claimants.');
  }
  const names = new Set();
  const cuts = new Set([start]);
  const tests = claimants.map(({ destination, predicate }) => {
    if (typeof destination !== 'string' || !destination.trim() || destination !== destination.trim() || destination.length > 80 || names.has(destination)) {
      throw new Error('Each claimant needs a unique, nonempty destination.');
    }
    names.add(destination);
    return compile(predicate, created, cuts, 1, clocks);
  });
  const times = [...cuts].filter(t => t >= start).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  const windows = [];
  for (const time of times) {
    const eligible = claimants.filter((_, i) => tests[i](time)).map(c => c.destination);
    const last = windows.at(-1);
    if (last) {
      if (last.eligible.length === eligible.length && eligible.every((x, i) => x === last.eligible[i])) continue;
      last.until = String(time);
    }
    windows.push({ from: String(time), until: null, eligible,
      kind: eligible.length > 1 ? 'race' : eligible.length ? 'single' : 'gap' });
  }
  if (!windows.at(-1).eligible.length) windows.at(-1).kind = 'locked';
  const neverEligible = [...names].filter(name => !windows.some(w => w.eligible.includes(name)));
  return { windows, neverEligible };
}

// Sweep the *creation* clock, not just an already-created balance. Time bounds
// here are inclusive, unlike the exclusive upper bound of a claim window.
export function creationRanges(claimants, minTime, maxTime) {
  const earliest = seconds(minTime, 'minTime');
  const latest = seconds(maxTime, 'maxTime');
  if (earliest > latest) throw new Error('Invalid transaction time bounds.');
  const clocks = { absolute: new Set([MAX]), relative: new Set([0n]) };
  const makeInput = t => ({ from: String(t), createdAt: String(t), claimants });
  const first = audit(makeInput(earliest), clocks);
  // The order of cuts can change only when c + r = A. Include creation
  // itself (r=0), saturation (A=INT64_MAX), equality and the second after it.
  const points = new Set([earliest]);
  for (const a of clocks.absolute) {
    for (const r of clocks.relative) {
      for (const t of [a - r, a - r + 1n]) if (t >= earliest && t <= latest) points.add(t);
    }
  }
  const starts = [...points].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  const ranges = [];
  let witness;
  for (const [i, start] of starts.entries()) {
    const input = makeInput(start);
    const result = i === 0 ? first : audit(input);
    const flags = new Set(result.windows.map(w => w.kind));
    flags.delete('single');
    if (result.neverEligible.length) flags.add('unreachable');
    const risks = [...flags].sort();
    const through = String(i + 1 < starts.length ? starts[i + 1] - 1n : latest);
    const last = ranges.at(-1);
    if (last && last.risks.join() === risks.join()) last.through = through;
    else ranges.push({ from: String(start), through, risks });
    if (!witness || (!witness.risks.length && risks.length)) witness = { risks, input, result };
  }
  return { ranges, witness };
}

export function payout(createdAt, hours, offsetSeconds) {
  if (!Number.isInteger(hours) || hours < 1 || hours > 720 || !Number.isInteger(offsetSeconds) ||
      Math.abs(offsetSeconds) > 86400 || hours * 3600 + offsetSeconds < 0) {
    throw new Error('Enter 1–720 hours and a refund within ±24 hours of expiry, not before creation.');
  }
  return { createdAt, from: createdAt, claimants: [
    { destination: 'Recipient', predicate: { rel_before: String(hours * 3600) } },
    { destination: 'Treasury', predicate: { not: { rel_before: String(hours * 3600 + offsetSeconds) } } }
  ] };
}
