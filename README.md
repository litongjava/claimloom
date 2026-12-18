# Claimloom

[MIT License](LICENSE)

**Who can claim a Stellar grant if the creation ledger closes a few seconds late?**

Claimloom checks native Stellar claimable balances for grant operators, wallet developers and payout reviewers. A balance pays out **once**, not once per claimant. A treasury that becomes eligible too soon can race the intended recipient for the full amount. A refund that opens too late can leave everyone waiting.

The web app shows exactly when each destination qualifies. The optional offline CLI checks unsigned Stellar transaction envelopes before signing. Neither component signs, submits, requests a wallet or takes custody of funds.

[Try the clock mismatch](https://litongjava.github.io/claimloom/#drift) · [Replay the project's grant](https://litongjava.github.io/claimloom/#replay) · [66-second narrated walkthrough](https://raw.githubusercontent.com/litongjava/claimloom/main/claimloom-demo.mp4) · [English captions](claimloom-demo.vtt)

The walkthrough includes English narration synthesized with an authorized custom voice. The Testnet scan shows third-party examples, not team transactions.

## How to run

**In a browser:** open the [clock mismatch](https://litongjava.github.io/claimloom/#drift). Select **30s early** (nobody can claim), **30s late** (both can claim), then **Align both deadlines** (61/61 clear). The planner and saved replay run in the browser. Only the Testnet inspector requests public records from Stellar Horizon. No wallet or install needed.

**Locally:** from the repository root with Node.js 22.12+; no package installation, API key or environment file needed.

```sh
npm start
```

Open **http://127.0.0.1:4317/**. Use `PORT=5000 npm start` if needed. The server listens on loopback only. Plan and import work offline. Testnet inspection needs outbound HTTPS to [Stellar Testnet Horizon](https://horizon-testnet.stellar.org/).

For a static deployment serve only `public/` over HTTPS with `.mjs` served as JavaScript. The hosted app reads Horizon directly and requires its `Latest-Ledger` response header. `npm start` instead routes those reads through its local `/api/testnet` endpoints. Both use the same [snapshot checks](public/horizon.mjs). If Horizon is unavailable, the saved replay is independent of live data.

## Verify the project's Testnet balance

**Testnet inspector → Check Claimloom’s balance** checks this project’s own outstanding Testnet balance. **Import JSON → Replay Claimloom at creation** uses [the saved policy](public/demo.json) locally, even if the network resets. The replay is explicitly labeled as local input, not fresh chain data.

- [Creation transaction `b81c5261…34cfed9a`](https://horizon-testnet.stellar.org/transactions/b81c5261d8de826b30cbf788e9fbf3fb426606f44b71616f167798ae34cfed9a) · [ledger 6276791](https://horizon-testnet.stellar.org/ledgers/6276791) · [balance record](https://horizon-testnet.stellar.org/claimable_balances/0000000099740646729d70ca0ba36fa03b4cb78b65cab41a564a042e1f602e0562eef56f).
- A separate one-off test harness used two disposable Friendbot-funded identities. It ran Claimloom’s unsigned preflight, then created **1 test XLM** at `2026-12-16 07:53:29 UTC`. The recipient's relative 600-second window ends at `08:03:29 UTC`, exactly when the complementary treasury predicate begins. No claim was submitted. Neither identity's secret was retained; eligibility is not a claim or a transfer.
- With the CLI dependencies installed, `node cli/verify-demo.mjs` reads Horizon, checks the Testnet transaction hash, source signature and derived balance ID, reconstructs the unsigned input and matches the predicted windows against the live absolute predicates. It fails if the transaction or balance isn't available. The video’s unrelated public scan is not used as project evidence.

### One-minute walkthrough

1. **Plan a payout** opens with a 24-hour grant. The refund begins one hour early. Select the orange window: both roles can take the entire balance. Try **−1s** and **At start**.
2. Choose **On time**, then **Fixed UTC · test ledger drift**. One clock is anchored to the ledger, the other to a wall-clock deadline. On target, everything looks fine. Only **1 of 61** integer creation seconds in the ±30s test is clear. Select **30s early** to see a gap, then **30s late** to see a race. These are modeled possibilities, not probabilities or observed ledger closes.
3. **Align both deadlines** makes the refund the logical complement of the recipient’s relative cutoff. Now 61/61 creation seconds have one eligible role throughout. This changes a plan, not an existing balance.
4. **Testnet inspector → Scan recent balances** reads up to 100 public outstanding balances. Filter by risk or paste a public balance ID. Selecting a record rechecks it; open **Testnet evidence** for the exact ledger, balance and, where available, originating transaction. Snapshot heights may differ between scan and recheck. Third-party transactions are input data, **not deployments by this project**.
5. **Save report → Import JSON** recomputes the selected scenario locally, without trusting saved findings, network labels or evidence. Try the built-in split-shift example for an overlap lasting only one second.

## Offline preflight for unsigned XDR

The optional CLI uses `@stellar/stellar-sdk` to decode XDR (Stellar’s binary transaction format). It needs only a base64 envelope on stdin, never a seed. Run from this directory:

```sh
npm --prefix cli ci --ignore-scripts
node cli/example.mjs | node cli/preflight.mjs
# Intentional exit 1: a gap, one clear creation second, then a race.
node cli/example.mjs --aligned | node cli/preflight.mjs
# Exit 0: no timing flags throughout the envelope's time bounds.
```

For your own batch, run `node cli/preflight.mjs < unsigned.xdr`. Only canonical, unsigned, non-fee-bump envelopes composed exclusively of `createClaimableBalance` operations with a finite nonzero `maxTime` are accepted. The SDK is initialized with the Testnet passphrase for decoding; unsigned envelopes do not prove network identity. Examples use synthetic public identifiers without creating accounts.

| Exit | Meaning |
|---|---|
| 0 | No timing flags in any operation for any modeled creation second. **Not** a general authorization to sign. |
| 1 | At least one operation has a race, gap, permanent lock or unreachable claimant. |
| 2 | No verdict: the input is invalid or outside the supported subset. |

Each operation includes inclusive creation ranges (`from` through `through`) and a `witness` with a concrete input and computed windows. Paste the **witness object** into Import JSON to inspect it. A clean operation gets its earliest example; a flagged operation gets its first flagged example.

### Minimal browser input

```json
{
  "from": "1800000000",
  "createdAt": "1800000000",
  "claimants": [
    { "destination": "Recipient", "predicate": { "rel_before": "3600" } },
    { "destination": "Treasury", "predicate": { "not": { "abs_before_epoch": "1800003630" } } }
  ]
}
```

Here `from` is the first audited second. A `rel_before` requires `createdAt`, the creation ledger close, not the last modification time. Use decimal strings for long integers. Browser inputs accept distinct role labels for planning, not just addresses. Supported nodes: `unconditional: true`, `not`, two-child `and` / `or`, `rel_before`, `abs_before_epoch` and ISO UTC `abs_before` such as `2026-12-20T00:00:00Z`. Use 1–10 claimants and a tree depth of at most four.

## How the checks work

- **One balance:** under [CAP-0023](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0023.md), `before(T)` means ledger close **strictly less than** `T`. Convert relative predicates using creation time and saturate at signed int64 max. Sort all cutoffs, evaluate at each left endpoint and merge adjacent identical sets. Windows are `[from, until)` with `null` for no end. A finite empty window is a gap. An open-ended empty window is a lock. No polling or coarse time buckets are used.
- **Many possible creation seconds:** [transaction time bounds](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0021.md) are inclusive. The order of two relative cutoffs or two absolute cutoffs cannot reverse. A relative cutoff `creation + r` can cross a fixed cutoff `A` only at `A − r`. Check equality and the next integer second, including the creation boundary and int64 saturation. This partitions the entire range without iterating through every second. [Shared implementation](public/windows.mjs).
- **Live snapshot:** use the balance response’s `Latest-Ledger` header to fetch that exact ledger’s `closed_at` and hash. Do not substitute the client clock, newest unrelated ledger, or a sponsor change time. Unknown records are counted as skipped, not clear. Horizon is a trusted data source here, not a cryptographic proof of state. History can be missing or reset.

## Verification and limits

```sh
npm test                    # core and Horizon fixtures; no network
npm --prefix cli test       # SDK round trips and exit codes, after CLI installation
npm run test:live           # public Testnet reads; prints the selected snapshot
```

The live check needs at least one supported outstanding balance and may fail if that balance is claimed mid-check. The sample is not a network-wide statistic. An overlap may be deliberate; a period without a ledger close may never be actionable. The analysis assumes the balance is still outstanding. It does not check funding, transaction inclusion, signatures, trustlines, other preconditions, account limits, issuer clawback or asset authenticity. No signing or remediation of an existing balance is offered.
