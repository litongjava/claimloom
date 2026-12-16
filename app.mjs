import { audit, creationRanges, epoch, payout, utc } from './windows.mjs';
import { discover as scanBalances, inspect as checkBalance } from './horizon.mjs';

const $ = id => document.getElementById(id);
const all = selector => [...document.querySelectorAll(selector)];
const names = { single: 'One eligible', race: 'Race', gap: 'Gap', locked: 'Locked' };
const horizon = 'https://horizon-testnet.stellar.org';
const short = key => key.length > 15 ? `${key.slice(0, 5)}…${key.slice(-5)}` : key;
const balanceLabel = id => `${id.slice(8, 14)}…${id.slice(-6)}`;
const ticker = asset => asset === 'native' ? 'XLM' : asset.split(':')[0];
let mode = 'plan';
let current;
let selected;
let requestNo = 0;
let scan = null;

function element(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function group(selector, active) {
  all(selector).forEach(el => el.setAttribute('aria-pressed', String(active(el))));
}

function duration(window) {
  if (window.until === null) return 'No end';
  let n = BigInt(window.until) - BigInt(window.from);
  const parts = [];
  for (const [divisor, unit] of [[86400n, 'd'], [3600n, 'h'], [60n, 'm'], [1n, 's']]) {
    if (n >= divisor) parts.push(`${n / divisor}${unit}`);
    n %= divisor;
  }
  return parts.join(' ');
}

function empty(text, error = false) {
  current = null;
  $('report').hidden = true;
  $('empty').hidden = false;
  $('empty').className = error ? 'error' : '';
  $('empty').textContent = text;
}

function verdict({ windows, neverEligible }) {
  const danger = windows.find(w => w.kind === 'locked') || windows.find(w => w.kind === 'race') || windows.find(w => w.kind === 'gap');
  const kind = danger?.kind ?? (neverEligible.length ? 'never' : 'single');
  const when = danger && `From ${utc(danger.from)}`;
  $('verdict').dataset.kind = kind;
  let headline, reason;
  if (kind === 'locked') {
    headline = 'No one can claim at the end';
    reason = `${when}, no claimant will ever qualify under this policy. If funds remain, they have no claim path.`;
  } else if (kind === 'race') {
    headline = `${danger.eligible.length} can claim ${danger.until === null ? 'without a deadline' : `for ${duration(danger)}`}`;
    reason = `${when}, the first successful claim takes the entire balance. It is not split.`;
  } else if (kind === 'gap') {
    headline = `No one can claim for ${duration(danger)}`;
    reason = `${when}, all claims fail the time check until ${utc(danger.until)}.`;
  } else if (kind === 'never') {
    headline = 'A claimant has no window';
    reason = 'There is continuous coverage, but at least one destination cannot qualify during this audit.';
  } else {
    headline = windows.length === 1 ? 'One eligible claimant throughout' : 'Clean handoff';
    reason = 'Exactly one predicate is true at every second from the audit start. No overlap or gap.';
    if (current.stress?.ranges.some(r => r.risks.length)) {
      headline = 'Clean only at the selected creation time';
      reason = 'Try an earlier or later creation time above. The two deadlines can separate.';
    }
  }
  const risks = windows.filter(w => w.kind !== 'single').length;
  $('headline').textContent = headline;
  $('reason').textContent = reason + (risks > 1 ? ` See all ${risks} risk windows below.` : '');
  $('unreachable').hidden = !neverEligible.length;
  $('unreachable').textContent = 'Never eligible from this point: ' + neverEligible.map(short).join(', ');
  return danger ? windows.indexOf(danger) : Math.min(1, windows.length - 1);
}

function probe(delta) {
  const { windows } = current.result;
  const time = BigInt(windows[selected].from) + BigInt(delta);
  const window = windows.findLast(w => BigInt(w.from) <= time);
  group('[data-step]', el => Number(el.dataset.step) === delta);
  $('probe-time').textContent = utc(time);
  $('owners').textContent = window.eligible.length ? `Eligible: ${window.eligible.join(' · ')}` : 'No claimant is eligible.';
}

function selectWindow(i) {
  selected = i;
  group('[data-window]', el => Number(el.dataset.window) === i);
  document.querySelector('[data-step="-1"]').disabled = i === 0;
  probe(0);
  const button = document.querySelector(`[data-window="${i}"]`);
  const scroller = $('matrix').parentElement;
  const sticky = $('matrix').rows[0].cells[0].offsetWidth;
  const left = button.getBoundingClientRect().left - scroller.getBoundingClientRect().left;
  if (left < sticky || left + button.offsetWidth > scroller.clientWidth) scroller.scrollLeft += left - sticky - 6;
}

function matrix({ input, result }) {
  const table = $('matrix');
  table.replaceChildren();
  const header = table.createTHead().insertRow();
  header.append(element('th', 'Starts at'));
  const body = table.createTBody();
  const rows = input.claimants.map(({ destination }) => {
    const row = body.insertRow();
    const label = element('th', short(destination));
    label.title = destination;
    label.scope = 'row';
    row.append(label);
    return row;
  });
  const footer = table.createTFoot().insertRow();
  footer.append(element('th', 'Duration'));
  result.windows.forEach((w, i) => {
    const th = element('th');
    th.scope = 'col';
    const button = element('button', names[w.kind]);
    button.dataset.window = i;
    button.title = `[${utc(w.from)}, ${utc(w.until)})`;
    button.append(element('small', utc(w.from).replace(' UTC', '').replace(' ', '\n')));
    button.onclick = () => selectWindow(i);
    th.append(button);
    header.append(th);
    rows.forEach((row, j) => {
      const yes = w.eligible.includes(input.claimants[j].destination);
      row.append(element('td', yes ? 'Eligible' : '—', `${yes ? 'yes ' : ''}${w.kind}`));
    });
    footer.append(element('td', duration(w)));
  });
}

function evidence(proof) {
  $('evidence').hidden = !proof;
  $('proof').replaceChildren();
  if (!proof) return;
  const { ledger, amount, asset, id, url, creation } = proof;
  const link = (label, href) => {
    const a = element('a', label + ' ↗');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener';
    $('proof').append(a);
  };
  $('proof').append(element('p', `${amount} ${ticker(asset)} · ${asset}`));
  link(`Balance ${id}`, url);
  link(`Ledger ${ledger.sequence} · ${utc(epoch(ledger.closed_at))} · ${ledger.hash}`, `${horizon}/ledgers/${ledger.sequence}`);
  if (creation) link(`Public creation transaction ${creation.hash}`, `${horizon}/transactions/${creation.hash}`);
  else $('proof').append(element('p', 'Creation transaction unavailable. Stored predicates only.'));
  $('proof').append(element('p', 'Snapshot, not a reservation. This public record may change or disappear after a claim or reset.'));
}

function render(input, proof, stress) {
  current = { version: 1, source: mode, input, result: audit(input) };
  if (proof) current.evidence = proof;
  $('source').textContent = proof ? `Testnet #${proof.ledger.sequence} · ${ticker(proof.asset)} · ${balanceLabel(proof.id)}`
    : mode === 'plan' ? 'Local plan · Not submitted' : 'Local replay · Unverified input';
  $('raw').textContent = JSON.stringify(input, null, 2);
  $('empty').hidden = true;
  $('report').hidden = false;
  $('drift').hidden = !stress;
  if (stress) {
    current.stress = stress;
    drift(input, stress);
  }
  evidence(proof);
  const initial = verdict(current.result);
  matrix(current);
  selectWindow(initial);
}

function drift(input, stress) {
  const { target, ranges } = stress;
  const count = ranges.reduce((sum, r) => sum + (r.risks.length ? 0 : Number(r.through) - Number(r.from) + 1), 0);
  $('coverage').textContent = `${count} / 61 seconds clear`;
  $('coverage').classList.toggle('warning', count !== 61);
  const fixed = input.claimants[1].predicate.not.abs_before_epoch;
  $('clocks').textContent = fixed
    ? `Refund fixed at ${utc(fixed)}. Recipient expiry moves with creation. ${61 - count} of 61 possible creation times have a gap or race. Select a time to see its result.`
    : 'Both deadlines move together. Check what happens if the creation ledger closes up to 30 seconds early or late.';
  const times = new Set([Number(target) - 30, Number(target), Number(target) + 30]);
  for (const r of ranges) if (!r.risks.length) times.add(Number(r.from));
  $('choices').replaceChildren();
  for (const t of [...times].sort((a, b) => a - b)) {
    const delta = t - Number(target);
    const range = ranges.find(r => t <= Number(r.through));
    const label = delta === 0 ? 'On target' : `${Math.abs(delta)}s ${delta < 0 ? 'early' : 'late'}`;
    const button = element('button', label);
    button.append(element('small', range.risks.join(' + ') || 'clear'));
    button.setAttribute('aria-pressed', String(t === Number(input.createdAt)));
    button.onclick = () => render({ ...input, createdAt: String(t), from: String(t) }, null, stress);
    $('choices').append(button);
  }
}

function plan() {
  const offset = $('offset').valueAsNumber;
  group('[data-offset]', el => Number(el.dataset.offset) === offset);
  const fixed = $('clock').value === 'fixed';
  $('align').disabled = offset === 0 && !fixed;
  try {
    const start = $('start').value;
    const time = epoch(start + (start.length === 16 ? ':00Z' : 'Z'));
    const input = payout(time, $('hours').valueAsNumber, offset);
    if (Number(time) < 30) throw new Error('Use a target at least 30 seconds after the Unix epoch.');
    if (fixed) {
      const refund = input.claimants[1].predicate;
      refund.not = { abs_before_epoch: String(Number(time) + Number(refund.not.rel_before)) };
    }
    const { ranges } = creationRanges(input.claimants, Number(time) - 30, Number(time) + 30);
    render(input, null, { target: time, ranges });
  } catch (err) { empty(err.message, true); }
}

function replay() {
  requestNo++;
  try {
    if ($('json').value.length > 100000) throw new Error('Use a policy smaller than 100,000 characters.');
    const raw = JSON.parse($('json').value);
    const { claimants, from, createdAt } = raw.input ?? raw;
    render({ claimants, from, createdAt });
  } catch (err) { empty(err instanceof SyntaxError ? 'Invalid JSON. Check the document and try again.' : err.message, true); }
}

function example() {
  const input = { from: '1800000000', createdAt: '1800000000', claimants: [
    { destination: 'Day shift', predicate: { or: [{ rel_before: '3600' }, { not: { rel_before: '7200' } }] } },
    { destination: 'Relief', predicate: { and: [{ not: { rel_before: '3599' } }, { rel_before: '7200' }] } }
  ] };
  $('json').value = JSON.stringify(input, null, 2);
  replay();
}

function records() {
  const filter = $('filter').value;
  const shown = scan.rows.filter(row => filter === 'all' || (filter === 'never' ? row.never : row.kinds.includes(filter)));
  $('scan-summary').textContent = `Ledger #${scan.ledger.sequence} · ${shown.length} of ${scan.rows.length} analyzed · ${scan.skipped} skipped. Select one to recheck.`;
  $('records').replaceChildren();
  if (!shown.length) $('records').append(element('p', 'No matches in this sample.'));
  for (const row of shown) {
    const button = element('button', `${ticker(row.asset)} · ${row.kinds.map(k => names[k]).join(' / ')}`);
    button.append(element('small', `${balanceLabel(row.id)} · ${row.count} claimant${row.count > 1 ? 's' : ''}`));
    button.dataset.balance = row.id;
    button.title = row.id;
    button.onclick = () => inspect(row.id);
    $('records').append(button);
  }
  group('[data-balance]', el => el.dataset.balance === $('balance').value);
}

async function inspect(id, expectedHash) {
  const ticket = ++requestNo;
  $('balance').value = id;
  group('[data-balance]', el => el.dataset.balance === id);
  if (!/^00000000[0-9a-f]{64}$/.test(id)) return empty('Use a public 72-character balance ID beginning with 00000000.', true);
  empty('Checking balance, snapshot ledger and creation history…');
  try {
    const data = await checkBalance(id);
    if (ticket !== requestNo) return;
    if (expectedHash && data.evidence.creation?.hash !== expectedHash) {
      throw new Error('Creation history unavailable or changed. Try the local replay under Import JSON.');
    }
    render(data.input, data.evidence);
    if (expectedHash) $('evidence').open = true;
  } catch (err) { if (ticket === requestNo) empty(err.message, true); }
}

async function demo(live) {
  const ticket = ++requestNo;
  empty('Loading Claimloom’s saved example…');
  try {
    const response = await fetch('./demo.json');
    if (!response.ok) throw new Error('Could not load the saved example.');
    const fixture = await response.json();
    if (ticket !== requestNo) return;
    if (live) return inspect(fixture.balanceId, fixture.transaction);
    $('json').value = JSON.stringify(fixture.input, null, 2);
    replay();
  } catch (err) { if (ticket === requestNo) empty(err.message, true); }
}

async function discover() {
  const ticket = ++requestNo;
  $('results').hidden = true;
  $('balance').value = '';
  empty('Reading up to 100 public Testnet balances…');
  try {
    const result = await scanBalances();
    if (ticket !== requestNo) return;
    scan = result;
    $('filter').value = 'all';
    $('results').hidden = false;
    records();
    if (scan.rows.length) await inspect(scan.rows[0].id);
    else empty('No analyzable balances in this snapshot.');
  } catch (err) { if (ticket === requestNo) empty(err.message, true); }
}

function switchMode(next) {
  requestNo++;
  mode = next;
  group('[data-mode]', el => el.dataset.mode === next);
  for (const section of ['plan', 'live', 'import']) $(section).hidden = section !== next;
  $('policy').open = false;
  $('evidence').open = false;
  if (next === 'plan') plan();
  if (next === 'live') empty('Scan public Testnet balances or paste a balance ID to begin.');
  if (next === 'import') {
    if (location.hash === '#replay') demo(false);
    else $('json').value ? replay() : example();
  }
}

$('download').onclick = () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(current, null, 2) + '\n'], { type: 'application/json' }));
  const a = element('a');
  a.href = url;
  a.download = `claimloom-${mode}-${current.input.from}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
all('[data-mode]').forEach(b => b.onclick = () => {
  if (location.hash) history.replaceState(null, '', location.pathname);
  switchMode(b.dataset.mode);
});
all('[data-step]').forEach(b => b.onclick = () => probe(Number(b.dataset.step)));
all('#plan input').forEach(el => el.oninput = plan);
$('clock').onchange = plan;
all('[data-offset],#align').forEach(b => b.onclick = () => {
  $('offset').value = b.dataset.offset ?? 0;
  if (b.id === 'align') $('clock').value = 'relative';
  plan();
});
$('replay').onclick = replay;
$('example').onclick = example;
$('demo').onclick = () => demo(true);
$('demo-replay').onclick = () => demo(false);
$('json').oninput = () => { requestNo++; empty('Recompute to see results for your edited policy.'); };
$('balance').oninput = () => { requestNo++; empty('Inspect to check this balance on Testnet.'); };
$('scan').onclick = discover;
$('filter').onchange = records;
$('lookup').onsubmit = event => { event.preventDefault(); inspect($('balance').value.trim().toLowerCase()); };
$('start').value = new Date(Date.now() + 86400000).toISOString().slice(0, 10) + 'T00:00:00';

// Only named local scenarios can be opened from links. No network lookups from URL input.
function openExample() {
  if (location.hash === '#replay') {
    switchMode('import');
  } else {
    if (location.hash === '#drift') {
      $('offset').value = 0;
      $('clock').value = 'fixed';
    }
    switchMode('plan');
  }
}
window.addEventListener('hashchange', openExample);
openExample();
