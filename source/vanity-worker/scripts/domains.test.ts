import { describe, expect, it, vi } from "vitest";
import type { Registry } from "../src/registry.ts";
import { type Cloudflare, type CustomDomain, check, cloudflareApi, hostsFor, reconcile } from "./domains.ts";

function fake(domains: CustomDomain[], zones: Record<string, string>, records: Record<string, number> = {}): Cloudflare {
  return {
    customDomains: vi.fn(async () => domains),
    zoneFor: vi.fn(async (hostname: string) => {
      const zone = Object.keys(zones).find((z) => hostname === z || hostname.endsWith(`.${z}`));
      return zone === undefined ? undefined : zones[zone];
    }),
    dnsRecordCount: vi.fn(async (_zone: string, hostname: string) => records[hostname] ?? 0),
    detach: vi.fn(async () => {}),
  };
}

describe("check", () => {
  it("accepts a free host and one already served by this Worker", async () => {
    const cf = fake([{ id: "1", hostname: "go.a.dev", service: "go-vanity" }], { "a.dev": "za", "b.dev": "zb" }, {
      "go.a.dev": 1,
    });
    expect(await check(cf, "go-vanity", ["go.a.dev", "go.b.dev"])).toEqual([]);
  });

  it("refuses a host attached to another Worker", async () => {
    const cf = fake([{ id: "1", hostname: "go.a.dev", service: "old-worker" }], { "a.dev": "za" });
    expect(await check(cf, "go-vanity", ["go.a.dev"])).toEqual([
      "go.a.dev is a custom domain of the Worker old-worker; detach it there first",
    ]);
  });

  it("refuses a free host that already has DNS records", async () => {
    const cf = fake([], { "a.dev": "za" }, { "go.a.dev": 2 });
    expect(await check(cf, "go-vanity", ["go.a.dev"])).toEqual([
      "go.a.dev already has 2 DNS record(s); delete them before go-vanity serves the host",
    ]);
  });

  it("refuses a host whose zone is not in the account", async () => {
    const cf = fake([], {});
    expect(await check(cf, "go-vanity", ["go.a.dev"])).toEqual([
      "go.a.dev is in no zone of this account; a custom domain needs its zone in the Worker's account",
    ]);
  });
});

describe("hostsFor", () => {
  const modules = { m: { repo: "https://github.com/o/r" } };
  const registry: Registry = {
    version: 1,
    hosts: {
      "go.b.dev": { account: "main", modules },
      "go.a.dev": { account: "main", modules },
      "go.c.dev": { account: "other", modules },
    },
  };

  it("returns the sorted hosts of a known account", () => {
    expect(hostsFor(registry, "main")).toEqual(["go.a.dev", "go.b.dev"]);
  });

  it("never lets the script reconcile an account that no host names", () => {
    expect(() => hostsFor(registry, "nobody")).toThrow('no host in configuration/registry.yaml names account "nobody"');
  });

  it("never lets the script reconcile an invalid account name", () => {
    expect(() => hostsFor(registry, "Bad Name")).toThrow("does not match");
    expect(() => hostsFor(registry, "")).toThrow("does not match");
  });
});

describe("reconcile", () => {
  it("detaches only this Worker's domains the registry no longer names", async () => {
    const cf = fake(
      [
        { id: "1", hostname: "go.a.dev", service: "go-vanity" },
        { id: "2", hostname: "go.old.dev", service: "go-vanity" },
        { id: "3", hostname: "site.dev", service: "site" },
      ],
      {},
    );
    expect(await reconcile(cf, "go-vanity", ["go.a.dev"])).toEqual(["go.old.dev"]);
    expect(cf.detach).toHaveBeenCalledTimes(1);
    expect(cf.detach).toHaveBeenCalledWith("2");
  });
});

function json(result: unknown, extra: Record<string, unknown> = {}): Response {
  return new Response(JSON.stringify({ success: true, errors: [], result, ...extra }));
}

describe("cloudflareApi", () => {
  it("pages through the account's custom domains", async () => {
    const fetchImpl = vi
      .fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(
        json([{ id: "1", hostname: "a", service: "s", zone_id: "z" }], { result_info: { page: 1, total_pages: 2 } }),
      )
      .mockResolvedValueOnce(json([{ id: "2", hostname: "b", service: "s" }], { result_info: { page: 2, total_pages: 2 } }));
    const cf = cloudflareApi("tok", "acc", fetchImpl as unknown as typeof fetch);
    expect(await cf.customDomains()).toEqual([
      { id: "1", hostname: "a", service: "s" },
      { id: "2", hostname: "b", service: "s" },
    ]);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    // biome-ignore lint/security/noSecrets: a Cloudflare API path with query parameters, not a credential
    expect(url).toBe("https://api.cloudflare.com/client/v4/accounts/acc/workers/domains?page=1&per_page=100");
    expect(init.headers).toEqual(expect.objectContaining({ authorization: "Bearer tok" }));
  });

  it("finds the zone of a host by walking up its labels within the account", async () => {
    const fetchImpl = vi
      .fn<(url: string) => Promise<Response>>()
      .mockResolvedValueOnce(json([]))
      .mockResolvedValueOnce(json([{ id: "zone-1" }]));
    const cf = cloudflareApi("tok", "acc", fetchImpl as unknown as typeof fetch);
    expect(await cf.zoneFor("go.vipengele.org")).toBe("zone-1");
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      "https://api.cloudflare.com/client/v4/zones?name=go.vipengele.org&account.id=acc",
      "https://api.cloudflare.com/client/v4/zones?name=vipengele.org&account.id=acc",
    ]);
  });

  it("answers no zone when no suffix is a zone of the account", async () => {
    const fetchImpl = vi.fn(async () => json([]));
    const cf = cloudflareApi("tok", "acc", fetchImpl as unknown as typeof fetch);
    expect(await cf.zoneFor("go.a.dev")).toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("counts the DNS records of a hostname and detaches by id", async () => {
    const fetchImpl = vi
      .fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(json([{}, {}]))
      .mockResolvedValueOnce(json(null));
    const cf = cloudflareApi("tok", "acc", fetchImpl as unknown as typeof fetch);
    expect(await cf.dnsRecordCount("z1", "go.a.dev")).toBe(2);
    await cf.detach("d1");
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      "https://api.cloudflare.com/client/v4/zones/z1/dns_records?name=go.a.dev&per_page=100",
    );
    expect(fetchImpl.mock.calls[1]?.[0]).toBe("https://api.cloudflare.com/client/v4/accounts/acc/workers/domains/d1");
    expect(fetchImpl.mock.calls[1]?.[1]?.method).toBe("DELETE");
  });

  it("fails with Cloudflare's error when a call is refused", async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ success: false, errors: [{ code: 10000, message: "Authentication error" }] }), { status: 403 }),
    );
    const cf = cloudflareApi("tok", "acc", fetchImpl as unknown as typeof fetch);
    await expect(cf.customDomains()).rejects.toThrow(
      // biome-ignore lint/security/noSecrets: a Cloudflare API path with query parameters, not a credential
      "Cloudflare GET /accounts/acc/workers/domains?page=1&per_page=100 answered 403: 10000 Authentication error",
    );
  });
});
