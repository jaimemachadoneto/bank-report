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

| Tag                            | Use                                        |
| ------------------------------ | ------------------------------------------ |
| `main`                         | convenience only. **It moves.**            |
| `sha-<full commit>`            | immutable, and what the cluster should pin |
| `<version>`, `<major>.<minor>` | from a `v*` git tag                        |

`linux/amd64` only, because the cluster is four amd64 Talos nodes. A second
architecture would double every build for nothing.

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

> **Pin an immutable tag in the HelmRelease.** `deploy/app/helmrelease.yaml`
> ships with `tag: main` so a first deploy works out of the box, but a cluster
> tracking a moving tag will silently pick up whatever landed last, at whatever
> moment a pod happens to restart. Change it to `sha-…` and let Renovate move
> it deliberately.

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
