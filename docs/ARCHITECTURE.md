# Architecture

Read this before moving a module boundary, adding a dependency between modules or adding a component.
Terms in bold are defined in [CONTEXT.md](../CONTEXT.md). The reasons are in
[ADR 0001](adr/0001-one-worker-serves-every-host-from-a-registry-bundled-per-account.md).

## Overview

go-vanity answers `go get` for module paths on hosts their author owns. One hand-edited file, the
**Registry**, says what is served. A build filters it to one **Account** and compiles it into a
Cloudflare Worker, so each **Deployment** is the same code with its own **Hosts** inside.

```mermaid
flowchart LR
  yaml[configuration/registry.yaml] --> load[scripts/registry-file.ts]
  schema[registry.schema.json] --> load
  load --> build[scripts/build.ts]
  build --> gen[.generated/account: registry.json, wrangler.json]
  gen --> worker[src/worker.ts, one Deployment per Account]
```

## Code map

Paths under `src/` and `scripts/` are in `source/vanity-worker/`.

| Where | Purpose | Depends on |
|---|---|---|
| `configuration/` | the **Registry** and its JSON Schema | nothing |
| `src/registry.ts` | the **Registry**'s types, `parseRegistry` for what the schema cannot express, and `forAccount`, the filter | nothing |
| `src/resolve.ts` | finds the longest **Module entry** key covering a path | nothing |
| `src/index.ts` | `createHandler(hosts)`, the whole request handler | `registry.ts` (types), `resolve.ts` |
| `src/worker.ts` | the deployed entry; binds the handler to `virtual:registry` | `index.ts` |
| `scripts/registry-file.ts` | reads and validates the **Registry** file | `src/registry.ts`, `configuration/` |
| `scripts/build.ts` | generates one **Account**'s bundle and configuration; deploys with `--deploy` | `registry-file.ts`, `src/registry.ts` |
| `scripts/domains.ts` | checks **Host** ownership before a deploy, detaches dropped **Hosts** after it | `build.ts`, `registry-file.ts`, `src/registry.ts` |
| `scripts/validate.ts` | checks each entry against the `go.mod` it points at | `registry-file.ts`, `src/registry.ts` |
| `scripts/accounts.ts` | prints the **Accounts**, which become the deploy jobs | `registry-file.ts`, `src/registry.ts` |
| `.github/workflows/deploy.yml` | runs the scripts in order, one job per **Account** | the scripts |

`virtual:registry` exists only in the `wrangler` configuration that `scripts/build.ts` generates. A test
therefore imports `src/index.ts`, never `src/worker.ts`.

## Invariants

- **Invariant:** the Worker reads nothing at request time: no storage, no fetch. (ADR 0001)
- **Invariant:** an invalid **Registry** fails the build and never reaches a **Deployment**. (ADR 0001,
  `scripts/registry-file.test.ts`)
- **Invariant:** a **Deployment** holds only its own **Account**'s **Hosts**. The filter runs at build
  time, never in the Worker. (ADR 0001, `scripts/build.test.ts`)
- **Invariant:** routes and the list of accounts to deploy are derived from the **Registry**. Nobody
  writes a route or a per-account `wrangler` environment by hand; the committed `wrangler.json` has
  neither. (ADR 0001, `scripts/build.test.ts`)
- **Invariant:** a request is answered by the longest key covering its path, on whole segments only.
  (`src/resolve.test.ts`)
- **Invariant:** a deploy never takes a **Host** from another Worker or over an existing DNS record, and
  detaches only `go-vanity`'s own custom domains. (ADR 0001, `scripts/domains.test.ts`)
- **Invariant:** a mismatched `go.mod` fails a pull request only for the entries it adds or changes.
  (ADR 0001, `scripts/validate.test.ts`)
- **Invariant:** a Go library has no mirror repository. Its source repository serves it, through
  `vipengele/go-vanity`.

## Boundaries

- **Consumers**: the `go` command and people following an import path, over HTTPS, at `src/index.ts`.
- **Cloudflare**: `wrangler`, started by `scripts/build.ts`, and the Cloudflare API, called by
  `scripts/domains.ts`.
- **GitHub**: `scripts/validate.ts` reads `go.mod` files through its API.

Who is trusted on each side is in the [threat model](THREAT_MODEL.md).

## Cross-cutting concerns

- **Two runtimes**: `src/` runs in the Worker and `scripts/` in Node. Node runs the scripts by stripping
  types, so local imports keep their `.ts` extension and the syntax stays erasable.
- **Errors**: `RegistryError` names every problem at once. A script exits 2 for wrong usage and 1 for a
  failure.
- **Deploys**: a merge to `main` deploys, a revert is the rollback, and there are no version tags. A
  failed **Account** keeps serving what it served, and the others carry on. (ADR 0001)

## What this is not

- Not a module proxy: it never serves code, only where the code is. (ADR 0001)
- Not a host for documentation: people are redirected to pkg.go.dev.
