# go-vanity

go-vanity answers `go get` for vanity module paths, so a Go library can keep its code under
`source/<name>/` in its repository and still be imported by a short path on a host its author owns:

```
go get go.vipengele.org/cli/core@latest
go get go.pedromvgomes.dev/agentic-driver@latest
```

One Cloudflare Worker serves every host. What it serves is
[`configuration/registry.yaml`](configuration/registry.yaml), a hand-edited list of hosts and their
modules. **Adding a library is one pull request to that file.**

| Host | Account | Modules |
|------|---------|---------|
| `go.vipengele.org` | `personal` | the projects of [vipengele/go](https://github.com/vipengele/go) |
| `go.pedromvgomes.dev` | `personal` | [agentic-driver](https://github.com/pedromvgomes/agentic-driver), [agentic-toolkit](https://github.com/pedromvgomes/agentic-toolkit) |

## How a path resolves

For `https://<host>/<path>?go-get=1`, the Worker takes the module entry of `<host>` whose key is the
longest `/`-separated prefix of `<path>`, and answers with its `go-import` tag:

```html
<meta name="go-import" content="go.vipengele.org/cli/core git https://github.com/vipengele/go source/cli/core">
```

The fourth field is the module's directory in the repository; it is left out for a module at the
repository root. The go command (1.25 or later for the four-field form) clones the repository,
finds the module in that directory, and reads its versions from tags named after the directory:
`source/cli/core/v1.2.3`. The module proxy and checksum database do the same on a consumer's behalf.

- `go.vipengele.org/cli/core/internal/x` resolves to `cli/core`; `go.vipengele.org/cli` (a grouping
  directory) and any unregistered path answer `404 Not Found`.
- A module may live in a subdirectory of another: with `daemon` and `daemon/telemetry` both registered,
  `go.vipengele.org/daemon/telemetry/x` resolves to `daemon/telemetry`, and every other path under
  `go.vipengele.org/daemon` to `daemon`.
- A request without `?go-get=1` is a person following an import path, and is redirected to
  `https://pkg.go.dev/<host>/<path>`.
- `go.vipengele.org/cli/core/v2` resolves to the `cli/core` entry, so a module's `/v2` and later
  live in the same entry.

## Adding a library

1. Make sure the library is ready:
   - its repository is a **public** GitHub repository;
   - the `go.mod` in its directory declares `module <host>/<key>`, or `<host>/<key>/vN` for a major
     version from 2 up, and that `go.mod` is on the repository's default branch;
   - its tags are `<dir>/vX.Y.Z` (for example `source/agentic-driver/v0.11.0`).
2. Add an entry under its host in `configuration/registry.yaml`:

   ```yaml
   hosts:
     go.pedromvgomes.dev:
       account: personal
       modules:
         my-library:
           repo: https://github.com/pedromvgomes/my-library
           dir: source/my-library    # omit when go.mod is at the repository root
   ```

   A key is the module path relative to the host and may contain `/`. A key may not sit inside
   another key of the same host (`cli` and `cli/core` cannot both be entries).
3. Open a pull request. CI validates the file against
   [`registry.schema.json`](configuration/registry.schema.json) and reads the entry's `go.mod` to
   check its `module` line. An entry the pull request does not touch is only warned about, so one
   library renamed upstream never blocks another's change.
4. Merging deploys. Once `https://<host>/<key>?go-get=1` answers (the deploy job checks it), the
   library can be released and fetched.

Your editor validates the file as you type when it understands the
`# yaml-language-server: $schema=` line at the top (the VS Code YAML extension does).

## Removing a library or a host

Delete the entry, or the whole host, and merge. The deploy stops serving it and detaches a removed
host's custom domain from the Worker. Versions already fetched stay in the module proxy and
consumers' caches.

## Adding a host

1. The host's zone must be in the Cloudflare account the host names: a custom domain can only be
   attached to a Worker in the account that holds its zone.
2. The host must be **free**: not a custom domain of another Worker and with no DNS record. The
   deploy checks this and refuses to take a host over; clear it by hand first.
3. Make sure the account's API token covers the zone (see [Setup](#setup)).
4. Add the host with its `account` and at least one module, and open a pull request.

## Accounts

Each Cloudflare account is deployed separately, by a job in the GitHub Environment
`cloudflare-<account>`, with only the hosts that name it. The Worker is called `go-vanity` in every
account.

- **Adding an account**: create its API token and the `cloudflare-<account>` Environment
  ([Setup](#setup)) **before** the pull request that first names the account merges. GitHub would
  otherwise create an unprotected Environment on first use, and the deploy fails without credentials.
- **Moving a host to another account**: move its zone first, then change the host's `account`. The
  old account's deploy detaches it; the new account's deploy attaches it.
- **Retiring an account**: once no host names it, nothing deploys to it any more. Delete the
  `go-vanity` Worker in that account and the `cloudflare-<account>` Environment by hand.

## Deploys

A push to `main` that changes `configuration/`, `source/vanity-worker/` or the deploy workflow runs
[`deploy`](.github/workflows/deploy.yml). For each account it checks that every host is free or
already served by `go-vanity`, deploys, detaches hosts the registry no longer names, and waits up to
ten minutes for every module to answer with its exact `go-import` line.

A failed account keeps serving what it served before, and the other accounts carry on. To redeploy,
run the workflow from the Actions tab on `main` (`workflow_dispatch`), which deploys `main`'s head.
Do not re-run a failed job of an older run: it would deploy that run's older registry. A revert
pull request is the rollback.

## Setup

Done once per account, by hand.

1. **Cloudflare API token** (My Profile → API Tokens → Create custom token):
   - Account, `<account>`: *Workers Scripts — Edit*.
   - Zone, each zone holding a host: *Workers Routes — Edit*, *DNS — Edit*, *Zone — Read*.
2. **GitHub Environment** `cloudflare-<account>` on this repository (Settings → Environments):
   - secret `CLOUDFLARE_API_TOKEN`: the token above;
   - variable `CLOUDFLARE_ACCOUNT_ID`: the account's ID;
   - deployment branches: `main` only, with administrator bypass off.

Tokens are never committed: they live only in the Environment.

## Development

Everything runs from `source/vanity-worker` with Node 22 or later.

| Command | What it does |
|---------|--------------|
| `npm ci` | Install the pinned dependencies. |
| `npm run typecheck` | Type-check the Worker, scripts and tests. |
| `npm test` | Run the unit tests (vitest). |
| `npm run validate` | Validate the registry and check every entry's `go.mod` (`--offline` for the schema alone, `--base <ref>` to fail only entries changed since `<ref>`; `GITHUB_TOKEN` raises the API rate limit). |
| `npm run build -- <account>` | Build that account's bundle with `wrangler deploy --dry-run`, into `dist/<account>`. |
| `npm run accounts` | Print the accounts the registry names. |
| `npm run deploy -- <account>` | Deploy for real. CI does this; it needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. |
| `npm run domains -- <account> check\|reconcile` | The custom-domain checks the deploy runs. |

The repository layout:

```
configuration/registry.yaml         the registry
configuration/registry.schema.json  its JSON Schema
source/vanity-worker/               the Worker and its build, check and deploy scripts
docs/adr/                           decisions, with the alternatives rejected
docs/                               the architecture and the threat model
CONTEXT.md                          the glossary
```

## License

[MIT](LICENSE)
