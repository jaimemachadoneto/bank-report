# Deploying bank-report

The image is built by GitHub Actions and pushed to GHCR. The cluster manifests
live in the `home-ops` GitOps repository and follow the same shape as every
other app there: a Flux `Kustomization`, the bjw-s `app-template` chart from an
`OCIRepository`, an `ExternalSecret` backed by 1Password, and a Gateway API
route — **not** an Ingress.

`deploy/` in this repository holds a copy of those manifests, ready to be
dropped into home-ops. It is not applied from here; it exists so the app and its
deployment contract stay in one place and can be reviewed together.

## The image

`.github/workflows/ci.yaml` runs `lint`, `test` and `build` on every push and
pull request, and publishes the image only when they pass. A pull request never
publishes at all.

Tags produced on a push to `main`:

| Tag                            | Use                                          |
| ------------------------------ | -------------------------------------------- |
| `main`                         | convenience only. **It moves.**              |
| `sha-<full commit>`            | immutable, and what a one-off deploy can pin |
| `<version>`, `<major>.<minor>` | a release, and what the cluster should pin   |

`linux/amd64` only, because the cluster is four amd64 Talos nodes. A second
architecture would double every build for nothing.

### Releasing

The version in `package.json` is the source of truth, and a release is nothing
more than that version reaching `main`. The `release` job in `ci.yaml` looks for
the matching `v<version>` tag, and when it does not exist:

1. adds `<version>` and `<major>.<minor>` to the image **already in the
   registry**, by digest, and
2. creates the `v<version>` tag and a GitHub release with generated notes.

So releasing is a pull request that bumps the four `package.json` files and
nothing else to remember. Nothing is rebuilt: the release tags name the same
digest as the `sha-<commit>` the tests ran against, which a second build of the
same source would not be.

The job looks for the tag rather than diffing `package.json` against the
previous commit, because the diff is wrong in three ordinary cases — a squash
merge, a re-run, and a revert that restores an already-released version — and
the tag is right in all of them. A push to `main` that does not change the
version finds its tag and does nothing.

Pushing a `v*` tag by hand still builds and publishes that version, which is the
way to release a commit that is not the current tip of `main`. It rebuilds
rather than promotes, so prefer the bump.

Versions are not inferred from commit subjects. This repository does not write
conventional commits, so release-please and semantic-release would both need
every commit message to change shape before they could tell a feature from a
fix — and they would still be guessing at something a person already knows when
they open the pull request.

### The package is private, and the cluster has no way to pull it yet

This repository is private, so GHCR publishes a **private** package. Every other
image in home-ops comes from a public registry — there is no `imagePullSecrets`
anywhere in that repository — so this is the first image the cluster cannot pull
by default. Pick one before the first deploy, or the pod sits in
`ImagePullBackOff`:

**Either make the package public.** Package visibility is set separately from
repository visibility, so the code stays private while the image is pullable:
GitHub → Packages → `bank-report` → Package settings → Change visibility. The
image holds compiled application code and no data or secrets — `check-no-pii`
gates every tracked file that goes into it — but it is still your code, so this
is a decision rather than a default.

**Or add a pull secret**, which introduces a pattern home-ops does not have yet.
A GitHub PAT with `read:packages`, stored in 1Password and rendered as a
`dockerconfigjson`:

```yaml
# deploy/app/externalsecret.yaml, as a second ExternalSecret
apiVersion: external-secrets.io/v1
kind: ExternalSecret
metadata:
  name: bank-report-ghcr
spec:
  refreshInterval: 12h
  secretStoreRef:
    kind: ClusterSecretStore
    name: onepassword
  target:
    name: bank-report-ghcr
    template:
      type: kubernetes.io/dockerconfigjson
      data:
        .dockerconfigjson: |
          {"auths":{"ghcr.io":{"auth":"{{ printf "%s:%s" .username .token | b64enc }}"}}}
  dataFrom:
    - extract:
        key: bank-report-ghcr
```

then reference it in the HelmRelease:

```yaml
defaultPodOptions:
  imagePullSecrets:
    - name: bank-report-ghcr
```

Making the package public is the smaller change and keeps this app looking like
every other one in the cluster. A pull secret is the right answer if the code
should stay unpullable.

> **Pin a released version in the HelmRelease.** `deploy/app/helmrelease.yaml`
> pins `tag: 0.2.0`. Do not put `main` back: a cluster tracking a moving tag
> silently picks up whatever landed last, at whatever moment a pod happens to
> restart, and because the tag string itself never changes there is no diff for
> Flux to reconcile — the deploy only moves by accident. A version tag is also
> the only form Renovate can raise a pull request for; `sha-<commit>` is
> immutable but nothing can bump it for you.

## Installing it

