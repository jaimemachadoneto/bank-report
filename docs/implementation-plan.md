# bank-repost — bank statement ingestion into Actual Budget

## Context

The user exports `.xls` transaction statements from their Spanish banks and has no way to
get them into Actual Budget short of hand entry. `repos/bank-repost` is an empty repo
(**zero commits**) whose only real content is three genuine sample exports in `input/`.

The goal is a self-hosted web app that ingests those exports — by drag & drop or by pulling
them by hand — sanitizes them into SQLite, works out which Actual account
each file belongs to, shows per transaction whether it is already in the budget, and pushes
only the missing ones so nothing is ever duplicated.

Three things make this more than a CSV importer:

1. **The files do not agree on a format.** One is an account statement carrying its own
   IBAN, one is an account statement with no account identifier at all, and one is a
   _credit card_ movement listing.
2. **Account identification has to be inferred** from overlap with what is already in
   Actual — the user's explicit requirement — and a file whose account cannot be
   determined must stop and wait, not guess.
3. **Idempotency matters twice**: in our staging DB (re-uploading must not restage) and in
   Actual (re-pushing must be inert).

## Decisions already made by the user

| Question        | Answer                                                                                                                |
| --------------- | --------------------------------------------------------------------------------------------------------------------- |
| Stack           | Full-stack TypeScript: Vite + React + Tailwind + Framer Motion; Fastify + SQLite; SheetJS; official `@actual-app/api` |
| Actual Budget   | Self-hosted actual-server **in the same cluster**, reached over cluster DNS                                           |
| ~~OneDrive~~    | **Dropped** — see "OneDrive, and why it is not here"                                                                  |
| Hosting         | Kubernetes; **the user's GitOps repo owns the rollout**                                                               |
| This repo ships | Dockerfile + GitHub Actions publishing to GHCR, a documented deployment contract, reference manifests to copy         |
| App auth        | Single password from a Secret + signed httpOnly cookie session                                                        |

---

## Step 0 — protect the sample data before writing any code

A byte-level read of those three files found: a live IBAN, two card numbers, loan reference
numbers, salary amounts and running balances, and the user's employers. This is personal
financial data. None of it has ever been committed — `input/` was untracked, and the only
commit contains this document with placeholder identifiers throughout.

1. **Move `input/` out of the repository** — done: they now live in `~/bank-report-samples/`,
   pointed at by the `SAMPLE_DIR` env var. A directory outside the repo cannot be committed
   by a stray `git add -A`, an IDE action, or a future `.gitignore` edit. Strictly stronger
   than ignoring it.
2. Tracked `.gitignore`: `/input/`, `/data/`, `/blobs/`, `*.xls`, `*.xlsx`, `*.csv`, `.env*`,
   with `!packages/server/test/fixtures/**/*.xls` re-included.
3. `.gitattributes`: `test/fixtures/** binary -diff`.
4. A `check:no-pii` script wired into `lint` and CI: scan every **tracked** file for Spanish
   IBANs passing mod-97 other than the allow-listed test value, for 13–19 digit Luhn-valid
   runs other than allow-listed test PANs, and for a denylist of real names. Fail the build.
   A grep gate catches the realistic mistake — someone re-adding a real file — far better
   than discipline does.
5. Copy this plan to **`docs/implementation-plan.md`** so it is versioned with the code, and
   include it in the first commit.

> Note: the identifiers in this document are **already redacted placeholders**, not values from
> the sample files. `ES9121000418450200051332` is the standard Spanish example IBAN and
> `4111111111111111` is the standard test Visa PAN; both are allow-listed in `check:no-pii`.
> The real IBAN, PANs and employer names live only in the raw `.xls` files, which are kept
> outside the repository (see Step 0). Keep it that way when editing this document.

---

## Verified facts

Checked against upstream source and a stdlib OLE2/BIFF8 dump of the real files, not memory.

### `@actual-app/api` 26.9.0

- `engines.node >=20`, CJS, ~27 MB unpacked, depends on `better-sqlite3 ^12.11.1`.
- Real signatures: `init({serverURL, password, dataDir})`,
  `downloadBudget(syncId, {password?})` — **positional syncId**, contradicting the docs
  reference page — `getAccounts()`, `getNote(id)`, `getAccountBalance(id, cutoff?)`,
  `getTransactions(accountId, start, end)`, `aqlQuery(q)`,
  `importTransactions(accountId, txns, opts)` → `{errors, added, updated, updatedPreview}`,
  `sync()`, `shutdown()`.
- **Corrected against the shipped 26.9.0 `@types` while building M4.** Four details differ from
  what the signatures above imply, and each one is a silent bug if assumed:
  - `getAccountBalance(id, cutoff?)` takes a **`Date`**, not an ISO string. Parsing `YYYY-MM-DD`
    gives UTC midnight, which is the previous day in any negative-offset timezone, so the gateway
    builds the `Date` in local time.
  - `errors` is `Array<{ message: string }>`, not `string[]`.
  - `updatedPreview` entries are `{transaction, existing?, ignored?, tombstone?}` — there is no
    `importedId` field on them. The imported id is read off `entry.transaction.imported_id`, which
    is still the only safe correlation key.
  - **`getAccounts()` returns `id`, `name`, `offbudget`, `closed`, `balance_current` and
    `account_group_id` — and nothing else.** `official_name` and `account_id` (the external id the
    identity tier scores against) exist only in the AQL schema, so the account mirror reads
    `aqlQuery(q('accounts').select([...]))` and then `getNote(id)` per account.
  - `init()` documents `dataDir` as having to exist already; the gateway creates it.
- **`dryRun: true` is a genuine side-effect-free preview** — it maps to `isPreview`, which
  skips both `createNewPayees` and `batchUpdateTransactions`. This one flag powers the
  per-row check marks _and_ the pre-push truthfulness check.
- `addTransactions` explicitly does not dedupe and skips the rules engine → never used.
- **The reconcile algorithm, read from `loot-core/src/server/accounts/sync.ts`:** pass 1 is
  exact (`imported_id`, account); pass 2 is fuzzy — same account, **amount exactly equal**,
  date within **±7 days**, nearest first, preferring a payee match; pass 3 takes the first
  available in the window. A `hasMatched` set stops two incoming rows claiming one existing
  transaction. On a match it **updates** with `existing.payee || trans.payee` semantics, so
  it never overwrites a payee, category or note the user already set. `reconciled`
  transactions are skipped entirely.
- **`strictIdChecking` defaults true and is not exposed through the API.** It adds
  `AND (imported_id IS NULL OR ? IS NULL)`, so **if both our row and the existing row carry
  an `imported_id`, no fuzzy match happens.** If the target account is also fed by
  GoCardless/SimpleFIN, Actual will _not_ dedupe ours against those. Our matcher must be the
  gate; Actual's dedup is a backstop. (Open question 4.)
- The API is a **process-global singleton** built for one-shot scripts. Concurrent use will
  corrupt the local budget cache. All access goes through one serializing gateway, and this
  is a second, independent reason the Deployment stays at one replica.
- TS consumers need `moduleResolution` of `bundler`, `nodenext`, or `node16`.
- **Envelopes and moves between them**, read from the 26.9.0 bundle (2026-10-24):
  - `getBudgetMonth` gives each expense category `budgeted`, `spent`, `balance` and `carryover`.
    **`carryover` is the "rollover overspending" flag, not an amount.** What a category carried in
    from last month is not reported; it is `balance − budgeted − spent`.
  - **Actual keeps no record of a move between categories.** `transferCategory`,
    `coverOverspending` and `coverOverbudgeted` call `setBudget` on both sides and then
    `addMovementNotes`, which appends one line to the note with id `budget-YYYY-MM`:
    `- Reassigned €50.00 from Groceries → Eating out on October 12`. The words are not
    translated; the amount uses the user's number format and currency, the names are the
    categories' names at the time, the pots are "To Budget" and "Overbudgeted", and the date is
    `MMMM dd` in the user's language. `getNote('budget-YYYY-MM')` reads it.
  - **`transferAvailable` (assigning from To Budget with the menu) writes no line**, and neither
    does typing a new amount into a category.

### The three real files, structurally

