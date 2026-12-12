/// <reference types="node" />
// Keeps the Worker's custom domains in one account to exactly the hosts the
// registry gives that account:
//
//   domains.ts <account> check       before a deploy
//   domains.ts <account> reconcile   after a deploy
//
// A deploy run without a terminal makes wrangler re-point any custom domain or
// DNS record it is given, so `check` refuses a registry host that is a custom
// domain of another Worker, that already has a DNS record while not attached to
// this Worker, or whose zone is not in the account. `reconcile` detaches every
// custom domain of this Worker the registry no longer names for the account,
// since wrangler only ever adds them.
//
// Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in the environment.
// biome-ignore lint/correctness/noNodejsModules: the domain checks run in Node from CI, never in the Worker
import { readFileSync } from "node:fs";
// biome-ignore lint/correctness/noNodejsModules: the domain checks run in Node from CI, never in the Worker
import { join } from "node:path";
// biome-ignore lint/correctness/noNodejsModules: the domain checks run in Node from CI, never in the Worker
import { fileURLToPath } from "node:url";
// biome-ignore lint/correctness/noNodejsModules: the domain checks run in Node from CI, never in the Worker
import process from "node:process";
import { accountPattern, forAccount, type Registry } from "../src/registry.ts";
import { workerRoot } from "./build.ts";
import { loadRegistry } from "./registry-file.ts";

export interface CustomDomain {
  readonly id: string;
  readonly hostname: string;
  readonly service: string;
}

/** The Cloudflare API calls the checks need. */
export interface Cloudflare {
  customDomains(): Promise<CustomDomain[]>;
  /** The id of the zone in the account holding `hostname`, or undefined when none does. */
  zoneFor(hostname: string): Promise<string | undefined>;
  dnsRecordCount(zoneId: string, hostname: string): Promise<number>;
  detach(domainId: string): Promise<void>;
}

/** Problems that make deploying `hosts` as `service` unsafe; empty when every host is free or already ours. */
export async function check(cf: Cloudflare, service: string, hosts: readonly string[]): Promise<string[]> {
  const problems: string[] = [];
  const domains = await cf.customDomains();
  for (const host of hosts) {
    const attached = domains.filter((d) => d.hostname === host);
    const other = attached.find((d) => d.service !== service);
    if (other !== undefined) {
      problems.push(`${host} is a custom domain of the Worker ${other.service}; detach it there first`);
      continue;
    }
    if (attached.length > 0) {
      continue;
    }
    const zone = await cf.zoneFor(host);
    if (zone === undefined) {
      problems.push(`${host} is in no zone of this account; a custom domain needs its zone in the Worker's account`);
      continue;
    }
    const records = await cf.dnsRecordCount(zone, host);
    if (records > 0) {
      problems.push(`${host} already has ${records} DNS record(s); delete them before go-vanity serves the host`);
    }
  }
  return problems;
}

/**
 * The sorted hosts the registry gives `account`. Throws for an invalid account name or one naming no host,
 * because reconciling an account with no hosts would detach every custom domain of the Worker.
 */
export function hostsFor(registry: Registry, account: string): string[] {
  if (!accountPattern.test(account)) {
    throw new Error(`account "${account}" does not match ${accountPattern.source}`);
  }
  const hosts = Object.keys(forAccount(registry, account)).sort();
  if (hosts.length === 0) {
    throw new Error(`no host in configuration/registry.yaml names account "${account}"`);
  }
  return hosts;
}

/** Detaches every custom domain of `service` whose hostname is not in `hosts`; returns the hostnames detached. */
export async function reconcile(cf: Cloudflare, service: string, hosts: readonly string[]): Promise<string[]> {
  const keep = new Set(hosts);
  const detached: string[] = [];
  for (const domain of await cf.customDomains()) {
    if (domain.service === service && !keep.has(domain.hostname)) {
      await cf.detach(domain.id);
      detached.push(domain.hostname);
    }
  }
  return detached.sort();
}

