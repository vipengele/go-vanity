# go-vanity

The service that answers `go get` for vanity module paths such as `go.vipengele.org/cli/core` and
`go.pedromvgomes.dev/agentic-driver`. One Cloudflare Worker answers `?go-get=1` with the four-field
`go-import` tag (`<path> git <repo> <dir>`, Go 1.25+), so a library can keep its code under
`source/<name>/` in its own repository and still be imported without `source/` in the path.

What is served is `configuration/registry.yaml`, edited by hand: hosts, the Cloudflare account each
belongs to, and each host's module entries. Usage, the add/remove/move procedures and the manual
Cloudflare/GitHub setup are in [README.md](README.md). Vocabulary (Registry, Host, Module entry,
Module path, Account, Deployment) is fixed in [CONTEXT.md](CONTEXT.md): read it before naming
something. The design and its rejected alternatives are ADR-0001 in `docs/adr/`.

## Commands

The command list lives in README.md ("Development"). The check CI runs, from `source/vanity-worker`:
`npm ci && npm run typecheck && npm test && npm run validate && npm run build -- personal`.

## Project structure

- `configuration/registry.yaml` — the registry; `configuration/registry.schema.json` — its contract.
- `source/vanity-worker/` — the Worker (TypeScript, the only source in the repository; the root holds none).
  - `src/index.ts` — the request handler, `createHandler(hosts)`; `src/resolve.ts` — longest-prefix module lookup; `src/registry.ts` — registry types and the checks the schema cannot express.
  - `src/worker.ts` — the deployed entry; it imports `virtual:registry`, which only a generated wrangler configuration resolves. Tests import `index.ts`, never `worker.ts`.
  - `scripts/build.ts` — filters the registry to one account and generates `.generated/<account>/{registry.json,wrangler.json}`; `--deploy` deploys.
  - `scripts/validate.ts` — schema plus the remote `go.mod` module-line check; `scripts/domains.ts` — custom-domain ownership check and reconcile; `scripts/accounts.ts` — the deploy matrix.
  - `wrangler.json` — the base configuration only: no `main`, no routes.
- `.github/workflows/deploy.yml` — deploy on push to `main`, one job per account.
- `docs/adr/` — architecture decisions.

## Conventions

- **The registry is the single source of truth.** Routes, the deploy matrix and what each deployment serves are all derived from it. Never hand-write a route or a per-account wrangler environment.
- **A deployment holds only its account's hosts.** Account scoping happens at build time, never in the Worker.
- **Nothing is read at request time.** The Worker answers 200, 404 or a 302 to pkg.go.dev; an invalid registry fails the build instead.
- **A module key may be nested inside another of the same host.** A request is answered by the longest key that covers its path, so a module in a subdirectory of another module (`daemon/telemetry` beside `daemon`) resolves to itself and every other path under the outer key resolves to the outer module.
- Scripts run in Node with `--experimental-strip-types`: import local modules with their `.ts` extension and keep to erasable TypeScript syntax.
- Dependencies are pinned exactly, and `@vitest/*` moves together with `vitest`.

## Git workflow

- Conventional commits (`feat:`, `fix:`, `docs:`, `ci:`, ...). A registry change is `feat(registry): serve <host>/<key>`.
- A merge to `main` deploys. There are no tags and no releases; a revert pull request is the rollback.

## Boundaries

### Always do
- Add or update tests with any change to the handler, the resolver, the registry checks or the scripts.
- Keep README.md's procedures in step with what the scripts and the deploy workflow actually do.

### Ask first
- Adding a Cloudflare account, or changing the deploy workflow's credentials or environments.
- Changing the registry format (`version`) or the schema in a way that rejects an existing entry.

### Never do
- Commit a Cloudflare token, account secret or generated `.generated/` file.
- Detach a host from another Worker or delete its DNS records to make the deploy pass; freeing a host is the owner's call.