1. **Create the 1Password item.** One item named `bank-report`, in the vault the
   `onepassword` `ClusterSecretStore` reads, with four fields:

   | Field               | Where it comes from                             |
   | ------------------- | ----------------------------------------------- |
   | `app password hash` | `pnpm hash-password` — prints this and the next |
   | `session secret`    | the same command                                |
   | `actual password`   | the Actual server login                         |
   | `actual sync id`    | Actual → Settings → Advanced → Sync ID          |

   The field names are lowercased and non-alphanumerics become `_`, which is
   what the `rewrite` rules in the `ExternalSecret` do, so
   `app password hash` arrives as `bank_report_app_password_hash`.

   `pnpm hash-password` reads the password without echoing it and prints only
   the scrypt hash, so the plaintext never reaches a manifest, a shell history
   or git.

2. **Copy the manifests** into home-ops:

   ```
   kubernetes/apps/selfhosted/bank-report/
   ├── ks.yaml
   └── app/
       ├── externalsecret.yaml
       ├── helmrelease.yaml
       ├── kustomization.yaml
       └── ocirepository.yaml
   ```

3. **Add it to the namespace kustomization** at
   `kubernetes/apps/selfhosted/kustomization.yaml`.

4. Commit. Flux does the rest.

## What it needs from the cluster

- **A ReadWriteOnce volume**, claimed as `bank-report-data` and mounted at
  `/data`. `ks.yaml` pulls in the `volsync` component exactly like `actual`
  does, so the claim is created and backed up on the same schedule as
  everything else.
- **Network access to actual-server** at
  `http://actual.selfhosted.svc.cluster.local:5006`. Plain http on purpose: the
  gateway terminates TLS for browsers, and this path never leaves the cluster.
- Nothing else. With OneDrive dropped, Actual is the only third party this app
  talks to, which makes a default-deny egress policy trivial to write.

## Things that will bite

**One replica, `Recreate`, and no autoscaling.** Two independent reasons, either
of which alone would be sufficient: the data volume is ReadWriteOnce, and
`@actual-app/api` is a process-global singleton built for one-shot scripts whose
local budget cache concurrent writers would corrupt.

**`COOKIE_SECURE=true` requires TLS.** Over plain http the browser never sends
the session cookie back, so login appears to succeed and then immediately fails.
It is correct in the cluster and wrong on a laptop.

**The app refuses to start in production without `APP_PASSWORD_HASH` and
`SESSION_SECRET`.** That is deliberate: everything else degrades into a visible
"unconfigured" state, but an app that is exposed and unauthenticated cannot
degrade safely. If the pod is in `CrashLoopBackOff` immediately after a fresh
install, read the logs — it will say exactly which one is missing.

**Missing Actual credentials do _not_ stop the pod.** It boots, serves the UI,
and runs against the in-memory port. Parsing, matching and account detection all
work; only the push does not. That is a supported mode, not a broken one.

**The first run downloads the whole budget** into `/data/actual`. Give the
volume room for it, and point a first deploy at a throwaway budget rather than
the real one.

**`/data` is the only writable path.** The root filesystem is read-only and the
container runs as uid 2000, matching the `fsGroup`, so the volume needs no chown
init container. `/tmp` is an `emptyDir` because node and better-sqlite3 both
expect one.

## Backups

The `volsync` component handles `/data`, which holds the SQLite database and the
local Actual budget cache. Both are reconstructible — the database from the
original statements, the cache from the Actual server — but the learned
identities and the push ledger are not, and losing the ledger means the app no
longer knows what it already sent.

**The app also backs itself up inside that volume**, and the two are not
redundant. A volume snapshot catches `app.db` live: three files mid-WAL, which
can restore torn. So every `BACKUP_INTERVAL_HOURS` (default 24) the app writes
into `/data/backups`:

| Artefact                | How                                       |
| ----------------------- | ----------------------------------------- |
| `app-<stamp>.db`        | `VACUUM INTO` — one consistent file       |
| `actual-<stamp>.tar.gz` | the budget cache, with our calls quiesced |

`BACKUP_KEEP` (default 7) of each is kept, oldest deleted first, and only after
both copies land — a run that fails halfway never deletes the last good backup.
`BACKUP_INTERVAL_HOURS=0` turns it off. The first run is a minute after boot
rather than a full interval later, so a deploy that broke the backup path says
so immediately.

These files sit on the volume they protect, so they are not a backup against
losing the volume. That is volsync's job. What they do is give volsync something
consistent to capture.

The archive is best-effort in a way the database copy is not: it holds off this
app's own Actual calls, not loot-core's internal timers. The authoritative copy
of the budget is the Actual server.

## Restoring

**A backup you have never restored is not a backup yet.** Rehearse this on a
throwaway instance before you need it.

### From the UI, which is the normal way

Backups → pick one → **Restore**. That validates the candidate and _stages_ it;
nothing has changed yet. The panel then shows what you have beside what you
would get, and **Restore and restart** commits.

Committing does not swap anything either. It marks the staged candidate and
stops the process; the swap happens on the **next boot**, before SQLite is
opened, which is what keeps the destructive step away from a process holding the
file. Kubernetes restarts the pod, so this is seconds. Outside a supervisor —
`pnpm dev`, a bare `docker run` — the process simply stops and you start it
again yourself.

