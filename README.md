# bank-report

Ingests `.xls` transaction exports from Spanish banks into
[Actual Budget](https://actualbudget.org), working out which account each file
belongs to and pushing only the transactions that are not already there.

`docs/implementation-plan.md` is the source of truth for the design, the
milestones and the open questions. Read it before changing behaviour — it
records _why_ several non-obvious decisions were made.

## Picking the work back up

```bash
cd ~/DevProjects/repos/bank-report   # direnv builds the shell on first cd
pnpm install                         # only after a fresh clone
run                                  # API on :3000, web on :5173
```

**Run the verbs inside the devenv shell.** `direnv` does this automatically when
you `cd` in; if a command is "not found", run `direnv allow` or `devenv shell`.
This matters more than it looks: the shell pins Node 22 to match the `node:22`
runtime image, and `better-sqlite3` is a native module. Building it under a
different Node major produces a `NODE_MODULE_VERSION` mismatch that fails every
database test. If that happens, reinstall from inside the shell.

| Verb    | Does                                         |
| ------- | -------------------------------------------- |
| `fmt`   | format                                       |
| `lint`  | prettier + eslint + typecheck + the PII gate |
| `check` | the test suite                               |
| `build` | build all packages                           |
| `run`   | API and web dev servers together             |

**On a fresh clone, run `build` first.** `packages/shared` is consumed through
its built `dist`, so `lint`, `check` and `run` all fail with "Cannot find module
'@bank-report/shared'" until it exists. An established working tree has that
output lying around, which hides the requirement until CI meets it.

### The sample data is deliberately not in this repo

The three real bank exports live in `~/bank-report-samples/`, outside the
working tree, so no `git add -A` can ever stage them. `tools/check-no-pii.ts`
runs as part of `lint` and fails the build if a tracked file ever contains a
valid IBAN, a Luhn-valid card number or a denylisted name.

To exercise the app, drop those files onto the page, or:

```bash
for f in ~/bank-report-samples/*.xls; do
  curl -s -X POST localhost:3000/api/files -F "file=@$f"; echo
done
```

Local state lives in `.data/` (gitignored). Delete it to start clean.

## Where the work stands

Milestones **M0–M4 are done**.

- Three bank-specific parsers plus a generic header scanner, so a new bank
  usually needs no code — the user confirms its columns once and the mapping is
  remembered by layout signature.
- SQLite with `STRICT` tables, checksummed forward-only migrations, and a
  partial unique index that makes double-sending a transaction impossible at the
  database level.
- Fingerprints with an occurrence index, so genuinely identical rows stay
  distinct rather than collapsing and silently losing transactions.
- A four-pass matcher and a four-tier account detector, both running against
  `FakeActual`, an in-memory port that reimplements Actual's real reconcile
  semantics — so all of this is testable before any credential exists.
- UI in English, Spanish and Portuguese, with per-row explanations of every
  match decision.

- Transfers between two of your own accounts become **one real Actual transfer**
  rather than a note telling you to write a payee rule. A send links every pair
  whose two legs are both in Actual by then, and the file view has a button for
  the pair whose other statement only arrived later. Nothing is created or
  deleted to do it: the two transactions that already exist take each other as
  payee and are cross-linked, which is exactly what a transfer is in Actual.
  Every upload also answers for itself now — including "this is the same file you
  already imported, nothing changed".

- The push path is real: preview → confirm → send, batched, with a
  `push_runs`/`push_batches` audit ledger holding the exact payload of every
  batch, a lease so two requests cannot push one file at once, and a boot repair
  that reconciles a file left mid-push by a killed process.
- `actual/gateway.ts` implements the same port against `@actual-app/api` behind
  a serializing mutex, because that API is a process-global singleton built for
  one-shot scripts.
- Keep `@actual-app/api` at the version of the Actual server in home-ops. A
  newer server migrates the budget, and an older client then fails with
  `out-of-sync-migrations` and "No budget file is open" (2026-11-29: server
  26.11.0, client 26.9.0). Raise the client when Renovate raises the server.
- A file that stops after the parse, for example because Actual is not
  reachable, stays in `parsed`. Upload the same file again to run the ingest
  again. A file in any other status is a duplicate and does not change.

**M8 is half done.** The operability half has landed — see below. What is left
is the UI polish (reduced-motion pass, mobile sheets, error toasts) and blob
retention, which is also what unblocks a generic-layout file ever being pushed.

**M6 (OneDrive) was dropped** on 2026-09-09 — statements arrive by dropping them
on the page, which is the flow everything was already built around. That leaves
Actual as the only third party the app talks to, and `ACTUAL_PASSWORD` as the
only third-party credential it holds. The plan records what that buys.

### Setting a password

The app runs **open** when no password is configured — which is what makes local
development and the test suite work with no setup. It **refuses to start in
production** without one, because an app that is exposed but not protected cannot
degrade into a safe state, only a wide-open one.

```bash
pnpm hash-password        # prompts without echoing, prints both values
```

Put `APP_PASSWORD_HASH` and `SESSION_SECRET` in the environment (the Secret, in
k8s — never the ConfigMap, never git). Set `COOKIE_SECURE=true` behind TLS; over
plain http a secure cookie is never sent back and login appears to succeed and
then fail. Rotating `SESSION_SECRET` logs everyone out, which is how you revoke a
session.

The password is verified with `node:crypto` scrypt at N=2¹⁶ — about 100ms and
64MB per attempt — and login is rate limited to 5 attempts per 5 minutes per IP.

### Running against the real budget

With no Actual credentials the app runs on the in-memory port and its demo
budget — the whole product works except the send itself. Set all three of these
to switch to the real thing:

```bash
ACTUAL_SERVER_URL=http://actual.actual.svc.cluster.local:5006
ACTUAL_PASSWORD=…
ACTUAL_SYNC_ID=…
ACTUAL_DATA_DIR=./.data/actual   # a full local copy of the budget lives here
```

Two out of three is refused at boot as a typo rather than a configuration.

> **Point it at a throwaway budget first.** `downloadBudget` pulls a full local
> copy of whatever sync id you give it.

### The contract test — run it after touching the matcher or the fake

`FakeActual` reimplements Actual's reconcile algorithm from upstream source, and
every other test trusts that reimplementation. This is the test that checks it is
still true. **It has been run against the real server and passes** — all four
scenarios, against an account with 69 transactions. It stays skipped by default
because it needs credentials and a network:

```bash
ACTUAL_E2E=1 ACTUAL_SERVER_URL=… ACTUAL_PASSWORD=… ACTUAL_E2E_SYNC_ID=<throwaway> \
  pnpm vitest run packages/server/test/actual-contract.test.ts
```

It runs the same scenarios through the fake and the real API and asserts they
predict the same outcome per row: an unseen row is added; the same day and exact
amount merges; five days out still merges (inside Actual's ±7, outside our ±3);
twenty days out is added; one cent off is added; and two identical rows cannot
both claim one existing transaction. It finishes by asserting the budget holds
the same transaction ids it started with.

Every call is `dryRun: true`, and it refuses to start if `ACTUAL_E2E_SYNC_ID`
equals `ACTUAL_SYNC_ID`. It picks the account with the most usable anchors rather
than the first one, and **skips loudly** if it finds none — a contract test that
passes vacuously is worse than no contract test.

### Deploying

`docs/deploy.md` is the contract. In short: GitHub Actions runs the verbs and
publishes to GHCR only if they pass, and `deploy/` holds the manifests to copy
into the home-ops GitOps repository — Flux, the bjw-s `app-template` chart, an
`ExternalSecret` from 1Password, and a Gateway API route rather than an Ingress.

### M8, so far

**Correlation ids.** Every request gets one, on every log line it produces and
back to the client as `x-request-id`. An inbound header is adopted when it is a
short opaque token and replaced otherwise, so it cannot forge log lines.
Background work carries its own — `boot_…`, `backup_…` — rather than none.

**A backup job, with restore.** Every 24 hours, `VACUUM INTO` for `app.db` and a
tar of the Actual cache taken with this app's own Actual calls quiesced, into
`/data/backups`, keeping two of each. Not a replacement for the cluster's volume
backup: it is what gives that backup something consistent to capture, rather
than a live WAL.

The Backups screen lists them, takes one on demand, and downloads one — which is
the only easy way to get a file off that volume, because the distroless image
has no `tar` and so `kubectl cp` cannot work. It also restores, from a listed
backup or from a database you upload.

**Restoring never swaps a file under the running process.** A candidate is
validated — integrity check, expected tables, the same forward-only migration
rule boot enforces — and _staged_; confirming marks it and stops the process;
the swap happens on the next boot before SQLite is opened. An unrelated restart
never applies a staged restore, and the database being replaced is kept as
`replaced-<stamp>.db`, so a restore can itself be undone. `docs/deploy.md` has
the by-hand procedure for when the app will not start.

**A distroless runtime image.** `gcr.io/distroless/nodejs22-debian12:nonroot` —
no shell, no package manager. Verified to boot read-only as uid 2000 with
`better-sqlite3` loading and the first backup landing.

**UI polish.** A reduced-motion pass — Motion is configured to honour the
preference and the two Tailwind animation utilities follow, while colour
transitions and the spinner stay, because a hover that changes colour is not
motion and a frozen spinner reads as a hang. Error toasts, for outcomes whose
subject is not on screen; a push refusal still lives beside the button it
explains. And the `Explain` popover becomes a bottom sheet on a phone, where
there is no hover and no room to float a panel beside its trigger.

**The originals are kept**, content-addressed under their sha256, with
`BLOB_RETENTION_DAYS` to bound that and orphan collection that runs regardless.

**A generic-layout file can now be pushed.** That was open question 12: the
generic parser quarantines its own output until someone confirms the column map,
but the confirmation could only ever affect the _next_ upload, because the bytes
were gone. With the original retained, confirming the columns re-reads the file
in front of you — and because the override is keyed by layout signature,
answering once fixes every file from that bank, past and future.
