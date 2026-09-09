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

- The push path is real: preview → confirm → send, batched, with a
  `push_runs`/`push_batches` audit ledger holding the exact payload of every
  batch, a lease so two requests cannot push one file at once, and a boot repair
  that reconciles a file left mid-push by a killed process.
- `actual/gateway.ts` implements the same port against `@actual-app/api` behind
  a serializing mutex, because that API is a process-global singleton built for
  one-shot scripts.

**Not done:** M8 polish.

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

### Next: M8

Polish and operability — reduced-motion pass, mobile sheets, skeletons, error
toasts, a backup job, blob retention, correlation-id logging, and a smaller
runtime image.
