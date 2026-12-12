---
about: "In a non-interactive deploy wrangler re-points any custom domain or DNS record it is given and never detaches one it is no longer given, so go-vanity guards both sides with scripts/domains.ts around the deploy"
saw:
  - source/vanity-worker/scripts/domains.ts
  - .github/workflows/deploy.yml
---

wrangler 4.169's custom-domain publishing sets `override_existing_origin` and
`override_existing_dns_record` to true whenever stdout is not a TTY. In CI, a registry host that
is already a custom domain of another Worker, or that has a DNS record, is silently taken over.
`check` in `scripts/domains.ts` refuses such a host before `npm run deploy` runs: a host already
attached to `go-vanity` passes, another service's host fails, and a free host with DNS records
fails. The deploy step in `.github/workflows/deploy.yml` runs it first.

wrangler only adds or updates custom domains, so a host removed from `configuration/registry.yaml`
would stay attached and answer 404. `reconcile` deletes every custom domain of the `go-vanity`
service whose hostname the account's registry hosts no longer include, and the workflow runs it
after the deploy. An account that loses its last host drops out of the deploy matrix, so neither
step runs for it: retiring an account is manual.