Two properties worth knowing, because they are what make this safe to click:

- **A staged restore is never applied by an unrelated restart.** A node reboot
  or an OOM kill leaves it staged. Only `confirmed` is acted on.
- **The database you replace is kept**, as `replaced-<stamp>.db` in
  `/data/backups`. A restore can be undone by restoring that.

**Restore from a file** takes a database you downloaded earlier — from this same
panel, or from a copy you keep elsewhere. It is held to the same checks:
`PRAGMA integrity_check`, the tables this app expects, and the same
forward-only migration rule boot enforces. A database from a _newer_ build is
refused rather than half-migrated.

### By hand, when the app will not start

The runtime image is distroless: no shell, and no `tar` binary, so `kubectl cp`
does not work either. Use a temporary pod. The volume is ReadWriteOnce, so the
app has to let go of it first:

```sh
flux -n selfhosted suspend hr bank-report
kubectl -n selfhosted scale deploy/bank-report --replicas=0

kubectl -n selfhosted run restore --rm -it --image=alpine --restart=Never \
  --overrides='{"spec":{"containers":[{"name":"restore","image":"alpine","stdin":true,"tty":true,
    "volumeMounts":[{"name":"data","mountPath":"/data"}]}],
    "volumes":[{"name":"data","persistentVolumeClaim":{"claimName":"bank-report-data"}}]}}'

# inside the pod:
cd /data
cp app.db app.db.before-restore
cp backups/app-<stamp>.db app.db
rm -f app.db-wal app.db-shm     # a stale WAL would be replayed into the file you just put there
exit

kubectl -n selfhosted scale deploy/bank-report --replicas=1
flux -n selfhosted resume hr bank-report
```

`rm -f app.db-wal app.db-shm` is not optional. A write-ahead log belonging to the
database you just moved aside gets replayed into the one you put in its place,
and that is corruption rather than recovery.

### From the cluster's own backup

If the volume itself is gone, the copies inside it are gone with it. volsync is
what covers that: restore the PVC from the kopia repository through the shared
component's `ReplicationDestination`, exactly as for any other app in home-ops,
and the `/data/backups` directory comes back with it.

### You do not restore the Actual cache

`actual-<stamp>.tar` is a second copy of the budget for the case where the
_Actual server_ lost data — not part of a normal restore. To fix a damaged local
cache, delete `/data/actual` and restart: the budget downloads again from Actual,
which is the authoritative copy.

### What a restored ledger does to Actual

Restoring an older database means the push ledger has forgotten sends that really
happened. This is safe, and by design rather than by luck: `imported_id` is
derived from row content, so re-pushing a row Actual already holds is _merged_ by
its reconcile pass instead of duplicated. **Check against Actual** on a file
reads Actual by `imported_id` and rewrites our state from what Actual actually
holds, which repairs the ledger without sending anything.

## The originals

Every uploaded statement is kept under its sha256 in `/data/blobs`, sharded two
characters deep. Content addressing makes storing them idempotent: identical
bytes are the same path, so a re-upload writes nothing.

Two things need this. A file whose columns were guessed is refused a push until
someone confirms them, and confirming is useless unless _that_ file can then be
read again — `source_files` keeps a hash and a size, not the bytes. And when a
fourth bank breaks the parser, the file that broke it is the only useful bug
report.

**This is the most sensitive thing the app stores** — a bank statement in full,
rather than the fields parsed out of it. `BLOB_RETENTION_DAYS` exists for that
reason: `0` (the default) keeps originals indefinitely, and any positive value
deletes an original that many days after its file was uploaded. Orphans — bytes
on disk that no `source_files` row refers to — are always collected regardless.

The purge runs immediately after each backup rather than on its own timer, and
deliberately in that order: the backup that just ran is the last chance to have
captured an original the purge is about to delete.

## Reading the logs

Every request gets a correlation id, logged as `correlationId` on every line it
produces and returned to the client as the `x-request-id` response header. An
inbound `X-Request-Id` is adopted when it is a short opaque token
(`[A-Za-z0-9_.:-]{1,64}`) and otherwise replaced, so a header cannot forge log
lines.

Background work carries one too — `boot_…` for the interrupted-push recovery on
startup, `backup_…` for a backup run — so those lines group instead of arriving
unattributed.

```
kubectl -n selfhosted logs deploy/bank-report | grep '"correlationId":"req_3cd1'
```

## The image is distroless

The runtime stage is `gcr.io/distroless/nodejs22-debian12:nonroot`: node and its
libraries, and no shell, package manager or busybox. Same debian12/glibc and
node 22 as the build stage, which is what lets the `better-sqlite3` binary
compiled there load here unchanged.

The practical cost is that `kubectl exec … -- sh` does not work. Use
`kubectl debug` with an ephemeral container, or `/nodejs/bin/node -e '…'`, which
is present:

```
kubectl -n selfhosted exec deploy/bank-report -- \
  /nodejs/bin/node -e "console.log(require('node:fs').readdirSync('/data/backups'))"
```
