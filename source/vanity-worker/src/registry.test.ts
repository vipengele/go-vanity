import { describe, expect, it } from "vitest";
import { accounts, forAccount, parseRegistry, RegistryError } from "./registry.ts";

const repo = "https://github.com/vipengele/go";

function registry(hosts: unknown): unknown {
  return { version: 1, hosts };
}

function problems(document: unknown): readonly string[] {
  try {
    parseRegistry(document);
  } catch (err) {
    if (err instanceof RegistryError) {
      return err.problems;
    }
    throw err;
  }
  return [];
}

describe("parseRegistry", () => {
  it("accepts a registry and keeps every entry", () => {
    const parsed = parseRegistry(
      registry({
        "go.vipengele.org": { account: "org", modules: { "cli/core": { repo, dir: "source/cli/core" } } },
        "go.example.dev": { account: "personal", modules: { rooted: { repo: "https://github.com/example/rooted" } } },
      }),
    );
    expect(parsed.hosts["go.vipengele.org"]?.modules["cli/core"]).toEqual({ repo, dir: "source/cli/core" });
    expect(parsed.hosts["go.example.dev"]?.modules.rooted).toEqual({ repo: "https://github.com/example/rooted" });
  });

  it("allows a module key nested inside another of the same host", () => {
    expect(
      problems(
        registry({
          "go.vipengele.org": {
            account: "org",
            modules: { daemon: { repo, dir: "source/daemon" }, "daemon/telemetry": { repo, dir: "source/daemon/telemetry" } },
          },
        }),
      ),
    ).toEqual([]);
  });

  it("allows the same key on two hosts", () => {
    expect(
      problems(
        registry({
          "go.a.dev": { account: "a", modules: { x: { repo } } },
          "go.b.dev": { account: "b", modules: { x: { repo } } },
        }),
      ),
    ).toEqual([]);
  });

  it("names every problem at once", () => {
    const found = problems({
      version: 2,
      extra: true,
      hosts: {
        "Go.Bad": { account: "Bad", modules: { "a//b": { repo }, ok: { repo: "https://gitlab.com/o/r", dir: "../x" } } },
      },
    });
    expect(found).toEqual(
      expect.arrayContaining([
        'registry: unknown field "extra"',
        "registry.version: must be 1",
        "hosts.Go.Bad: is not a lower-case hostname",
        expect.stringContaining("hosts.Go.Bad.account:"),
        expect.stringContaining("hosts.Go.Bad.modules.a//b:"),
        "hosts.Go.Bad.modules.ok.repo: must be https://github.com/<owner>/<repo>",
        expect.stringContaining("hosts.Go.Bad.modules.ok.dir:"),
      ]),
    );
  });

  it("rejects a directory with a dot segment", () => {
    for (const dir of ["./x", "x/./y", "x/..", "/x", "x/"]) {
      expect(problems(registry({ "go.a.dev": { account: "a", modules: { x: { repo, dir } } } }))).toHaveLength(1);
    }
  });

  it("rejects an unknown field in a host and in a module entry", () => {
    expect(
      problems(registry({ "go.a.dev": { account: "a", extra: 1, modules: { x: { repo, extra: 1 } } } })),
    ).toEqual(['hosts.go.a.dev: unknown field "extra"', 'hosts.go.a.dev.modules.x: unknown field "extra"']);
  });

  it("reports an invalid outer entry whose key has a nested module", () => {
    const host = (outer: object) => registry({ "go.a.dev": { account: "a", modules: { cli: outer, "cli/core": { repo } } } });
    expect(problems(host({ repo: "https://gitlab.com/o/r" }))).toEqual([
      "hosts.go.a.dev.modules.cli.repo: must be https://github.com/<owner>/<repo>",
    ]);
    expect(problems(host({ repo, dir: "../x" }))).toEqual([expect.stringContaining("hosts.go.a.dev.modules.cli.dir:")]);
  });

  it("rejects a host and a module entry that are not mappings", () => {
    expect(problems(registry({ "go.a.dev": "text" }))).toEqual([
      "hosts.go.a.dev: must be a mapping with account and modules",
    ]);
    expect(problems(registry({ "go.a.dev": { account: "a", modules: { x: "text" } } }))).toEqual([
      "hosts.go.a.dev.modules.x: must be a mapping with repo and optional dir",
    ]);
  });

  it("rejects a registry without hosts or modules", () => {
    expect(problems(registry({}))).toEqual(["registry.hosts: must map at least one host"]);
    expect(problems(registry({ "go.a.dev": { account: "a", modules: {} } }))).toEqual([
      "hosts.go.a.dev.modules: must map at least one module",
    ]);
    expect(problems("text")).toHaveLength(1);
  });
});

describe("accounts and forAccount", () => {
  const parsed = parseRegistry(
    registry({
      "go.a.dev": { account: "personal", modules: { x: { repo } } },
      "go.b.dev": { account: "org", modules: { y: { repo } } },
      "go.c.dev": { account: "personal", modules: { z: { repo } } },
    }),
  );

  it("lists each account once, sorted", () => {
    expect(accounts(parsed)).toEqual(["org", "personal"]);
  });

  it("keeps only the hosts of the account", () => {
    expect(forAccount(parsed, "personal")).toEqual({ "go.a.dev": { x: { repo } }, "go.c.dev": { z: { repo } } });
    expect(forAccount(parsed, "nobody")).toEqual({});
  });
});