interface Envelope<T> {
  success: boolean;
  errors?: { code: number; message: string }[];
  result: T;
  result_info?: { page: number; total_pages: number };
}

/** The Cloudflare API over fetch, for one account. */
export function cloudflareApi(token: string, accountId: string, fetchImpl: typeof fetch = fetch): Cloudflare {
  const base = "https://api.cloudflare.com/client/v4";
  async function call<T>(method: string, path: string): Promise<Envelope<T>> {
    const response = await fetchImpl(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    });
    const text = await response.text();
    let body: Envelope<T> | undefined;
    try {
      body = text === "" ? undefined : (JSON.parse(text) as Envelope<T>);
    } catch {
      body = undefined;
    }
    if (!response.ok || (body !== undefined && !body.success)) {
      const reason = body?.errors?.map((e) => `${e.code} ${e.message}`).join("; ") ?? text.slice(0, 200);
      throw new Error(`Cloudflare ${method} ${path} answered ${response.status}: ${reason}`);
    }
    return body ?? ({ success: true, result: undefined } as Envelope<T>);
  }
  const account = encodeURIComponent(accountId);
  return {
    async customDomains() {
      const all: CustomDomain[] = [];
      for (let page = 1; ; page++) {
        const body = await call<CustomDomain[]>("GET", `/accounts/${account}/workers/domains?page=${page}&per_page=100`);
        all.push(...(body.result ?? []).map(({ id, hostname, service }) => ({ id, hostname, service })));
        const info = body.result_info;
        if (info === undefined || page >= info.total_pages || (body.result ?? []).length === 0) {
          return all;
        }
      }
    },
    async zoneFor(hostname) {
      const labels = hostname.split(".");
      for (let i = 0; i < labels.length - 1; i++) {
        const name = labels.slice(i).join(".");
        const body = await call<{ id: string }[]>(
          "GET",
          `/zones?name=${encodeURIComponent(name)}&account.id=${account}`,
        );
        const zone = body.result?.[0];
        if (zone !== undefined) {
          return zone.id;
        }
      }
      return undefined;
    },
    async dnsRecordCount(zoneId, hostname) {
      const body = await call<unknown[]>(
        "GET",
        `/zones/${encodeURIComponent(zoneId)}/dns_records?name=${encodeURIComponent(hostname)}&per_page=100`,
      );
      return (body.result ?? []).length;
    },
    async detach(domainId) {
      await call<unknown>("DELETE", `/accounts/${account}/workers/domains/${encodeURIComponent(domainId)}`);
    },
  };
}

async function main(args: readonly string[]): Promise<number> {
  const [account, command] = args;
  if (account === undefined || (command !== "check" && command !== "reconcile") || args.length !== 2) {
    console.error("usage: domains.ts <account> check|reconcile");
    return 2;
  }
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!token || !accountId) {
    console.error("CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID must be set");
    return 1;
  }
  const service = (JSON.parse(readFileSync(join(workerRoot, "wrangler.json"), "utf8")) as { name: string }).name;
  let hosts: string[];
  try {
    hosts = hostsFor(loadRegistry(), account);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return accountPattern.test(account) ? 1 : 2;
  }
  const cf = cloudflareApi(token, accountId);
  if (command === "check") {
    const problems = await check(cf, service, hosts);
    for (const problem of problems) {
      console.log(`::error::${problem}`);
    }
    if (problems.length > 0) {
      return 1;
    }
    console.log(`every host of ${account} is free or already served by ${service}: ${hosts.join(", ")}`);
    return 0;
  }
  const detached = await reconcile(cf, service, hosts);
  console.log(
    detached.length === 0
      ? `${service} has no custom domain outside the registry in ${account}`
      : `detached from ${service}: ${detached.join(", ")}`,
  );
  return 0;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    },
  );
}
