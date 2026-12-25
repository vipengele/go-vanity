# Threat model

Read this before writing, reviewing or triaging code that touches access, secrets, logging, untrusted
input or network exposure. To report a vulnerability, see [SECURITY.md](../SECURITY.md).

Terms such as **Registry**, **Host** and **Account** are defined in [CONTEXT.md](../CONTEXT.md). Paths
under `src/` and `scripts/` are in `source/vanity-worker/`.

## What this is and where it runs

A public Cloudflare Worker that tells the `go` command which GitHub repository holds a module. It has no
users, stores nothing and reads nothing at request time: its answers are compiled in from
`configuration/registry.yaml`. GitHub Actions deploys it to each Cloudflare **Account** on a push to
`main` (ADR 0001).

## What we protect

1. Each **Account**'s Cloudflare API token. It can replace any Worker in the account and edit the DNS of
   every zone that holds a **Host** (README, "Setup").
2. The answer for each **Module path**. It decides which repository consumers download code from.
3. The key of the `gt` GitHub App, whose token merges pull requests here
   (`.github/workflows/dependabot-auto-merge.yml`). A merge to `main` deploys.

## Who is trusted

- **The maintainers** of this repository, to merge and so to deploy.
- **The operator**, who holds the Cloudflare accounts and configures the GitHub Environments. Here that
  is the owner.
- **The repositories the Registry names.** An entry may point only at a repository under an account or
  organisation the owner controls, because whoever controls it decides what consumers download. An entry
  for anybody else's repository is a finding.
- **The owner's own tools**, such as `gt` and `lydite`, which CI runs.

Not trusted: the content of a pull request, forks, issue text, and anything fetched from the network.
Trust in a party does not extend to the content of a change under review. That is untrusted whoever
wrote it.

## Untrusted input

| Input | Enters at | Before it is used |
|---|---|---|
| The hostname, path and query of a request | `src/index.ts` | looked up in the compiled **Registry**, never used to fetch anything. A `go-import` page is built from the matching **Registry** entry, not from the request, and passes `escapeHtml`. A redirect always goes to `https://pkg.go.dev/` |
| A **Registry** change in a pull request | `scripts/registry-file.ts` | accepted only by `configuration/registry.schema.json` and `parseRegistry`, which restrict hostnames, account names, keys, repositories and directories to fixed patterns |
| The code of a pull request, build scripts and dependencies included | `.github/workflows/ci-build.yml`, `ci-test.yml` | runs without a Cloudflare credential: the build is a dry run |
| A `go.mod` read from GitHub | `scripts/validate.ts` | only its `module` line is read, compared and printed; nothing in it is run |

## Entry points

| Entry point | Who can reach it | The check in front |
|---|---|---|
| Any request to a **Host** | anyone | none: every answer is public. It is `200`, `404` or a `302` to pkg.go.dev |
| The deploy workflow | a push to `main`, or a manual run | the GitHub Environment `cloudflare-<account>` allows deployments from `main` only. That policy is the control and is set on GitHub; the ref check in `.github/workflows/deploy.yml` is a second guard |

`workers_dev` is off in `wrangler.json`, so the Worker answers on its custom domains only.

## Secrets

A stored secret is used only through a GitHub Environment, and only one whose deployments are limited to
`main`. A repository or organisation secret, or an environment open to other branches, is a finding. The
`GITHUB_TOKEN` a job is given is not a stored secret.

## Logs and errors

This covers the Worker, the scripts and the CI logs, which are public. The Worker itself logs nothing.

- **May be recorded**: opaque internal IDs. Request or user objects only when redacted. IP addresses, in
  server logs.
- **Never recorded**: credentials, session and reset tokens, and contact details, email addresses
  included.
- An API method that takes an ID assumes the ID is opaque, and so safe to log. Passing an email address, a
  name or another contact detail as an ID is the caller's error.

## Mechanisms to reuse

- **Escaping**: `escapeHtml` in `src/index.ts`, for every value written into the page.
- **Validation**: `loadRegistry` in `scripts/registry-file.ts` is how a script reads the **Registry**. It
  fails on any invalid entry, so what follows may rely on the patterns.
- **The Cloudflare token** lives in the GitHub Environment and nowhere in the repository. In
  `.github/workflows/deploy.yml` it is given to single steps, never to the job, and never to `npm ci`.
- **Host ownership**: `check` in `scripts/domains.ts` runs before a deploy and refuses a **Host** that
  another Worker serves or that has a DNS record. Without it, `wrangler` takes the **Host** over silently.
- **Values in a workflow script** arrive through `env:`, as in `.github/workflows/deploy.yml`.

## Accepted risks

| Risk | Why it is accepted | Holds as long as |
|---|---|---|
| An entry whose `go.mod` stops matching its **Module path** is still served, with a warning on later pull requests and no scheduled check | a wrong entry breaks only its own module and must not block the others (ADR 0001) | an entry that a pull request adds or changes still fails on a mismatch |
| Dependabot's minor and patch updates merge without a person reading them, and a merge can deploy | the waiting period is the supply-chain guard (`.github/dependabot.yml`) | the waiting period and the passing checks stay, and a major update needs a person |
| CI runs the owner's own tools at moving versions, such as `gt` at `@v5` | they have the same owner as this repository | the tool is the owner's; every third-party action or download is pinned |
| Once added, a dependency is trusted in every job, its install scripts included, even where a job publishes or signs | adding a dependency means vetting it | it was vetted when it was added |

## Judging a finding

1. Does the attacker it needs already hold a trusted position above, without going through a change
   under review? Then it is a correctness bug at most, not a vulnerability.
2. Does untrusted input reach something it can harm, without the handling stated above? Then it is a
   vulnerability.
3. Is its whole harm an accepted risk, under the stated condition? Then it is settled.
4. Is it not covered here? Say so, and judge it on its own.
