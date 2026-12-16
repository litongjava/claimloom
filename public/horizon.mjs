import { audit, epoch } from './windows.mjs';

export const HORIZON = 'https://horizon-testnet.stellar.org';
export const BALANCE_ID = /^00000000[0-9a-f]{64}$/;

async function get(path, request) {
  const res = await request(HORIZON + path, {
    signal: AbortSignal.timeout(12000), redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer'
  });
  if (res.status === 404 && path.startsWith('/claimable_balances/')) {
    throw new Error('Balance not found on Testnet. It may have been claimed or reset.');
  }
  if (!res.ok) throw new Error(`Testnet Horizon returned HTTP ${res.status}.`);
  return { data: await res.json(), height: res.headers.get('latest-ledger') };
}

async function snapshot(path, request) {
  // Use the ledger associated with the balance response, not a later "latest" request.
  const { data, height } = await get(path, request);
  if (!/^[1-9]\d{0,9}$/.test(height)) throw new Error('Missing Horizon snapshot height.');
  const { data: ledger } = await get(`/ledgers/${height}`, request);
  if (String(ledger.sequence) !== height || !/^[a-f0-9]{64}$/.test(ledger.hash)) {
    throw new Error('Horizon ledger mismatch.');
  }
  return { data, ledger: { sequence: ledger.sequence, hash: ledger.hash, closed_at: ledger.closed_at }, from: epoch(ledger.closed_at) };
}

function record(item, ledger) {
  if (!BALANCE_ID.test(item.id) || typeof item.amount !== 'string' || typeof item.asset !== 'string' ||
      !Number.isInteger(item.last_modified_ledger) || item.last_modified_ledger > ledger.sequence) {
    throw new Error('Invalid balance or inconsistent ledger.');
  }
  return { id: item.id, amount: item.amount, asset: item.asset, claimants: item.claimants };
}

export async function discover(request = fetch) {
  const { data, ledger, from } = await snapshot('/claimable_balances?order=desc&limit=100', request);
  const rows = [];
  let skipped = 0;
  for (const item of data._embedded.records) {
    try {
      const balance = record(item, ledger);
      const { windows, neverEligible } = audit({ from, claimants: balance.claimants });
      rows.push({ id: balance.id, asset: balance.asset, amount: balance.amount, count: balance.claimants.length,
        kinds: [...new Set(windows.map(w => w.kind))], changes: windows.length - 1, never: neverEligible.length });
    } catch {
      // Unsupported records cannot be counted as clear.
      skipped++;
    }
  }
  rows.sort((a, b) => b.changes - a.changes || b.count - a.count);
  return { ledger, rows, skipped };
}

async function creation(path, balance, request) {
  const { data } = await get(path + '/operations?order=asc&limit=10', request);
  const op = data._embedded.records.find(op => op.transaction_successful === true &&
    op.type === 'create_claimable_balance' && op.asset === balance.asset && op.amount === balance.amount &&
    /^[a-f0-9]{64}$/.test(op.transaction_hash));
  return op ? { hash: op.transaction_hash, closed_at: op.created_at } : null;
}

export async function inspect(id, request = fetch) {
  if (!BALANCE_ID.test(id)) throw new Error('Expected a 72-character Stellar balance ID starting with 00000000.');
  const path = `/claimable_balances/${id}`;
  const { data, ledger, from } = await snapshot(path, request);
  const balance = record(data, ledger);
  if (balance.id !== id) throw new Error('The balance ID does not match the requested ID.');
  // Stored predicates are absolute. A history gap must never shift a deadline.
  const input = { from, claimants: balance.claimants };
  audit(input);
  const origin = await creation(path, balance, request).catch(() => null);
  return { input, evidence: { network: 'Stellar Testnet', url: HORIZON + path, ledger, id,
    asset: balance.asset, amount: balance.amount, creation: origin } };
}
