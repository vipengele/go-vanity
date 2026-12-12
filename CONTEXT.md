# go-vanity

The service that answers `go get` for vanity module paths: an import path on a host the author
owns, resolved to a module in a directory of a GitHub repository. This glossary fixes the words for
what is served, where and by what.

## Language

**Registry**:
The human-edited list of every **Host** and every **Module entry** served, kept in
`configuration/registry.yaml`. It is the single source of truth for what resolves, and where.
_Avoid_: module list, map, config.

**Host**:
A hostname the service answers for, such as `go.vipengele.org`. Each **Host** belongs to exactly
one **Account** and holds one or more **Module entries**.
_Avoid_: domain, zone (a zone is the Cloudflare object that holds the host's DNS).

**Module entry**:
One module served on a **Host**: its **Module path** relative to the host, the repository holding
it, and the directory inside that repository. An absent directory means the module is at the
repository root.
_Avoid_: project, library (both name the code, not the entry that serves it).

**Module path**:
The import path a consumer writes, `<host>/<key>`. It equals the `module` line of the `go.mod` the
**Module entry** points at. A request resolves to the **Module entry** whose path is the longest
segment-wise prefix of the request path.

**Account**:
A Cloudflare account that serves **Hosts**. A **Host** is served from the **Account** that holds
its zone, because a custom domain must be in the same account as the worker it is attached to.
_Avoid_: tenant, environment (a **Deployment** has an environment; an **Account** is not one).

**Deployment**:
The worker deployed to one **Account**, built from the part of the **Registry** that names that
**Account** and serving only its **Hosts**. There is one **Deployment** per **Account**.
_Avoid_: instance, worker (the worker is the code, which is the same for every **Deployment**).

## Flagged ambiguities

**"Environment"**: wrangler and GitHub both say environment. Here each **Account** has one GitHub
Environment, `cloudflare-<account>`, which holds that **Account**'s deploy credential. The worker
code has no per-account configuration, so wrangler environments are not used.

## Example dialogue

> **Dev:** A library moves to a new repository. Is that a new **Host**?
> **Author:** No. Its **Module entry** changes its repository; the **Module path** stays the same.
> **Dev:** And if the zone for `go.pedromvgomes.dev` moves to another Cloudflare account?
> **Author:** The zone moves first, because a **Host** is served from the **Account** holding its
> zone. Then the **Host**'s **Account** changes in the **Registry**: the old **Deployment** lets it
> go and the new one takes it. Nothing in the worker changes.
