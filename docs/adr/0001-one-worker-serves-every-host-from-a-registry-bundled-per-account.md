# One worker serves every host from a registry bundled per account

The author's Go libraries keep all Go code under `source/<name>/` and are imported as
`<host>/<name>`. Go 1.25 and later read a four-field `go-import` tag whose fourth field is the
module's directory in the repository:

```html
<meta name="go-import" content="go.vipengele.org/cli/core git https://github.com/vipengele/go source/cli/core">
```

So a host only has to answer `?go-get=1` with that line. Tags stay `<directory>/vX.Y.Z`, because
the go command derives a module's tag prefix from its directory and from nothing else.

One Cloudflare worker answers for every host. What it serves is `configuration/registry.yaml`: hosts
grouped under the Cloudflare account that holds their zone, each host with its module entries
(module path key, repository, optional directory). A JSON Schema, `configuration/registry.schema.json`,
defines the file.

## The registry is compiled into the worker, per account

Each account gets its own deployment of the same worker, named `go-vanity`. The build for account
`<account>` validates the whole registry, keeps only that account's hosts, and bundles them as JSON
together with a wrangler configuration whose custom-domain routes are those hosts. A deployment
therefore never holds another account's hosts, and a route can never disagree with the registry,
because the routes are derived from it.

Nothing is read at request time, so no request can find the registry unavailable. A registry that
fails validation fails the build; the deployment already serving stays in place. The worker answers
`200` with the `go-import` page, `404` for a path that is no module entry of a host it serves, and
`302` to pkg.go.dev for a request without `go-get=1`.

## Changes deploy on merge

A push to `main` that changes the registry, the worker or the deploy workflow deploys every account
that the registry names, one job per account in the GitHub Environment `cloudflare-<account>`. That
environment holds the account's scoped API token and ID and allows deployments from `main` only. No
version tags are made: nobody consumes the worker by version, and adding a library should be one
merged pull request. A revert pull request is the rollback.

## Every entry is checked against its `go.mod`

Every pull request and every deploy validates the registry against the schema. A pull request also
reads `<dir>/go.mod` on the default branch of every entry it adds or changes, and fails when its
`module` line is neither `<host>/<key>` nor `<host>/<key>/vN`. A repository is a public
`https://github.com/<owner>/<repo>`. Entries the pull request leaves alone are read too, but a
mismatch there is only a warning: a wrong entry breaks only its own module, so it must not block
changes to the others, and no scheduled re-check runs.

## The deploy owns exactly the hosts the registry gives it

In a non-interactive deploy, wrangler re-points any custom domain or DNS record it is given. So
before a deployment deploys, it refuses a registry host that is attached to another worker or that
already has a DNS record it did not create. After deploying, it detaches every custom domain of
`go-vanity` in its account that the registry no longer names. A host is moved or removed by editing
the registry. An account that loses its last host is no longer deployed and is retired by hand.

## Considered options

- **A mirror repository per library**, holding the module at its root. Needs no subdirectory field,
  but every library needs an extra repository and a release step that copies code into it.
- **The `mod` protocol: the host as a module proxy.** Would make tag names irrelevant, but needs a
  server that builds and serves module zips, not one static line per path.
- **A module list published to R2 from the repository that holds the code**, as vipengele/go's
  worker did. Ties the worker to one repository and needs a storage bucket, a publish workflow and a
  credential per repository; a list read at request time can also be unavailable.
- **One worker per repository or per host.** Repeats the same code and pipeline everywhere a
  library lives.
- **A single deployment holding every host and filtering by account at request time.** Works while
  there is one account, but the registry would ship to accounts that do not serve it, and a misrouted
  host would be answered by a deployment the registry says does not own it.
- **Hand-written routes checked against the registry.** The check catches a drift that generated
  routes cannot have, and adding a host would mean editing two files.
- **Release tags through toleo.** Adds a release pull request between a registry merge and the
  moment the module resolves.

## Consequences

- **A host's zone must be in its account.** Cloudflare attaches a custom domain only to a worker in
  the account holding the zone.
- **A new account is a registry value plus a GitHub Environment.** Moving a host between accounts is
  a change of its `account` field, after the target environment exists.
- **A host must be free.** A custom domain attaches to one worker, so a host served by any other
  worker, or holding any DNS record, must be cleared by hand before the registry names it.
- **Consumers need Go 1.25 or later** for an entry with a directory. Older releases accept only a
  three-field `go-import` tag, discard the four-field one and find no repository for the path.