All three: BIFF8, single sheet, **`DATEMODE=0` → 1900 epoch**, **dates are TEXT strings in
`dd/mm/yyyy`** (not Excel serials), **amounts are genuine IEEE doubles** (not Spanish-format
strings — that appears only in `Unknown-2`'s header block). Every file contains a day
component > 12, so `dmy` self-proves.

|                      | `Unknown-2.xls`                                              | `movimientos-3.xls`                           | `movimientos-4.xls`                                 |
| -------------------- | ------------------------------------------------------------ | --------------------------------------------- | --------------------------------------------------- |
| Sheet                | `Movimientos`                                                | `Listado`                                     | `Listado`                                           |
| OLE author           | _none_                                                       | `Canal Financiero` (+ `Company: IENet`)       | `Canal Financiero`                                  |
| Kind                 | account                                                      | account                                       | **card**                                            |
| Title cell           | —                                                            | `A5` = `Movimientos de cuenta`                | `A5` = `Información de movimientos de tarjetas`     |
| Header row (0-based) | **7**                                                        | **6**                                         | **6**                                               |
| Data rows            | 8–39 (32), **descending**                                    | 8–27 (20), ascending                          | 8–27 (20), ascending                                |
| Columns              | booked=1(B) value=2(C) concept=3(D) amount=8(I) balance=9(J) | booked=0 concept=1 value=2 amount=3 balance=4 | booked=0 concept=1 value=2 amount=3, **no balance** |
| Identity             | `Cuenta: ES9121000418450200051332` at `C4`                   | **none at all**                               | self-PAN `4111111111111111` in a concept            |
| Balance chain        | **0 mismatches / 31 links**                                  | **0 mismatches / 19 links**                   | n/a                                                 |

Details that will bite an implementation that does not know them:

- **`Unknown-2`'s concept is a per-row `D:H` merge** (33 merges), which is why columns 4–7
  read empty. And the header block is merged such that `Fecha desde:` at `B5` has its value
  at **`D5`**, two columns over — so a label/value scanner must take _the next non-empty
  cell in the row_, never `col+1`.
- **`movimientos-3/4` have a blank row between the header and the data** (row 7). Skip up to
  three leading blanks; do not stop at the first one.
- **Phantom rows.** `movimientos-3` declares `DIMENSIONS` rows 3–1999 with 1976 `MULBLANK`
  records but has **28 real rows**; `movimientos-4` declares 1–820 for 28. SheetJS derives
  `!ref` from `DIMENSIONS`, so `sheet_to_json` hands back ~1997 arrays. **Do not trust
  `!ref`** — recompute the used range from non-empty cells. This is the easiest way to ship
  a parser that "works" while producing 1 977 junk rows.
- **`filaInicio` / `columnaImporte` / `tituloImporte` are _not_ Excel defined names.** There
  are zero `NAME` records; they are unreferenced leftovers in the shared string table, which
  SheetJS does not even expose. Locate the table by header matching, never by these.
- `movimientos-3` pads concepts to a fixed 32 chars, and the bank itself has lossily mangled
  some (`RECIBO MINA P BLICA D AI` — a stripped `Ú`). The encoding is fine; the source data
  is damaged. Concept equality can never be required.
- `movimientos-4`'s `fecha valor` runs **+0 to +2 days** after `fecha`; the other two drift
  −2 on some rows. That is the real-world basis for the match tolerance.
- `movimientos-4`'s signs already follow Actual's credit-card liability convention
  (purchases negative, `ABONO EN TARJETA DE CREDITO` +2800) — **no sign flip needed**.

### Two findings that change the design

**(a) `movimientos-3` and `movimientos-4` are the two sides of the same transfers.**

| Date     | account file                               | card file                                  |
| -------- | ------------------------------------------ | ------------------------------------------ |
| 18–19/08 | `TRASPASO A 4111111111111111` **−2800.00** | `ABONO EN TARJETA DE CREDITO` **+2800.00** |
| 01/09    | `TARJ.CRDTO 4111111111111111` **−420.75**  | `PAGO RECIBO 4111111111111111` **+420.75** |

Two consequences. First, **all amount matching must use signed cents, never absolute** —
under absolute matching the card file scores hits against the checking account, a
false-positive generator that grows with every transfer. Signed matching makes transfer
pairs structurally incapable of colliding. Second, if the card statement is ever pushed into
the _account_ rather than a separate credit-card account, those amounts double-count. The UI
must warn on exactly that. (Open question 5.)

**(b) Two pairs of genuinely identical rows exist in the real data** — `07/08/2026`,
`OP.NET Orden Permanente`, `−150.00`, **twice**; and the same again on `07/09/2026`. A naive
`hash(date, amount, concept)` collapses each pair and silently loses a real transaction. The
occurrence index below is not a nicety.

### Everything else

- **SQLite**: `better-sqlite3` is already in the image via `@actual-app/api`, so "zero native
  deps" is not actually achievable — which removes the main argument for `node:sqlite`.
  Declare `better-sqlite3 ^12.11.1` as a **direct** dependency (same range, so one native
  build and one ABI) and never reach into Actual's transitive copy.
- **SheetJS**: npm `xlsx` is frozen at **0.18.5** (four years stale, known ReDoS advisories);
  current CE is **0.20.3**, distributed only from `cdn.sheetjs.com`. ExcelJS cannot read
  `.xls` at all. (Open question 7.)
- ~~**Microsoft Graph**~~ — researched, then dropped with the OneDrive milestone. The finding is
  kept only because it would be the starting point if this ever comes back: the device
  authorization grant needs no redirect URI and no client secret, which removes all coupling
  between the Azure registration and the Ingress hostname.

---

## Architecture

pnpm workspace monorepo, one deployable process. Fastify serves the API and, in production,
the built SPA from the same origin — one host, one port, no CORS, and the session cookie
works unchanged on mobile.

Three packages, not one: `web` needs `lib: ["DOM"]` + `jsx: react-jsx`, `server` must not see
DOM globals, and the zod DTOs are consumed by both.

```
bank-repost/
├─ .gitignore .gitattributes     TRACKED — see Step 0
├─ package.json                  root: the five scripts node.nix probes for
├─ pnpm-workspace.yaml  tsconfig.base.json  eslint.config.js  vitest.config.ts
├─ devenv.nix                    node stack, Node 22 pin   (untracked — OQ 8)
├─ Dockerfile  .dockerignore
├─ .github/workflows/ci.yaml     verbs → image → ghcr.io
├─ docs/deploy.md                THE deployment contract
├─ deploy/example/               deployment, service, pvc, ingress, configmap, secret.example
├─ tools/{redact-fixture,hash-password,check-no-pii}.ts
└─ packages/
   ├─ shared/src/{dto,status,money}.ts     zod HTTP contract, enums, Cents/IsoDate brands
   ├─ server/src/
   │  ├─ index.ts    config → migrate → app → listen → SIGTERM drain
   │  ├─ app.ts      buildApp(deps): FastifyInstance   ← no listen, so app.inject() works
   │  ├─ config.ts   zod env, parsed once, frozen
   │  ├─ db/         better-sqlite3 + Kysely + plain SQL migrations
   │  ├─ auth/       scrypt verify, sealed cookie session, /api guard
   │  ├─ parse/      raw-workbook, profile, registry, sanitize, layouts/*
   │  ├─ domain/     fingerprint, matcher, account-detection      ← all PURE
   │  ├─ actual/     gateway (the mutex), port, fake, mirror, push, reconcile
   │  ├─ jobs/       serial in-process queue + SSE broadcast
   │  └─ routes/     files, transactions, accounts, jobs, auth, setup, health
   └─ web/src/{routes,components,lib}/
```

**`actual/port.ts` is the seam that makes this tractable.** It is the only interface the rest
of the server knows. `real.ts` wraps the API behind the mutex; `fake.ts` is an in-memory
implementation that **reimplements Actual's reconcile semantics** — `imported_id` first, then
exact-amount ±7 days, with `strictIdChecking` behaviour. About 40 lines now that the real
algorithm has been read, and it makes the fake a behavioural contract rather than a stub. The
consequence is that the parsers, the matcher, the detector and the entire UI are buildable and
fully testable before any credential exists.

Interop: `@actual-app/api` is CJS with an `exports` map, and named-import interop from ESM
depends on `cjs-module-lexer` succeeding on a 27 MB bundle. Use
`createRequire(import.meta.url)` inside `real.ts` — deterministic, full types, weirdness
confined to one file.

---

## Domain layer

### Primitives

Three branded types, enforced at the boundary, because these are the values a bug corrupts:

```ts
type IsoDate = string & { __iso: unique symbol }; // exactly 'YYYY-MM-DD', no time, no zone
type Cents = number & { __cents: unique symbol }; // signed minor units, never a float
type Instant = string & { __instant: unique symbol }; // UTC ISO-8601, audit timestamps only
```

**The whole pipeline is timezone-free.** No `Date` object appears in a parsed row, in the DB,
or in an Actual payload — enforced by `cellDates: false` on the SheetJS read and by a property
test. With `cellDates: true`, SheetJS builds dates in local time and
`d.toISOString().slice(0,10)` in Europe/Madrid shifts a midnight-local date back a day. Store
`TEXT 'YYYY-MM-DD'` with a `GLOB` CHECK, so lexicographic order _is_ chronological order and
index range scans work directly. `TZ=Europe/Madrid` in the pod is belt and braces.

Money never touches float arithmetic: `-108.11 * 100 === -10810.999999999998` in IEEE 754, so
numeric cells route through `v.toFixed(minorUnit)` and a textual digit shift. `minor_unit`
lives on the account rather than being hardcoded to 2.

### Parsing

SheetJS is isolated behind a `RawWorkbook` (dense cells, merges, number formats, OLE props,
`date1904` from the `DATEMODE` record, content hash). Profiles never see SheetJS types, so
everything downstream is pure and testable from JSON.

```ts
interface StatementProfile {
  readonly id: string; // persisted; bump the suffix on behaviour change
  readonly statementKind: 'account' | 'card';
  readonly dateOrder: 'dmy' | 'mdy' | 'ymd';
  readonly dateField: 'booked' | 'value';
  readonly signPolicy: 'signed' | 'debit_positive' | 'credit_positive';
  readonly priority: number; // specific 100+, generic fallback 0
  detect(wb: RawWorkbook): ProfileMatch | null; // cheap, pure, confidence 0..1 + reasons
  parse(wb: RawWorkbook, m: ProfileMatch, o: ParseOptions): ParsedStatement;
}
```

Three specific profiles, each scoring 1.0 on its own file and 0 on the other two, keyed on the
findings above: sheet name, OLE author, the merged title cell (accent-folded), and an exact
header-label sequence. Plus **`generic-header-scan-v1`**, which scores every row in the first
40 by fuzzy-matching normalized labels against a Spanish/English synonym table
(`fecha`/`f. operacion`/`date`; `importe`/`importe de la operacion`/`amount`;
`debe`/`cargo`/`haber`/`abono`; `saldo`; …), requires a date role plus an amount-or-debit-or-
credit role, and resolves `fecha valor` vs `fecha` **by label specificity, not position** —
necessary because in `movimientos-3/4` `fecha valor` is the _third_ column.

The fallback **caps its confidence at 0.49** so it can never outrank a real profile, and always
emits `GENERIC_PROFILE_USED` with `blocksPush: true` until the user confirms the column map
once. That confirmation is stored in `layout_overrides` keyed by `layout_signature`, which is
how a new bank becomes a permanently silent path. Below 0.20 from everything, the file goes to
`parse_failed` with the header-scan trace attached, so the user sees what was examined.

`ParsedStatement` carries `rows`, plus a `discarded[]` array (`BLANK`, `REPEATED_HEADER`,
`FOOTER_TOTAL`, `NO_DATE`, `NO_AMOUNT`) and a `diagnostics[]` array with a `blocksPush` flag.
**Nothing ever vanishes silently** — a row we chose not to import is visible with its reason.

**The balance-continuity invariant is the highest-value validator**, and it holds on the real
data (31/31 and 19/19 links, zero mismatches). Run it in integer cents in both directions and
keep the direction that closes — that also detects the sheet order, which really is descending
in `Unknown-2` and ascending in the others. One check simultaneously catches locale
misdetection, sign inversion, dropped rows, phantom rows and duplicated rows, and it derives
`openingBalance` (3282.21 for `movimientos-3`), which powers balance-anchored account
detection. A broken chain is `BALANCE_CHAIN_BROKEN`, `blocksPush: true`.

**Send the booked date (`fecha`), not `fecha valor`.** It is the date the balance column is
ordered by and the date the chain closes on; Actual's own bank sync maps GoCardless
`bookingDate` → `date`, so a mixed budget stays consistent; it is what the bank's UI shows;
and value date drifts, which would destabilize the fingerprint and mis-bucket month
boundaries. Persist **both** plus the `post_date` actually sent, expose `profile.dateField`
with a global override, and when they differ append `Valor: dd/mm/yyyy` to the Actual note.

### SQLite: better-sqlite3 + Kysely + plain SQL migrations

`better-sqlite3` direct (reasoning above), **Kysely** as a typed query builder — no schema DSL
to keep in sync, no codegen in the build, and `sql` escape hatches for the parts that need raw
SQL (`ROW_NUMBER() OVER (PARTITION BY …)` for the occurrence index, the fuzzy candidate query,
partial indexes). Drizzle would want to own the schema definition; for hand-tuned partial
indexes, CHECK-enforced enums and a state machine that is the wrong trade.

Migrations are numbered `.sql` files with a ~40-line runner keyed on `PRAGMA user_version`,
each applied in one transaction alongside a `migrations` row with a checksum; boot verifies
checksums of applied files and refuses to start on a mismatch. Forward-only, with an automatic
`VACUUM INTO` snapshot before each migration. **`STRICT` tables throughout** — a mistyped
column should be an error, not a silent coercion, when the values are money. Per-connection
pragmas: `journal_mode=WAL`, `foreign_keys=ON` (off by default in SQLite), `busy_timeout=5000`,
`synchronous=NORMAL`.

Our DB lives **outside** Actual's `dataDir`, and raw uploads are content-addressed on disk
rather than as BLOBs — it keeps `app.db` small, makes backups fast, and allows re-parsing
historical files after a parser upgrade:

```
$DATA_DIR/app.db                       ours (+ -wal, -shm)
$DATA_DIR/blobs/ab/cd/<sha256>.xls     raw uploads, retained for re-parse and audit
$DATA_DIR/actual/                      @actual-app/api dataDir
$DATA_DIR/backups/
```

Tables:

| Table                                               | Purpose                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `accounts`                                          | mirror of Actual accounts — `official_name`, `external_id`, **`note`** (via `getNote`), `offbudget`, `closed`, `kind`, `currency`, `minor_unit`, `balance_current`, `missing_in_actual`                                                                                                                                                                      |
| `account_identities`                                | **strong** keys: `iban`, `iban_last6`, `pan`, `pan_last4`, `layout_signature` → account, with `weight`, `origin` (`user`/`learned`/`actual_metadata`), `confirmed_at`, `hit_count`. Unique on `(kind, value, account_id)` but **deliberately not on `(kind, value)`** — two accounts claiming one IBAN is a mistake to surface as ambiguity, not to crash on |
| `account_hints`                                     | **soft/statistical**: `profile_id`, `sheet_name`, `producer`, `concept_token`, `counterparty_pan`, `recurring_amount`, each with `positive`/`negative` counters                                                                                                                                                                                              |
| `layout_overrides`                                  | a user-confirmed column map keyed by `layout_signature`                                                                                                                                                                                                                                                                                                      |
| `source_files`                                      | provenance (`content_hash` unique, `source`, `source_ref`, `source_etag`), parse results, `balance_chain_ok`, `row_set_hash`, `statement_key`, `supersedes_file_id`, account resolution + `account_candidates_json`, match metadata, `status`, `push_lease_until`                                                                                            |
| `transactions`                                      | staged rows: `sheet_row` (the audit trail back to the exact `.xls` row), both dates + `post_date`, `amount_cents`, `balance_cents`, `concept_raw`/`concept_norm`/`payee_name`, `dup_group_key`, `occurrence`, `fingerprint_core`, `fingerprint`, `imported_id`, `match_state`, `match_score`, `actual_txn_id`, `push_state`, `include`, `skip_reason`        |
| `push_runs` / `push_batches`                        | the audit ledger — request/preview/response JSON per batch                                                                                                                                                                                                                                                                                                   |
| `actual_snapshots` / `transaction_match_candidates` | what we matched against, and the evidence behind each decision                                                                                                                                                                                                                                                                                               |

The one index worth naming: `uq_txn_pushed_fp` — a **partial unique index** on `fingerprint`
`WHERE push_state = 'pushed'`. It is the database-level backstop that makes it impossible for
a logic bug to mark the same fingerprint pushed twice.

Its consequence is `push_state = 'superseded'`, added in migration 004. When two statements
overlap — the normal case, since banks start the next export where the last one began rather
than where it ended — both files carry the same transaction under the same fingerprint, and
only one of the two rows can ever be `'pushed'`. `selectPushCandidates` excludes the other one,
correctly, and for a while that row had nowhere to go: it stayed `'pending'`, and
`finalizeFileStatus` went on counting as outstanding something no push could ever clear, so the
file sat on `partially_pushed` with nothing left to send, through every re-check. `'superseded'`
is the state it should always have had — the transaction is in Actual, this row is not the one
that put it there, which is what `match_state = 'already_pushed'` had been saying all along.
Rows are retired when a file is matched and again before a push; `settleSuperseded()` runs the
same sweep at boot and recomputes the file statuses that were derived from them.

### Fingerprinting and dedup

**Our own idempotency.** File level is `content_hash` (sha256, unique) — a re-upload of
identical bytes returns the existing file id and creates nothing. A remote source would additionally
short-circuits on unique `(source, source_ref, source_etag)` so an unchanged remote item is
never re-downloaded.

Row level is a three-layer key, and the middle layer is the one that matters:

```
dup_group_key   = sha256(account_id | post_date | amount_cents | concept_norm)
occurrence      = ROW_NUMBER() OVER (PARTITION BY dup_group_key ORDER BY sheet_row)
fingerprint_core= sha256(dup_group_key | occurrence)        -- account-independent
fingerprint     = sha256(account_id | fingerprint_core)
imported_id     = 'br1_' + fingerprint.slice(0, 32)
```

Without `occurrence`, the four real `OP.NET Orden Permanente −150.00` rows collapse into two
and the app silently drops two genuine transactions. With it, they are distinct and stable.

The failure mode to understand: **re-exporting the same period with one extra row inserted
_before_ a duplicate group shifts nothing** — `occurrence` partitions by the group key, not by
absolute row position, so an unrelated insertion cannot renumber it. What _does_ renumber is a
row being added _inside_ a duplicate group (a third identical €150 on the same day), which
makes the third row a new fingerprint — correct — and leaves the first two stable — also
correct. Emit `DUPLICATE_ROW_GROUP` on every group larger than one so these are always visible.

`account_id` is inside `fingerprint` even though Actual's lookup already scopes by account, so
that a row pushed to the _wrong_ account never counts as done for the right one. The cost is
that changing a file's account invalidates every `imported_id` — correct semantics, handled
explicitly in the recovery flow.

**Treat the recipe as a public API from the first push.** The `br1_` prefix is a scheme
version: changing the recipe without migrating re-adds everything. If it must change, walk
`transactions WHERE actual_txn_id IS NOT NULL` and `updateTransaction(id, {imported_id})`
_before_ any push under the new scheme.

### Matching against Actual

Four passes against the resolved account, cheapest first, all re-runnable:

| Pass | Basis                                                  | Result                                |
| ---- | ------------------------------------------------------ | ------------------------------------- |
| 0    | our own DB: same `fingerprint` already `pushed`        | `already_pushed`, score 1.0           |
| 1    | exact `imported_id` in Actual (one AQL query per file) | `matched`, 1.0                        |
| 2    | exact **signed** cents, within ±3 days, fuzzy concept  | scored                                |
| 3    | no candidate                                           | `unmatched`, weak candidates attached |

```
score        = 0.45 * dateScore + 0.55 * conceptScore
dateScore    = 1 - |Δdays| / (toleranceDays + 1)
conceptScore = max over (imported_payee, payee.name, notes) of sim()
sim(a,b)     = 0.60 * tokenSetJaccard(a,b) + 0.40 * (1 - levenshtein/maxLen)
```

That blend is chosen from the real data. Spanish concepts are **truncated**
(`RECIBO ASOCIACION ESPANOLA CONTRA` cut at 33 chars; `movimientos-3` pads/cuts at 32) and
**lossily mangled** (`MINA P BLICA D AI`). Jaccard degrades gracefully under truncation where
edit distance falls off a cliff; Levenshtein catches single-character mangling where Jaccard
drops a whole token. Both failure modes are present, so both legs are needed.

Assignment is greedy one-to-one with each Actual id claimed once, mirroring Actual's own
`hasMatched`. Thresholds: accept at **0.70** with a **0.15** margin over the runner-up;
`ambiguous` between 0.45 and 0.70 or when two candidates tie inside the margin; `unmatched`
below 0.45.

- **`toleranceDays = 3`** — the observed booked-vs-value drift is +0..+2 and −2 days, so ±3
  absorbs it plus weekend posting, while staying far below the 28–31 day spacing of recurring
  charges. That matters precisely because the real file has four monthly €150 standing orders
  that must never cross-match to the previous month. Actual's own ±7 is fine for
  merge-avoidance but too loose for a per-row check mark.
- **`0.15` margin** only bites when two Actual transactions share an amount within ±3 days —
  exactly the identical-€150 case. Then both score alike, the margin fails, and the row is
  `ambiguous` rather than silently mis-linked. That is the right answer.
- Concretely, for the two identical €150 rows with one present in Actual: the greedy pass gives
  the first row `matched`, and because the single Actual transaction is now claimed, leaves the
  second `unmatched`. One is in the budget, one is not — correct.

**Always filter `is_child: false` and use `.options({splits: 'grouped'})`.** If the user split a
−100 into −60/−40, an amount-exact query would also see the children and double-count in both
the matcher and the overlap scorer.

### Pushing

```ts
await api.importTransactions(accountId, batch, {
  defaultCleared: true, // statement rows are settled
  reimportDeleted: false, // OVERRIDE: Actual's default is true
  payeeNameNormalization: 'original', // OVERRIDE: default title-cases our payees
});
```

Both overrides are deliberate. `reimportDeleted: false` means a transaction the user deletes
inside Actual stays deleted instead of returning on the next push. `'original'` stops Actual
title-casing the payees we already cleaned; the raw bank string always also goes into
`imported_payee`, which is what Actual's own fuzzy matcher compares against.

Payload per row: `date: post_date`, `amount: amount_cents`, `imported_id`,
`imported_payee: concept_raw` verbatim, `payee_name` (a **format-level** prefix strip only —
`COMPRA EN LIDL RUB -MIRASOL` → `LIDL RUB -MIRASOL`, `TRF.EX-100000001 DE NOMBRE APELLIDO` →
`NOMBRE APELLIDO` with `Ref. 100000001` in notes), `notes` only when there is something to say,
`cleared: true`. **Merchant-level renaming stays in Actual's rules engine**, which
`importTransactions` runs, so the user manages payee consolidation where they already do it and
there is one source of truth. The file/row trace lives in our DB, not in Actual's notes.

**Push rows we already flagged `matched`, on purpose.** Actual merges them into the pre-existing
transaction and stamps our `imported_id` on it, permanently converting a fuzzy match into an
exact pass-1 match that is immune to re-push forever. The exception is `reconciled` rows, which
Actual refuses to touch and so never get stamped — mitigated by storing `actual_txn_id` from our
own matcher so our pass 0/1 recognizes them locally.

**`importTransactions` returns id arrays with no mapping back to input rows.** One extra read
closes the gap exactly, because `imported_id` is unique per account:
`aqlQuery(q('transactions').filter({account, 'imported_id.$oneof': batchIds, tombstone: false}))`.
And when correlating `updatedPreview`, key on `imported_id`, **never on array index** — that
array contains only matched rows, and only some carry `existing`.

### Account detection

```
0. Refresh the mirror: sync(); getAccounts(); getNote(id) each. Candidates = open, present.
   Currency mismatch with the budget → needs_account, STOP.

1. IDENTITY / LEARNED  (short-circuit)
   Tokens: header IBAN, self-role PANs, layout_signature.
   account_identities hit: iban/pan 0.98 · layout_signature 0.90 · origin 'user' 1.00
   Actual metadata (normalized): external_id == iban 0.98 · official_name/note/name
   contains iban 0.95 · contains iban last-6 or self-PAN last-4 0.72
   Exactly one ≥ 0.90 → RESOLVE. Two or more → needs_account 'ambiguous'.

2. BALANCE ANCHOR   (account statements with a verified chain only)
   expected = openingBalance;  actual = getAccountBalance(id, dayBefore(period_from))
   exact → 0.90 · within 5 cents → 0.55 · else 0
   328221 cents matching to the cent is effectively unique across a personal account set,
   and it is the ONLY strong signal available for movimientos-3.xls.
   Capped at 0.90 because it is only valid if the account is up to date through that date.

3. OVERLAP
   Actual rows in [period_from - 3, period_to + 3], is_child: false, tombstone: false.
   Maximum one-to-one match on SIGNED cents equal AND |Δdays| ≤ 3.
   hits < 3 → 0;  else min(0.97, 0.55 + 0.45 * recall)

4. HINTS   laplace = (positive+1)/(positive+negative+2);  capped at 0.60 — never decisive.

5. score = max(the four).  ACCEPT if score ≥ 0.65 AND margin ≥ 0.15,
   or if basis is identity and score ≥ 0.90 (identity beats margin).
   Otherwise → needs_account with reason no_evidence | below_threshold | ambiguous.

6. On accept: write the resolution, THEN compute fingerprint + imported_id for every staged
   row (they were NULL until now), then LEARN — upsert identities for every self token and
   the layout signature, bump hint counters. The second file from the same source resolves
   in step 1, instantly, with zero API calls.
```

`hits >= 3` is belt and braces on top of signed matching: with signed cents the card file scores
0 hits against the checking account, and even with a future `signPolicy` bug it would score only
2 (the transfer pair) — still rejected. Three exact-cent, ±3-day, signed coincidences across a
handful of personal accounts is not a coincidence. `0.65` sits just below `0.55 + 0.45 × 0.30`,
deliberately making "3 hits and ≥30% recall" the minimum auto-accept.

**The honest limitation, and why the user's second requirement is the load-bearing one.** A
statement containing only transactions Actual has never seen has zero overlap against every
account, and no scoring can fix that. Which is exactly why _"if the app cannot identify the
account it should not process the file and wait for user input"_ is the requirement that makes
this work. Expected first-run outcomes: `Unknown-2.xls` resolves at step 1 **if** its IBAN is in
the Actual account's name or note; `movimientos-3.xls` has no identifier at all and will most
likely land in `needs_account`; `movimientos-4.xls` has a self-PAN, which alone scores 0.72 and
also lands in `needs_account`. After one manual resolution each, all three resolve instantly
forever.

> **Two-minute action that removes the hardest part of this app:** paste each account's full
> IBAN — and the card PAN — into that account's **note** in the Actual UI. `getNote(accountId)`
> reads it back, step 1 fires, and detection becomes deterministic and instant from day one, with
> no scoring and no thresholds. The learned-mapping table gets there anyway after the first manual
> resolution; the note gets you there immediately and survives a database reset.

### Pipeline

```
                       ┌──────────────────────────────────────────────┐
                       ↓                                              │
uploaded ─parse→ parsed ─resolve→ account_resolved ─match→ matched ─push┤
   │               │                    │                    │         │
duplicate    parse_failed         needs_account ←────────────┘         ↓
                                        │ (user picks)            pushing
                                        └→ account_resolved      ↙   │   ↘
                                                     consolidated  partially_pushed  push_failed
```

Every transition is idempotent and re-runnable:

| Stage   | Key                                                | Notes                                                                                                                                                         |
| ------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| upload  | `content_hash` unique                              | duplicate detected at insert                                                                                                                                  |
| parse   | pure `f(bytes, parser_version, profile, override)` | **refuses to delete pushed rows** — re-parse into a shadow set and diff instead, because a pushed row is the only link to a transaction that exists in Actual |
| resolve | pure `f(file, accounts, identities, hints)`        | learning is upsert-only                                                                                                                                       |
| match   | pure `f(rows, snapshot, config)`                   | snapshot hashed so the UI can say "3 hours old"                                                                                                               |
| push    | `imported_id` + `uq_txn_pushed_fp`                 | inert on replay                                                                                                                                               |

A `blocksPush` diagnostic still lands in `parsed` with the push action disabled — do not conflate
"cannot parse" with "parsed, but look at this".

**Push, in order:** take a `push_lease_until` (Fastify is concurrent even single-process, so the
lease is a real guard); batch at 250; per batch write a `push_batches` row with the exact payload,
run `dryRun: true` and persist the prediction, run the real call, then resolve `actual_txn_id`
with the `imported_id.$oneof` read, then commit the bookkeeping in one transaction — so a crash
loses at most one batch of bookkeeping. Finally `sync()` to flush the CRDT messages, then
recompute the file status.

**Recovery is re-run, not rollback**, and it is safe purely because `imported_id` is
content-derived. Retry always begins with **`reconcilePushRun(runId)`**: read Actual by
`imported_id` for every row in the run and set our state from the truth rather than our last
guess. That handles the nastiest case — the write succeeded but the process died before
committing. Then re-send: rows already in Actual hit reconcile pass 1 and are never added.

- **Crash while pushing** — on boot, find `status='pushing' AND push_lease_until < now`, run
  `reconcilePushRun`, transition. Also expose it as a manual "Verify against Actual" button and
  a periodic repair job; it is idempotent and read-only against Actual.
- **Server unreachable mid-run** — `importTransactions` writes to the _local_ embedded DB and
  `sync()` is what reaches the server, so a network failure at that step leaves the data locally
  correct and un-synced. Retry `sync()` with backoff; never re-send the transactions.
- **Account override after a push** — changing the account invalidates every `imported_id`. Show
  the pushed rows, offer to delete them from the old account (`deleteTransaction`, with its own
  `push_runs` row for the audit trail), reset those rows to pending, then re-resolve and re-push.
  Never silently, and never leave orphans in the wrong account without saying so.

### One truthfulness detail

**Actual's fuzzy window is ±7 days; ours is ±3.** So Actual may merge a row we displayed as
"will be added". That is not a duplicate, but the UI would be lying. Fix: the `dryRun` pre-flight
runs immediately before the real call and any disagreement renders as _"Actual will merge this
into an existing transaction"_ rather than _"will add"_.

---

## Front end

**Vite · React 19 · Tailwind 4 via `@tailwindcss/vite` · `motion` · TanStack Router ·
TanStack Query 5.**

- **TanStack Router** over React Router: typed params and search params end to end, and it does
  not require Node ≥22.22 the way `react-router@8` does.
- **Radix primitives + Tailwind, seeded from shadcn/ui** — the CLI copies source into the repo,
  so this is "hand-rolled with a competent starting point". Radix matters most for correct
  touch/pointer handling on `Select` and `Dialog`, which is exactly where hand-rolled mobile
  components fail.
- Long work is a **job, not a request**: `POST /api/files/:id/push` returns `{jobId}` and the
  client patches its cache from an **SSE** stream. One-way traffic, plain HTTP,
  auto-reconnecting `EventSource`, zero dependencies — a WebSocket would buy nothing and cost an
  nginx annotation.
- **Animation tokens in one file** so the app reads as one system. `AnimatePresence` +
  `motion.div layout` for the file list; a shared `layoutId` between the inbox card and the file
  header gives a real "zoom into the file" transition. A document-level `dragenter` listener
  raises a full-viewport drop overlay so a file can be dropped anywhere on the page — the single
  highest-value polish detail here. **Cap the row stagger** at `Math.min(i, 25) * 0.015`, or a
  400-row statement takes six seconds to appear. One top-level `MotionConfig` driven by
  `useReducedMotion()`.
- **Mobile-first, not desktop-shrunk**: below `md` the transaction table _becomes a card list_
  rather than scrolling five financial columns sideways. Bottom tab bar, actions in a
  drag-to-close sheet, sticky action bar with `env(safe-area-inset-bottom)`, 44px targets,
  `tabular-nums` on every amount, `dvh` not `vh`.

**Screens.** _Inbox_ — dropzone and cards for files
needing attention showing source, status, `22 transactions · 14 already in budget · 8 new`, and
the detected account with its confidence; a file needing an account **inlines the picker** so
resolving it is one tap with no navigation. _File detail_ — the account selector, a summary
strip, per-row match state, an expandable view of the Actual transaction a row matched, a per-row
ignore toggle, and a primary _Push 8 new transactions_ that opens the dry-run preview. _History_
— a status timeline per file, grouped by month, with re-parse / re-check / view-raw-grid.
_Settings_ — Actual connection, learned identities **with a delete
button** (a wrong learned mapping is worse than none, so learning must be visible and revocable),
and the tunable thresholds.

**The `needs_account` panel is the most important screen in the app**, because it is where a
heuristic either earns trust or loses it. It must show: the reason in words; what was found in the
file (IBAN/PAN with the exact evidence string, profile and confidence, sheet and header row,
period, row count, `opening 3.282,21 → closing 1.874,02 · balance chain verified`); the **ranked
candidates with concrete matched pairs side by side** — `07/08 −150,00 "OP.NET Orden Permanente"
↔ 07/08 −150,00 "Orden Permanente" Δ0d` — because concrete evidence is what makes a human
confident in one glance and a bare percentage is not; a first-20-rows preview with the resolved
column mapping as headers, so a mis-mapped column is visible before anything is pushed; actions to
pick any open account, create a new Actual account pre-filled from the statement, or skip; a
_Remember this for future files_ checkbox (default on) listing exactly what will be learned; and
**a warning when a card statement is being mapped to an account that already holds aggregate card
settlement rows** — the real data has exactly this, and getting it wrong double-counts €420,75 and
€2 800,00.

---

## devenv wiring

```bash
cd /Users/jaime/baseProject && ./bin/base link bank-repost --lang node
cd repos/bank-repost && direnv reload && pnpm install
```

`--lang` _replaces_ the stack list, so this correctly drops the now-unneeded `python.nix`.

```nix
{ pkgs, ... }:
{
  name = "bank-repost";

  # pnpm is already the shared default; pin it so a future default change
  # cannot silently swap the lockfile format.
  base.node.packageManager = "pnpm";

  # node:22-bookworm-slim is the runtime image, and better-sqlite3 ships
  # prebuilds per Node ABI. One Node major everywhere.
  languages.javascript.package = pkgs.nodejs_22;

  packages = [
    # node-gyp fallback if a better-sqlite3 prebuild is ever missing for this
    # platform. Unused on the happy path; cheap insurance.
    pkgs.python3
    pkgs.sqlite # the CLI, to inspect app.db by hand
  ];
}
```

Root `package.json` — the script _names_ are dictated by the shared module, which probes
`require("./package.json").scripts[name]` relative to CWD:

| Verb    | Script   | Command                                                                    |
| ------- | -------- | -------------------------------------------------------------------------- |
| `fmt`   | `format` | `prettier --write . && eslint . --fix`                                     |
| `lint`  | `lint`   | `prettier --check . && eslint . && pnpm -r typecheck && pnpm check:no-pii` |
| `check` | `test`   | `vitest run` — never bare `vitest`, or `check` hangs                       |
| `build` | `build`  | `pnpm -r build` (topological: shared → server/web)                         |
| `run`   | `dev`    | `concurrently -k` the server (`tsx watch`, :3000) and Vite (:5173)         |

`lint` includes typechecking, per the workspace convention that lint means "static analysis **and
type checks**", and the PII gate rides along so it cannot be forgotten. In dev, Vite proxies
`/api` → `127.0.0.1:3000`, so the browser talks to one origin and there is no CORS config to get
wrong. The server is **not** bundled (bundling a 27 MB CJS tree with a `.node` binary is pure
downside); `@fastify/static` plus an SPA-fallback `setNotFoundHandler` serves the web dist.

---

## Container and CI

**Dockerfile**, multi-stage on `node:22-bookworm-slim`:

1. `deps` — corepack pnpm, `pnpm install --frozen-lockfile` with a BuildKit store cache.
   `python3 make g++` are installed **here only**, so a missing prebuild degrades to a build
   rather than a hard failure and the toolchain never reaches the runtime layer.
2. `build` — `pnpm -r build`, then `pnpm deploy --filter server --prod /out` to flatten the
   workspace into a self-contained tree with no symlinks.
3. `runtime` — `/out` plus the web dist, `USER 1000`, `EXPOSE 3000`, no pnpm, no store.

Not alpine (a 27 MB engine bundle on musl is an unforced risk) and not distroless yet — on a
single-replica stateful pod, the moment you need a shell to `sqlite3` the DB or `ls /data` is
exactly the moment things are broken. Distroless is a later hardening step.

**`.github/workflows/ci.yaml`**, two jobs:

- `verify` — `actions/setup-node@v4` (Node 22) + corepack pnpm + cache, then
  `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm test`, `pnpm build`. Deliberately **not**
  run through devenv: `base` put `devenv.nix`/`devenv.yaml`/`.envrc` into this repo's
  `.git/info/exclude`, so they are not in git and CI cannot use them. Because CI runs the same
  npm scripts the local verbs run, the two cannot drift.
- `image` — on `main` and tags, `docker/build-push-action` → `ghcr.io/<owner>/bank-repost`,
  tagged with the **git SHA** (plus `latest` for convenience only), `linux/amd64`. Your GitOps
  repo pins a SHA tag — never `latest`, which with `Recreate` gives an un-rollbackable deploy.

---

## Deployment contract — `docs/deploy.md` + `deploy/example/`

This repo documents and exemplifies; your GitOps repo applies.

**Exactly one replica, `strategy.type: Recreate`** — a correctness constraint, not a preference.
Three single-writer resources sit on the volume: our SQLite file, Actual's `dataDir` budget
cache, and that cache's CRDT sync state. Two pods would each `downloadBudget` into their own
cache and could both decide the same row is new and push it before either called `sync()` — the
exact duplicate this app exists to prevent. `RollingUpdate` is actively broken: the new pod
blocks forever attaching an RWO PVC the old one still holds. The consequence, said out loud:
**every deploy and every node drain is 10–60 s of downtime** while `downloadBudget` warms.

**Probes.** Getting these wrong makes the pod flap.

- `GET /healthz` — liveness. Process alive only. **Never** touches Actual, the DB, or the
  network, so a slow `downloadBudget` or a restarting actual-server cannot kill the pod.
- `GET /readyz` — readiness. SQLite open, migrations applied, budget loaded; 503 while the first
  download runs.
- `startupProbe` with `failureThreshold: 30` (150 s), because a cold `downloadBudget` genuinely
  takes 30–60 s and would otherwise trip liveness during boot.

**Volume** — one 5Gi RWO PVC at `/data` with the four subdirectories above, created by the
entrypoint. 5Gi rather than 2Gi because the Actual cache grows with the budget and blob retention
is unbounded until a retention policy lands.

**Pod hardening** — `runAsNonRoot`, `readOnlyRootFilesystem: true` with an `emptyDir` at `/tmp`,
`drop: ["ALL"]`, `seccompProfile: RuntimeDefault`. Requests `100m`/`512Mi`, limits `1`/`1Gi` —
loot-core loads the whole budget in-process, so 256Mi will OOMKill on a multi-year budget.
`terminationGracePeriodSeconds: 40` with `preStop: sleep 5` (so the endpoint leaves the Service
first) and a SIGTERM handler that stops accepting jobs, drains the queue, calls
`actual.shutdown()`, and closes SQLite.

**Routing — corrected at M7 to match the cluster as it actually is.** This plan assumed an nginx
Ingress. home-ops routes everything through **Gateway API** `HTTPRoute`s attached to the
`envoy-internal` gateway in the `network` namespace, which is how `actual` itself is exposed. So
there is no Ingress, and none of the nginx annotations below apply — no `proxy-body-size`, no
`proxy-read-timeout`. The equivalent knobs, should uploads or long responses ever need them, live
on the Gateway listener and in `HTTPRoute` timeouts.

The rest of the deployment follows the shape every other app in that repository uses, which is
worth more than following this document: a Flux `Kustomization` with `postBuild` substitution, the
bjw-s `app-template` chart from an `OCIRepository`, an `ExternalSecret` reading 1Password through
the `onepassword` `ClusterSecretStore`, and the `volsync` component for the data volume. See
`docs/deploy.md` and `deploy/`.

~~**Ingress**~~ — kept because the reasoning still applies wherever the equivalent setting lives:
`proxy-body-size: 16m` for uploads, `proxy-read-timeout: 3600` for SSE, TLS via cert-manager, and
`whitelist-source-range` to your home/VPN CIDR as an extra layer. Fastify runs
`trustProxy: true` so `req.ip` is real for rate limiting — which makes it essential that any
absolute URL is built from `PUBLIC_BASE_URL` and **never** from `Host`/`X-Forwarded-Host`.
Optionally a default-deny egress NetworkPolicy allowing only DNS and actual-server: this app
reads bank statements, and a compromised dependency should not be able to phone home. With
OneDrive dropped there is no third-party egress at all, which makes that policy trivial to write
and worth actually writing.

### Environment

`config.ts` validates everything with zod once at boot and prints a readable list of what is
missing, so a misconfigured pod fails clearly rather than having `undefined` surface forty lines
deep.

**ConfigMap** (nothing here is a credential, which keeps `kubectl describe` useful): `NODE_ENV`,
`PORT=3000`, `LOG_LEVEL`, `PUBLIC_BASE_URL`, `DATA_DIR=/data`, `WEB_DIST_DIR`,
`ACTUAL_SERVER_URL` (in-cluster, e.g. `http://actual.actual.svc.cluster.local:5006` — plain http
is fine inside the cluster), `ACTUAL_SYNC_ID`, `COOKIE_SECURE=true`, the matching tunables, and
**`TZ=Europe/Madrid`**.

**Secret**: `ACTUAL_PASSWORD`, `APP_PASSWORD_HASH`, `SESSION_SECRET`. (`TOKEN_ENCRYPTION_KEY`
went with OneDrive: nothing else in the app stores a third-party credential at rest.)
(`ACTUAL_BUDGET_ENCRYPTION_PASSWORD` is not needed: the budget is not E2E encrypted — OQ 2.)
`deploy/example/secret.example.yaml` carries placeholders and a pointer to SOPS or
sealed-secrets; the real Secret is never committed.

### First run must not crashloop

The k8s-specific decision that matters most: **missing Actual credentials must not kill the
process.** A `CrashLoopBackOff` gives no UI, no findable logs, and no way to complete an
interactive OAuth. So those vars are optional in the schema, their absence puts the app in a
`degraded` mode (`/healthz` and `/readyz` both 200, `{actual: "unconfigured"}`), and the SPA
renders Settings explaining what is missing from `GET /api/setup/status`. Only
`APP_PASSWORD_HASH` and `SESSION_SECRET` are hard requirements, because without them the app
cannot be safely exposed at all.

### App auth

A **stateless signed cookie** keyed from `SESSION_SECRET`, so sessions survive the pod restart
that happens on _every_ release under `Recreate`. `httpOnly`, `secure`, `SameSite=Lax`, 30-day
rolling, re-issued at most once a day so "rolling" costs one `Set-Cookie` rather than one per
request.

> **Deviation from this plan, decided while building M5.** It said `@fastify/secure-session`, which
> seals the cookie with libsodium — and pulls in `sodium-native`, a second native module. That
> contradicts the very next sentence, which chooses scrypt over argon2 and bcrypt precisely because
> "the native surface here is already as small as Actual allows". The session's entire content is
> the timestamp it was issued at; there is nothing in it the client may not read. So **signing is
> the right primitive and encryption would be theatre**, and `@fastify/cookie`'s signed cookies
> give exactly that with no native dependency and no hand-rolled crypto. Dropping OneDrive removed
> the counter-argument: `TOKEN_ENCRYPTION_KEY` and its AES-256-GCM cache were the only other place
> the app would have sealed anything, so there is no longer a shared primitive to be consistent
> with.

Two details the tests pin down, because both are ways this goes quietly wrong. A session dated in
the **future** is rejected, so a clock change cannot extend one indefinitely. And logout uses
`clearCookie`, not `setCookie` with an empty value — a _signed_ empty string is not empty, it is a
signature, and the browser would go on storing it. The password is verified with `node:crypto.scrypt` (N=2¹⁶) and
`timingSafeEqual` — **not** argon2 or bcrypt, both native modules, and the native surface here is
already as small as Actual allows. `APP_PASSWORD_HASH` comes from `tools/hash-password.ts` so the
plaintext never reaches git or a manifest. `@fastify/rate-limit` on login (5 per 5 min per IP),
`@fastify/helmet` with a CSP that Vite's hashed assets satisfy, and one `preHandler` guarding
everything under `/api` except `login`, `healthz`, `readyz`. `SameSite=Lax` plus an `Origin`
check on mutating routes is sufficient CSRF defence; there is no cross-origin surface. A _missing_
`Origin` is allowed, because a browser always sends one on a cross-origin write — so absence means
a non-browser client, not an attack, and `curl` keeps working.

**The rate limit needs the login route declared inside a nested `register`.** Plugin registration
is deferred to `ready()`, and `@fastify/rate-limit` applies a route's limit through an `onRoute`
hook — so a route declared beside the `register` call is created before that hook exists and is
**silently never limited**. It fails open, with no error and no warning, which is why there is a
test that counts six attempts.

The CSP claim was checked rather than assumed: the built `index.html` carries exactly one external
module script and no inline `<script>` or `<style>`, so `script-src 'self'` holds with no nonce and
no `'unsafe-inline'`. `style-src` keeps `'unsafe-inline'` for the style _attributes_ Vite and
Tailwind can still emit; `motion` writes through `element.style`, which CSP does not govern at
all.

_Not_ Ingress basic auth: no logout, no expiry, a poor mobile prompt, and — decisive — it cannot
gate only part of the app. Keep
`whitelist-source-range` as an additional layer. If the cluster already runs oauth2-proxy or
authentik, take that instead — the change is deleting `auth/` and trusting `X-Forwarded-Email`.

### OneDrive, and why it is not here

**Dropped on 2026-09-09, after M4, by the user's decision: "I don't see value for now."** The
design that was here — device authorization grant via `@azure/msal-node`, an encrypted MSAL token
cache, folder polling, `(source_ref, etag)` dedupe — is in git history if it is ever wanted back.

What dropping it buys, beyond not building it:

- **No third-party credential at rest.** `TOKEN_ENCRYPTION_KEY` and the AES-256-GCM token cache
  disappear, and with them the risk a PVC snapshot or stale backup hands someone a live,
  until-revoked bearer token for a personal OneDrive.
- **No third-party egress**, which turns the default-deny NetworkPolicy from a nuisance into two
  lines.
- **No Azure app registration** to create, consent to, or keep alive — and no 90-day refresh
  inactivity clock quietly expiring while nobody uploads a statement.
- **No poller, no background job queue, no `needs_consent` state** in the UI or the schema.

What it costs: statements arrive only by dropping them on the page. That is the flow the whole
app was already built and tested around, so nothing needs to change to remove this — which is
itself the argument that upload was always the real path and OneDrive was convenience.

**The database keeps its remote-source columns.** `source_files.source` still permits
`'onedrive'`, and the `(source, source_ref, source_etag)` unique index still exists, because
migration `001` is applied, checksummed and forward-only — editing it is refused at boot by
design. They are inert, they cost nothing, and they are exactly what a future remote source would
need.

### Running locally

A gitignored `.env` loaded by the same `config.ts` — same loader, same validation, same code
paths. `kubectl port-forward svc/actual 5006:5006` and
`ACTUAL_SERVER_URL=http://127.0.0.1:5006`.

> **Warning:** the first local run against the _production_ sync id downloads a full copy of the
> real budget into `.data/actual`. Do the first Actual milestone against a throwaway budget, and
> log which sync id is loaded at startup.

---

## Milestones

Each ends green on `fmt` → `lint` → `check` → `build`, and each is independently demoable.

| #         | Phase                                                                                                                                                                                                                                                                                                                                 | Credentials |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| **M0**    | **Guard the data, then scaffold.** Move `input/` out of the repo; tracked `.gitignore`/`.gitattributes`; `check:no-pii`. Then `base link --lang node`, the workspace, tsconfigs, eslint/prettier, the five root scripts, `/healthz`, a React shell with Tailwind and one animated element, the Vite proxy, the prod static-serve path | none        |
| **M1**    | **Thin vertical slice.** Drop a `.xls` → multipart POST → parse **one** layout (`Unknown-2.xls`) → rows in a table. No DB, no Actual, no auth. This kills the riskiest unknown on day one: that BIFF8 parsing of _these_ files works, phantom rows and `D:H` merges included                                                          | none        |
| **M2**    | **Persistence + all three layouts.** Kysely + migrations + the `/data` layout; the profile registry with all three detectors, the generic fallback, `layout_overrides`, and the raw-grid viewer; the balance-chain validator; fingerprinting with the occurrence index; Inbox and History on real data; job queue + SSE               | none        |
| **M3**    | **Matching + account detection against `FakeActual`.** The matcher, the four-tier detector, `needs_account` and its evidence panel, manual override, learned identities and hints, per-row check marks, File detail, the dry-run preview UI. **The last credential-free phase, and it holds most of the product value**               | none        |
| **M4**    | ✅ **Real Actual.** `actual/gateway.ts` with the serializing mutex, `sync()` discipline, the account mirror including `getNote`, real push with batching and the `push_runs`/`push_batches` ledger, `reconcilePushRun`, and a contract test asserting the fake and the real API agree. Throwaway budget first                         | **Actual**  |
| **M5**    | ✅ **App auth.** Login, signed cookie, scrypt, rate limit, helmet/CSP, the `/api` guard. Must land before M7 exposes anything                                                                                                                                                                                                         | none        |
| ~~M6~~    | ~~**OneDrive.**~~ **Dropped** — see "OneDrive, and why it is not here". The milestone numbers below are left as they are, because they are labels used elsewhere in this document, not an ordering                                                                                                                                    | —           |
| **M7**    | ✅ **Container + deploy contract.** Dockerfile, `pnpm deploy` prune, GH Actions → GHCR, `docs/deploy.md`, `deploy/`, then hand the image tag to your GitOps repo                                                                                                                                                                      | registry    |
| ✅ **M8** | **Polish + operability.** Reduced-motion pass, mobile sheets, skeletons, error toasts, a backup job (`VACUUM INTO` + tar of the Actual cache), blob retention, correlation-id logging, distroless image — and, falling out of retention, the layout escape hatch that closes open question 12                                         | none        |

| **M9** | **Monthly review.** A read-only report over the Actual budget for a money check-in between two people every ten days (three per budget month): headline, budget vs actual, spending pace, 12-month trends, merchants and subscriptions, rule-based insights, net worth, and stored review notes. See "Monthly review (M9)" | none |

**M8's operability half landed first**, because none of it needs a UI review round-trip.

_Correlation ids._ Fastify's own request id, relabelled `correlationId`, taken from an inbound
`X-Request-Id` when that header is a short opaque token and generated otherwise — an
attacker-controlled string heading into a log stream is dropped, not trimmed, because a mangled id
correlates to nothing anyway. It is echoed back on the response, so a screenshot of a failed upload
locates the request. An `AsyncLocalStorage` carries it below the HTTP layer, which is what lets the
pipeline and the push service log plainly and still come out traceable.

The first cut used `enterWith` in the `onRequest` hook and the test suite caught it immediately: the
id escaped the request and stamped everything the surrounding context did next. The hook is now the
callback form, calling `done()` inside `storage.run`, which is the only shape that scopes the whole
request lifecycle without leaking past it.

_The backup job._ `VACUUM INTO` for `app.db` and a gzipped tar of the Actual cache, into
`/data/backups`, keeping two of each and pruning only once both copies land. The point is not
redundancy with volsync — these files sit on the very volume they would protect. The point is that a
volume snapshot catches `app.db` live, as three files mid-WAL, which can restore torn; `VACUUM INTO`
gives volsync one consistent file to capture instead.

Two, and an uncompressed tar, both come from reading what volsync actually does rather than guessing:
it snapshots this volume hourly into a kopia repository on the NAS, retaining 24 hourly and 7 daily.
History lives there, so keeping a week locally pays for the same data twice — and kopia chunks by
content and compresses with zstd, which a gzip stream defeats entirely. The first cut got both of
these wrong.

The archive goes through the gateway's existing serializing queue, via a `withQuiescedCache` that
deliberately does not connect — quiescing a gateway nobody has used must not trigger a full budget
download. It is honestly best-effort: it holds off _our_ calls, not loot-core's own timers. That is
acceptable precisely because the authoritative copy of the budget is the Actual server, which is
also why a failed archive is a warning and never costs us the database copy.

_Restore, which the backup job implied and did not have._ A backup nobody has restored is not a
backup, and the distroless image made the manual route worse: no shell and no `tar` binary means
`kubectl cp` cannot work either. So the Backups screen downloads, uploads and restores.

The design constraint is that a running process holds `app.db` open, and swapping a file underneath
it is exactly the kind of operation this app exists not to do. So a restore is staged, not applied:
the candidate is validated — `PRAGMA integrity_check`, the tables we require, and
`assertMigrationsCompatible`, which is the boot rule extracted so a candidate can be held to it
_before_ it becomes the database — then written beside the live one. Confirming rewrites the marker
to `confirmed` and ends the process. `applyPendingRestore` runs at the top of boot, before
`openDatabase`, and only then does anything move.

Three details carry the safety. Only `confirmed` is acted on, so a node reboot or an OOM kill leaves
a staged restore exactly where it was rather than treating it as an instruction. The outgoing
database is renamed to `replaced-<stamp>.db` rather than deleted, so the destructive operation is
itself undoable. And `app.db-wal` is removed, because a write-ahead log belonging to the database
just moved aside would be replayed into its replacement — corruption, not recovery.

That a restored ledger cannot hurt Actual is inherited from M4 rather than added here: `imported_id`
is content-derived, so re-pushing a row Actual already holds is merged, and `reconcileFile` rebuilds
our state from Actual's. An older database costs a redundant push and nothing else.

Two bugs the UI found that the schedule alone never would have. The stamp is per-second, and "back
up now" twice in one second silently renamed the second over the first — a backup disappearing as
you take it. And once the collision suffix existed, `-` sorting before `.` made the newer of two
same-second files look older by name, so retention deleted the wrong one; both listing and pruning
now go by modification time, because age is a property of the file rather than of its name.

_Distroless._ `gcr.io/distroless/nodejs22-debian12:nonroot`: same debian12/glibc and node 22 as the
build stage, which is what lets the `better-sqlite3` binary compiled there load unchanged. Nothing
in the final image can create a directory, so `/data` is prepared in the build stage and copied in
with `--chown=2000:2000`. Verified by actually running it — read-only root filesystem, uid 2000,
`/readyz` green through the migrations, and the first backup landing on the volume. The cost is that
`kubectl exec -- sh` is gone; `/nodejs/bin/node -e` replaces it.

_The UI polish._ Motion already honoured `prefers-reduced-motion` through `MotionConfig
reducedMotion="user"`, so the pass was mostly about the half CSS owns and React cannot see: the two
Tailwind animation utilities. Skeletons stop breathing; the spinner keeps spinning, deliberately,
because it is 14px, it does not travel, and it is the only signal that a push is still running —
the preference asks for less gratuitous movement, not less feedback.

Toasts took a position rather than replacing every inline message. An error that explains why the
thing in front of you looks the way it does — a push refusal, a blocked file — belongs beside that
thing and stays there. A toast is for an outcome whose subject is not on screen: an upload that
failed before the file existed, a backup that was written. Errors are sticky and `role="alert"`;
successes auto-dismiss and are `role="status"`.

The sheet is the `Explain` popover, which was the one component that genuinely broke on a phone: it
opens on hover, which touch does not have, and it is a 288px panel looking for somewhere to sit
beside a tap target on a 390px screen. On small viewports the same content arrives from the bottom
edge over a backdrop instead. The desktop measuring and anchoring work is skipped entirely there
rather than computed and ignored.

_Retention, and the escape hatch it unlocks._ Originals are kept content-addressed under their
sha256, which makes `put` idempotent for free. `BLOB_RETENTION_DAYS` bounds that, and orphan
collection runs regardless of it — an orphan is bytes no row refers to, which is always safe to
drop. The purge runs after the backup rather than on its own timer, and in that order on purpose:
the backup that just ran is the last chance to have captured an original about to be deleted.

**This closes open question 12.** The generic parser quarantines its own output with
`GENERIC_PROFILE_USED` until the column map is confirmed, and the profile already dropped that
diagnostic when an override was supplied — the mechanism was there. What was missing was the bytes:
confirming the columns could only affect the _next_ upload of the layout, never the file the user
was actually looking at. `POST /api/files/:id/layout` writes the override and re-reads the stored
original, and because the override is keyed by layout signature, answering once fixes that bank
everywhere. `saveParseResult` already refused to re-parse over pushed rows; that refusal is now
also asked in advance, so it can carry a count instead of surfacing as an exception.

The test for this initially proved nothing — it asserted the row count, which the generic profile
had already produced before the override existed. What it asserts now is that the blocking
diagnostic is present before and absent after, which is the only thing that actually changed.

**M4 landed without credentials being available**, and that is worth recording as a property of
the design rather than luck. The gateway is a pure adapter typechecked against the real `@types`;
everything with behaviour in it — the lease, batching, the ledger, `reconcilePushRun`, the boot
repair — lives in `services/push.ts` above the port and is tested against `FakeActual`.

**The contract test has since been run against the real server and passes**, against a copy of the
production budget with 69 transactions in the window. So `FakeActual` is now a verified claim about
upstream rather than an assertion: on an unseen row, an exact same-day amount, ±5 days, ±20 days,
a one-cent difference and the two-rows-one-match case, the fake and `@actual-app/api` 26.9.0 agree
row for row.

Two things that first run taught, both now fixed in the test. It picked the _first_ open account,
which happened to be the one empty account of seven, so every fuzzy scenario silently returned and
the suite went green having proved nothing — it now picks the account with the most usable anchors
and calls `ctx.skip()` rather than returning quietly. And a "usable anchor" has to be a row with no
`imported_id`: once a row carries one, `strictIdChecking` makes fuzzy matching impossible, so an
account fed by another importer cannot anchor these scenarios at all.

The shape worth noticing: **M0–M3 and M5 need no credentials.** Roughly 70% of the work — every
parser, the whole matching engine, the entire UI — is buildable and fully testable before you
produce a single secret, and the credential-dependent phases are thin adapters behind interfaces
whose behaviour is already pinned by tests. With M6 dropped, **Actual is the only third party this
app talks to at all**, and `ACTUAL_PASSWORD` the only third-party credential it holds.

---

## Monthly review (M9)

**Status: M9a–M9d landed.** Check-ins live in `app.db` (migration 005). Starting one
records what the report shows that day: the Actual transaction ids, each insight as a
16-hex token (an insight key can name a payee, so it is hashed) and each category's
status. A report is then marked against the latest check-in of the month held _before_
its day, so a check-in in progress compares with the one before it, not with itself. A
category is "new" when its status moved into one that asks for attention, or a worse one.
Starting a check-in carries the unfinished decisions of the previous one, in any month,
with `carriedFrom` naming where each was first agreed. One check-in per month and day.

The screen follows the shared design of devbase (Ink & Signal: `design/tokens.json`, listed
in `.base-design`). A running month reads as a check-in: a budget status card with the spend
against the plan by today, what is left per day and where the month is heading. A month that
has ended reads as its close. `#/report/YYYY-MM` opens a month directly, and **Print** gives
it as an A4 record through the browser's own print, always in the light colours. The charts
are static SVG with a fixed viewBox, so they print exactly as they show; the category group
palette and the donut were dropped for single-ink bars, because the design keeps colour for
status.

### Why it belongs in this app

Every ten days the user and their wife sit down to go through the household money: where it
went, how it compares with the budget and with previous months, what changed, and what they
agree to do next.

**The cadence is a check-in roughly every ten days, and each one covers the month from the
1st.** These are the user's answers (2026-10-01):

- **The data is brought up to date before each check-in.** Statements are dropped and pushed,
  and categories are fixed in Actual. So the report is computed on demand from Actual as it
  stands, never from a snapshot. It also shows **how fresh each account's data is**, because
  one account left behind would quietly understate the month.
- **A check-in shows everything from the beginning of the month**, not only the days since the
  last one. Actual budgets by calendar month, so the month stays the unit and a check-in is the
  month to date as of the day it is held. Check-ins are not tied to fixed dates.

A check-in therefore shows:

- the month to date, against a budget **prorated** to that day (by day count, with known fixed
  bills on their actual dates; see Pace)
- where the month is heading
- a **"new" badge** on whatever appeared since the previous check-in that month: transactions,
  insights and categories that changed status. It is a marker inside the month-to-date view,
  not a separate period.

A check-in held after the month has ended, or on its last days, is the month's close and adds
the full comparison against previous months. Every transaction already ends up in Actual, either pushed by this app or
entered by hand (open question 4), so Actual is the ledger and **the report reads Actual and
never writes to it**. Categorising stays in Actual, where it already happens. The only new
state this app keeps is the couple's own notes and decisions for each month.

The report ships with this app and needs no new deployment: the same image, the same CI → GHCR
→ home-ops bump, the same password and session, no new environment variables and no new secret.
The single migration it adds runs forward-only at boot, like every other migration.

### Server

**Extend `ActualPort` with read-only calls**. The port only ever needed accounts, payees and
per-account transactions; a report needs categories and budget amounts too:

- `getBudgetMonth(month)` → a normalized `{ month, income, budgeted, spent, toBudget, groups[] }`,
  where each group carries `{ id, name, isIncome, hidden, categories[] }` and each category
  carries `{ id, name, budgeted, spent, balance, carryover }`. Wraps `api.getBudgetMonth`.
- `getBudgetTransactions(start, end)` → transactions across **all** accounts, with `category`,
  `payee.name`, the account's `offbudget` flag and `transferId`. Unlike the matcher, this
  **includes split children and excludes split parents**, because a split is where category
  totals live. One AQL query, not one call per account.

> **Verify before coding** (to add to Verified facts): `getBudgetMonth`'s exact return shape in
> `@actual-app/api` 26.9.0, and that AQL accepts `category`, `payee.name` and `account.offbudget`
> joins on `transactions`. This plan writes them from memory of upstream, which is exactly what
> this document refuses to rely on for the reconcile path. `node_modules` was not installed when
> this was written, so nothing has been checked yet.

`FakeActual` implements both calls, and `demo-seed.ts` grows category groups, monthly budget
amounts and about 14 months of **generated** transactions: a seeded PRNG over a fixed merchant
list with recurring bills, a salary and a few spikes. That keeps the property that every phase
is buildable and testable with no credentials, and it gives the screen something realistic to
draw in `run`. All generated names stay generic, so the PII gate never sees anything real.

**`domain/report.ts` is pure**, like `domain/matcher.ts`:
`buildMonthlyReport(month, budget, transactions, history) → MonthlyReport`. It works in integer
cents throughout (`shared/money.ts`) and computes:

| Block          | What it holds                                                                                                                                                                                                                                                        |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Headline       | income, spending, net saved and savings rate, each with a delta against last month and against the trailing 6-month average                                                                                                                                          |
| Categories     | per category and group: budgeted, spent, remaining, % used, a status (`under` / `near` ≥ 90% / `over`), its 6-month average, and a 12-month series for a sparkline                                                                                                   |
| Pace           | cumulative spending by day for this month against the average month's curve, which carries recurring bills on the days they usually land, so paying rent on the 1st does not read as overspending on the 1st; a projected month-end while the month is still running |
| New since last | the ids of transactions and insights that were not present at the previous check-in this month, which the UI marks "new". Insights are compared by `kind` and `ref`                                                                                                  |
| Freshness      | per on-budget account, the date of its latest transaction and of the last statement pushed into it (`source_files` already records the statement period); `stale` when that is more than 3 days before the check-in date                                             |
| Trend          | 12 months of income, spending and net saved                                                                                                                                                                                                                          |
| Merchants      | the top payees by total, with count and delta against last month                                                                                                                                                                                                     |
| Recurring      | payees seen at a similar amount (±10%) in at least 3 of the last 4 months, flagged `new`, `price_changed` or `missing` this month. This is what catches subscriptions                                                                                                |
| Largest        | the 10 largest single outflows                                                                                                                                                                                                                                       |
| Net worth      | every account's balance at the start and end of the month, plus a 12-month total, off-budget accounts included                                                                                                                                                       |
| Insights       | a ranked list of `{ kind, severity, params, ref }`, described below                                                                                                                                                                                                  |

Accounting rules, stated up front because each one changes the totals: **transfers between own
accounts are neither income nor spending**. **Off-budget accounts count only toward net worth.**
**Uncategorised spending is its own visible bucket**, with a count, rather than being dropped.
Refunds net against their category. Months are calendar months, matching Actual's budget
months.

**Insights are rules, not a language model.** Each rule is a small pure function, tested on its
own, and it emits a translation key with parameters, so the sentence comes out in English,
Spanish or Portuguese. The first set:

- a category went over its budget, or reached 90% of it with days still left
- a category is more than 30% above its own 6-month average
- spending is on pace to finish above the average month
- a new recurring charge appeared, or an existing one changed price
- a merchant seen for the first time took more than a set amount
- a single transaction is more than 3× its category's median
- income is down against the average
- there are N uncategorised transactions worth X, to sort out in Actual first
- positive ones too: the savings rate is the best in 12 months, a category is under budget for
  the third month running

Keeping a model out of this is deliberate. Actual is the only third party this app talks to
(see "OneDrive, and why it is not here"), and sending a household's full spending to an LLM API
would undo that for the sake of phrasing that templates already do well.

**Endpoints**, with zod DTOs in `shared/dto.ts`:

- `GET /api/report/months` lists the months that have data.
- `GET /api/report/:month?asOf=YYYY-MM-DD` (`YYYY-MM`) returns the month from the 1st to `asOf`.
  `asOf` defaults to today for the current month and to the last day for a past month. It is
  computed on demand, because the data has just been refreshed. `?refresh=1` runs `sync()`
  first, and the screen calls it on open.
- `GET /api/report/:month/checkins` lists that month's check-ins.
- `POST /api/report/:month/checkins` starts one. It records the date, and the transaction and
  insight ids it saw, which is what the next check-in's "new" badges are compared against.
- `PUT /api/checkins/:id` saves its notes and decisions and marks it reviewed.

**One migration**: `checkins(id INTEGER PRIMARY KEY, month TEXT NOT NULL, held_on TEXT NOT NULL,
notes TEXT NOT NULL, decisions TEXT NOT NULL /* JSON [{id,text,done}] */,
seen TEXT NOT NULL /* JSON {transactions:[...], insights:[...]} */, reviewed_at TEXT) STRICT`.
The `seen` lists are ids and insight keys only, never amounts or payees: the figures always come
from Actual. It lives in
`app.db`, so the existing backup and restore cover it with no extra work.

### Front end

A new `View` variant, `{ name: 'report'; month: string }`, is reached from a header entry next
to Backups. It opens on the current month as of today. Prev/next and the arrow keys switch
month, and a strip under the title shows that month's check-ins as dots on a 1–31 timeline,
each marked reviewed or not. The screen runs top to bottom **in the order the conversation
goes**:

0. **Is the data ready?** A slim strip lists each account and how far its data goes
   (`Checking · up to 9 Oct ✓`, `Card · up to 2 Oct ⚠`), plus the count of uncategorised
   transactions. Stale entries link to the inbox. The strip stays visible but collapses to one
   line when everything is current.
1. **Hero.** "October, day 11 of 31"; net saved so far as the large figure with a count-up on
   load; spending against the prorated budget as a progress bar with a day marker; and delta
   chips against the same day last month and against the average. Then _Start check-in_ or
   "Reviewed together on 11 Oct".
2. **Insights.** Four to six cards ranked by severity, each with an icon and a label (status is
   never shown by colour alone). Tapping one scrolls to the chart it refers to and highlights it.
3. **Budget vs actual.** Horizontal bars per category, grouped as in Actual, with a tick for the
   budget and the overspend drawn past it in the status colour. Expanding a row shows its
   12-month sparkline and its transactions for the month.
4. **Where it went.** A donut by group that drills into categories, with the total in the centre.
5. **Spending pace.** A cumulative area for this month against a dashed average-month line,
   with a crosshair tooltip and a dashed projection while the month is still running.
6. **12-month trend.** Income and spending as paired bars, and net saved as a separate small
   chart rather than a second axis.
7. **Merchants and subscriptions.** The top-payee list with deltas, and the recurring list with
   `new` / `price changed` / `missing` badges.
8. **Accounts and net worth.** A 12-month area plus each account's change over the month.
9. **Our notes.** The previous check-in's decisions, shown first with done toggles so they get
   checked off; this check-in's notes and new decisions; and _Mark as reviewed_. Unfinished
   decisions carry over to the next check-in, across month boundaries too.

Items marked "new" since the previous check-in carry a small badge in every block, and a
"Show only new" toggle filters to them. Blocks 6–8 (the 12-month views) start collapsed until
the last week of the month, when the check-in is effectively the month's close. A ten-day
check-in should take minutes, not an evening.

**Charts are hand-rolled SVG** in `web/src/components/report/charts.tsx` (`PaceChart`,
`TrendChart`, `SavedBars`, `Donut`, `NetWorthChart`, `Sparkline`, `Ring`, `BudgetTrack`), with the
scales and path builders in `web/src/lib/chart.ts`. That is a screenful of arithmetic, so no new
dependency and no charting framework fighting the theme or the animations. The series colours are
an `@theme static` block, because Tailwind drops theme values that no class uses, and these are only
reached through `var()` in inline styles. Every chart gets:

- `motion` enter animations: bars grow from the baseline, lines draw in, numbers count up, and
  the row stagger stays capped as in the front-end section. The existing
  `MotionConfig reducedMotion="user"` turns them off for anyone who has asked for that.
- a hover or tap tooltip
- a "Show as table" toggle, so no figure exists only as a shape

**Colour.** The app's neutral palette stays as it is, and the charts bring the colour.
Category groups use a validated 8-slot categorical palette, assigned by group id in a fixed
order so a group keeps its colour from month to month; groups past the seventh fold into
"Other". Status colours appear only for near or over budget, always with an icon. Both themes
are tuned separately: the dark steps are chosen for the dark surface, not inverted.

**Mobile.** On a phone the screen is one column, and every chart is full width with its labels
moved below it rather than squeezed in. The month switcher is sticky with
`env(safe-area-inset-top)`.

**i18n.** All strings go into `en`, `es` and `pt`. Month names and currency go through `Intl`
and `shared/money.ts`.

**Print.** A print stylesheet turns the report into a clean A4 record of the month. It uses the
browser's own print, not a PDF library.

### Envelopes (2026-10-24)

**The user's budget is an envelope budget, and the report reads it as one.** The first version
compared each category's spending with what was budgeted this month, which is not how the
budget works: a category's envelope is what it **carried in** from last month plus what was
**assigned** this month, and what is left is Actual's own **balance**. A category saving for a
yearly bill read as over budget, and one overspent last month read as fine.

- Each category carries `carriedIn`, `assigned`, `available` and `moved`. Its reference and
  status are judged against the envelope (`carriedIn + assigned`). "Left" is that envelope less
  what was spent by the check-in day, so it is the balance on Actual's Budget page once nothing
  is booked after the check-in, and a category is over only when it is negative. The carry is
  `balance − budgeted − spent` over Actual's whole-month figures, right whatever the day.
- **The month's plan, used by the hero and the pace line, is what was assigned this month**, not
  the envelopes: money saved up over months is not this month's allowance.
- An envelope summary (To budget, carried in, assigned, left, and how many envelopes are
  overspent) heads the budget card.
- **Moves between envelopes** are read from the month's budget note (`domain/budget-moves.ts`)
  and listed in their own card, with the net per category; each category row shows its net move.
  The user moves money with the Transfer and Cover menus (answered 2026-10-24), which is what
  writes those lines. Names are matched to today's categories; a renamed or deleted one keeps its
  name, and the card says where the list comes from and what it cannot see.
- With no budget amounts (`budgetSource: 'average'`) there are no envelopes, and all of this is
  absent.

**Next: assignment snapshots at each check-in.** Changes that leave no line in the note (an
amount typed in, an assignment from To Budget) can only be seen by comparing. The user chose
(2026-10-24) to store each category's assigned amount with every check-in, so the report can
show what changed since the last one that the note does not explain. That **relaxes the rule
above that `seen` holds no amounts**: assigned amounts, keyed by category id, are budget figures
rather than transactions or payees. Check-ins are stored now (`005_checkins`), so this is one
more migration that adds the snapshot to them.

### Delivery, in slices that each end green

| Slice   | Lands                                                                                                                    |
| ------- | ------------------------------------------------------------------------------------------------------------------------ |
| **M9a** | Verify the Actual API shape; extend the port, the fake and the seed; `domain/report.ts` with tests; the endpoints; no UI |
| **M9b** | The screen: hero, budget vs actual, where it went, pace, trend, plus the chart kit with its animations and table views   |
| **M9c** | Insights, merchants and subscriptions, net worth                                                                         |
| **M9d** | Check-in notes and decision carry-over (the migration), print stylesheet, mobile pass                                    |

Testing follows the rest of this document. `domain/report.ts` and each insight rule fall under
the existing 90% gate on `domain/`, against hand-built fixtures and fixed dates, never `now()`.
One `app.inject()` test drives the endpoint over the demo budget. The `ACTUAL_E2E` contract test
gains a **read-only** check that `getBudgetMonth` and the category join still have the shape the
fake assumes.

### Open questions for M9

14. **Is Actual's budget filled in every month**, or are categories used without budget amounts?
    If amounts are missing, budget vs actual falls back to each category's 6-month average as the
    reference line, and the screen says so.
15. **Are any accounts personal rather than joint?** If they are, mapping each account to a
    person would add "who paid what" and a settle-up line. The recommendation is to leave this out
    of v1 unless there are separate accounts.
16. **One login or two?** The app has a single password today, and both people would share it.
    The recommendation is to keep it that way, since the review is done together.
17. ~~**Fixed periods, or since the last check-in?**~~ **Answered (2026-10-01): everything from
    the beginning of the month**, as of the day of the check-in, and the data is refreshed right
    before each one. Check-ins are not tied to fixed dates.
18. **A reminder?** A calendar event every ten days, linking to the report, would keep the habit
    going. It lives outside the app, so it is optional.
19. **Thresholds.** Are the defaults above (90% near budget, 30% above average, 3× median)
    right, or should they be tunable in Settings like the matcher's?

---

## Testing

**Fixtures in two layers, neither containing personal data.**

1. **`*.grid.json`** — the raw `unknown[][]` grid plus OLE props, extracted once and hand-redacted.
   This covers everything above `XLSX.read`: detection, header scraping, sanitizing,
   fingerprinting — most of the parsing logic — with zero binary, reviewable in a diff, and cheap
   to add when a fourth bank appears.
2. **Byte-preserving redacted `.xls`** — `tools/redact-fixture.ts` rewrites values **in place**,
   keeping every byte offset identical, so the fixture preserves the quirks that will actually
   break the parser: the 1 976 phantom `MULBLANK` rows, the 40 per-row merges, the missing
   `SummaryInformation` stream, the `#,##0.00;\-#,##0.00` format string, the CP-1252-compressed
   SST, the 32-char padding, the `B5 → D5` label offset. A regenerated file has none of those and
   therefore cannot catch the bugs they cause. Feasible because both mutable value types are
   fixed-width: SST strings are rewritten preserving `cch` and the high-byte flag (a deterministic
   per-character substitution keeps length, case pattern and punctuation), and `NUMBER` records
   are an 8-byte double overwrite.

   Redaction rules that must hold or the fixtures silently disable the tests they exist for:
   **recompute a valid IBAN mod-97 check digit** (the parser validates it); **recompute valid Luhn
   check digits** and use the _same_ substituted PAN in both Canal Financiero fixtures so the
   cross-file transfer-pair test still works; **recompute the whole balance column** from a new
   opening balance so the chain invariant still closes; apply the _same_ transform to equal values
   so the two identical `−150.00` rows stay identical, because the dedup test depends on it;
   **preserve the prefix verbs verbatim** (`COMPRA EN`, `RECIBO`, `CARD-`, `TRF.EX-`, `TARJ.CRDTO`,
   `OP.NET`, `PAGO RECIBO`, `ABONO EN TARJETA DE CREDITO`, `NOMINA`) since the profiles, the
   payee-strip table and the PAN-role heuristic key on them and they are bank vocabulary, not PII;
   **keep the mangled `MINA P BLICA D AI`** so the Levenshtein leg stays exercised; keep
   `Author: Canal Financiero` and `Company: IENet` (the detector depends on them) while zeroing
   timestamps and wiping `WRITEACCESS`. Seed the substitution from a constant so output is
   byte-identical across runs and diffs mean something.

3. **SheetJS-generated synthetics** for the cases the real files cannot cover: `date1904 = true`;
   dates as serials with a date number format; **serial 60**, the phantom 1900-02-29; separate
   `Debe`/`Haber` columns; Spanish-format amount _strings_ (`1.234,56`, `(1.234,56)`, `1.234,56-`,
   non-breaking-space thousands); the `1.234` vs `1,234` ambiguity; a `Total` footer; a repeated
   mid-table header; `mm/dd/yyyy` with no disambiguating value; and a mixed-currency card
   statement with a second `importe de la operación en …` column, which the leftover SST strings
   prove is a real variant of this template.

**Goldens.** `<name>.expected.json` holds the full serialized `ParsedStatement` — anchor, column
map, header, every row, diagnostics — so a parser change is a reviewable diff rather than a red
assertion. `pnpm fixtures:bless` regenerates.

**Property tests worth having**: every fixture with a balance column closes the chain in integer
cents; `fingerprint_core` is invariant under re-parse and under reordering within a
`dup_group_key`; parsing twice yields identical fingerprints; a superset fixture's fingerprints
are a superset; `parseToCents` never returns a non-integer; and **no parsed field is ever a
`Date`**.

**Integration tests** boot the real Fastify app through `buildApp(deps)` and drive it with
`app.inject()` against `:memory:` SQLite — no port, no network, milliseconds per test. They cover
upload → parse → detect → ambiguous → override → dry-run → push, re-upload as a no-op, and a
mid-batch push failure followed by `reconcilePushRun` and a retry that adds nothing.

**A contract test**, skipped unless `ACTUAL_E2E=1`, runs the same scenario table through both
`FakeActual` and the real gateway against a **throwaway** budget and asserts the dry-run outcomes
agree — guarded by a hard assertion that the sync id is not the production one. A test that writes
to the real budget is unacceptable.

**Web tests** stay thin: jsdom for the account-override flow and status derivation,
`@vitest/browser` for the drop zone specifically since jsdom cannot express `DataTransfer`.
**Never snapshot animated markup.** One Playwright smoke test at M7 against the built artifact.

Coverage thresholds are scoped **only** to `parse/` and `domain/` at 90%. A global gate on a
codebase full of route wiring and React components produces tests written to satisfy a number; a
high gate on the two directories where a bug means wrong money is a gate worth having.

Optionally keep one **age-encrypted archive** of the real files outside the repo with a
`test:real` script that runs the same golden suite when the key is present — local regression
confidence against reality, zero repository exposure.

---

## Verification

```bash
cd /Users/jaime/baseProject && ./bin/base link bank-repost --lang node
cd repos/bank-repost && direnv reload && pnpm install
fmt && lint && check && build      # the five verbs, in order
run                                 # API :3000, Vite :5173
```

End to end, once M4 lands:

1. Drop `Unknown-2.xls` → the card parses, shows **32 rows** (not 40), and resolves via IBAN if
   that IBAN is in the Actual account's note; the balance chain reports verified.
2. Drop `movimientos-3.xls` → **20 rows** (not 1 997), and the four `OP.NET −150,00` rows appear
   as **four distinct rows**, not two. Confirm it lands in `needs_account` with the evidence panel
   populated, then assign the account.
3. Drop `movimientos-4.xls` → assign the credit-card account; confirm the warning fires if you
   instead pick the account that already holds the `TARJ.CRDTO 4111111111111111 −420,75` rows.
4. Push, then **push the same file again** → `added: 0`, no new rows in Actual.
5. Delete a pushed transaction inside Actual and push again → it must **stay deleted**
   (`reimportDeleted: false`).
6. Kill the process mid-push, restart → the lease expires, `reconcilePushRun` reconciles from
   Actual, and the retry adds nothing that already landed.
7. Change a resolved account after a push → the app offers to delete the transactions from the old
   account rather than orphaning them.
8. Load the app on a phone and repeat step 1 to check the mobile layout and the file-picker
   fallback.
9. `devenv test` for the CI-equivalent run.

---

## Open questions

None of these block starting; each is needed by the milestone shown.

1. ~~**Is the OneDrive account personal (MSA) or work/school?**~~ **Moot:** OneDrive is dropped.
2. ~~**Is the Actual budget end-to-end encrypted?**~~ (M4) **Answered: no.** So there is no third
   secret: `downloadBudget(syncId)` is called without the file-password option, and
   `ACTUAL_BUDGET_ENCRYPTION_PASSWORD` drops out of the Secret entirely. The only Actual
   credentials are `ACTUAL_SERVER_URL`, `ACTUAL_PASSWORD` and `ACTUAL_SYNC_ID`.
3. ~~**Does actual-server use OIDC login rather than a password?**~~ (M4) **Answered: password,
   not OIDC.** So `init({ serverURL, password })` is the right call.

   The HTTPS-terminating reverse proxy in front of actual-server is the _external_ path, for
   browsers. This app runs in the same cluster and reaches actual-server directly over cluster DNS,
   so `ACTUAL_SERVER_URL` stays plain http as originally planned and the proxy is not in that path
   at all — no proxy buffering, timeout or extra-auth concerns apply to the API client.

   **The service is `actual` in namespace `selfhosted`, not `actual`**, so the in-cluster URL is
   `http://actual.selfhosted.svc.cluster.local:5006`. Externally it is routed by a Gateway API
   `HTTPRoute` (not an Ingress) to `https://actual.jaimenet.com`, which is what a developer machine
   outside the cluster uses — `/account/needs-bootstrap` there confirms
   `loginMethod: password`, `bootstrapped: true`, sync-server 26.2.0.

4. ~~**Is any target account also fed by GoCardless/SimpleFIN?**~~ (M4) **Answered: no.** Every
   transaction is entered by hand or by this app, so no other importer writes an `imported_id`.
   The `strictIdChecking` hazard therefore cannot fire in practice: no existing row will carry a
   competing `imported_id` that blocks our fuzzy match. Our matcher is still the gate by design,
   but Actual's dedup remains a working backstop rather than a disabled one.
5. **Is there a separate Actual credit-card account for PAN `…1111`?** (M3) The two Canal
   Financiero files are the two sides of the same €2 800 and €420,75 transfers, so pushing the card
   statement into the checking account double-counts them. If no such account exists, should the
   app create it?
6. ~~**Should transfer pairs become a single Actual transfer?**~~ (M3) **Answered: yes, as a
   post-pass.** The badge shipped first, as recommended, and then turned out to be the wrong place
   to stop: a rule the user has to write by hand is the app telling someone else to do its job.

   The post-pass is two `updateTransaction` calls per pair. `importTransactions` really has no
   `runTransfers` option, but it does not need one — linking happens _after_ the rows are in
   Actual, on two transactions that already exist. The mechanism matters: setting a payee that
   names an account makes loot-core's `transfer.onUpdate` run `addTransfer`, which **invents a
   second transaction**. Passing `transfer_id` in the same call takes the `updateTransfer` branch
   instead, which links rather than creates. Both legs are updated, the second one last, because
   `updateTransfer` copies the edited leg's notes onto its counterpart — so the last call decides
   the one note the pair carries, and it is the statement the user is acting on.

   Consequences, all of them Actual's own semantics for a transfer: the pair shares one note, and
   the category is cleared on both legs when the two accounts are both on- or both off-budget. The
   UI says so before asking. A pair is only ever linked when **both** legs are in Actual, which is
   what keeps the app's "never invents a transaction" property intact; a leg whose counterpart
   statement was never uploaded still gets the payee rule, because there the rule is the only
   thing that can work. `transfer_links` records each link, so it is stated rather than guessed,
   and a re-push links nothing twice.

7. **Which SheetJS distribution channel?** (M1) There is no library question here — SheetJS
   (`xlsx`) is the only serious Node reader for legacy BIFF8, and I surveyed the field to be sure:

   | Package            | Weekly downloads | Reads legacy `.xls`?          | Verdict                                                                                       |
   | ------------------ | ---------------- | ----------------------------- | --------------------------------------------------------------------------------------------- |
   | `xlsx` (SheetJS)   | **8.8M**         | yes, BIFF2–8                  | the only real option                                                                          |
   | `exceljs` 4.4.0    | ~1.5M            | **no** — "xlsx and csv" only  | ruled out                                                                                     |
   | `node-xlrd`        | 2.1k             | yes (a port of Python `xlrd`) | unmaintained since 2022; useful only as an independent cross-check when blessing fixtures     |
   | `xls-reader` 0.7.0 | 1.3k             | claims BIFF8                  | **first published 2026-07-06**, one unknown maintainer — too new to trust with financial data |
   | `xls-codec` 4.11.1 | 1.6k             | claims BIFF8 per [MS-XLS]     | **first published 2026-09-03, six days ago**, 36 versions in that time — no                   |

   `xlsx-populate` and `read-excel-file` are `.xlsx`-only. So the only open decision is the
   channel: npm's `latest` is pinned at **0.18.5** (four years stale, known ReDoS advisories),
   while current CE **0.20.3** ships only from `cdn.sheetjs.com`. I lean toward **vendoring
   `vendor/xlsx-0.20.3.tgz`** and depending on `file:./vendor/...`, so image builds are
   reproducible and offline, at the cost of a ~1 MB binary in git and manual upgrade tracking. The
   alternative makes every Docker build depend on that CDN staying up. The ReDoS exposure in
   0.18.5 is low here — inputs are your own bank exports, not internet-supplied. With OneDrive
   dropped, every file is one a logged-in user chose and uploaded, so the exposure is lower still,
   though a malformed export could still come from the bank.

8. ~~**`devenv.nix` is untracked**~~ — **Resolved:** the project was re-linked with
   `base link bank-report --lang node --vendor`, which copies the shared modules into `devenv/`
   and lets the repo commit them. `devenv.nix` now imports `./devenv/lang/node.nix` directly and
   `devenv.local.nix` was removed, since it pointed at the workspace copy and would have imported
   the same module twice. Refresh the vendored copy by re-running that command; never hand-edit
   `devenv/`.

   This immediately earned its keep: with the pin committed and the shell actually entered,
   `better-sqlite3` turned out to have been built against Node 24's ABI
   (`NODE_MODULE_VERSION 137`) while the pin provides Node 22 (`127`), because every earlier test
   run had used the system Node outside the shell. Reinstalling inside the shell fixed it. Run the
   verbs through `devenv shell` — that is the ABI the `node:22` runtime image will have.

9. **Deletion propagation** (M8): when a row vanishes from a re-export, warn only (my
   recommendation — auto-delete is how import tools destroy budgets), or offer a bulk delete?
10. **Retention** (M8): keep every raw `.xls` forever (recommended, content-addressed, with a
    `purge` command) or delete after consolidation?
11. ~~**Cluster specifics**~~ (M7) **Answered by reading home-ops.** Four amd64 Talos nodes, so the
    image is `linux/amd64` only. Rook-Ceph provides the RWO volume, claimed through the shared
    `volsync` component exactly as `actual` does. Routing is Gateway API via `envoy-internal`, not
    an ingress controller. **GHCR needs a decision**: the repository is private, so the package
    publishes private, and home-ops has no `imagePullSecrets` anywhere — every
    other image it runs is public. Either make the package public (visibility is
    independent of the repository's) or introduce a pull secret. See
    `docs/deploy.md`.
12. **A generic-layout file can never be pushed, and there is no way out of that yet** (M2 gap
    found during M4). `GENERIC_PROFILE_USED` sets `blocksPush`, and the escape hatch is meant to be
    "confirm the columns once". But `layout_overrides` has no write endpoint, and the raw bytes are
    not stored — `source_files` keeps `content_hash` and `byte_size`, not the file — so even once
    an override exists it can only affect the _next_ upload of that layout, never the file in
    front of the user. Closing this needs a blob store (M8's retention work, pulled forward) plus
    `POST /api/files/:id/layout` re-parsing from the stored bytes. Until then the third bank's
    files park in the inbox.
13. **Three samples is a thin basis for a parser.** Expect file #4 to break something — which is
    why the generic fallback, `layout_overrides` and the raw-grid viewer are in M2 rather than M8.
    The failure mode should be "here is the grid, tell me the columns", not a wrong import.
