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

Milestones **M0–M3 are done**: the entire credential-free part of the app.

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

**Not done:** M4 real Actual gateway, M5 app auth, M6 OneDrive, M7 container and
deploy, M8 polish. The "send to Actual" button is deliberately inert — there is
no push path yet, and a button that looks like it works but does not would be
worse than one that is visibly disabled.

### Next: M4

Every blocker is answered (see open questions 2–4): plain http over cluster DNS,
password login rather than OIDC, no competing importer, and the budget is not
end-to-end encrypted. So the only Actual credentials are `ACTUAL_SERVER_URL`,
`ACTUAL_PASSWORD` and `ACTUAL_SYNC_ID`.

M4 is a thin adapter, because `actual/port.ts` is already the only interface the
rest of the server knows: implement it for real behind a serializing mutex, add
the push ledger and `reconcilePushRun`, and assert with a contract test that the
fake and the real API agree.

> **Do the first run against a throwaway budget.** `downloadBudget` pulls a full
> local copy of whatever sync id you give it, and a test that writes to the real
> budget is not acceptable.

M5 needs no credentials at all, so it is the alternative if credentials are
inconvenient.
