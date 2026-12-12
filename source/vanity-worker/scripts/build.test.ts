// biome-ignore lint/correctness/noNodejsModules: the test runs in Node, never in the Worker
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
// biome-ignore lint/correctness/noNodejsModules: the test runs in Node, never in the Worker
import { tmpdir } from "node:os";
// biome-ignore lint/correctness/noNodejsModules: the test runs in Node, never in the Worker
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseRegistry } from "../src/registry.ts";
import { generate, writeGenerated } from "./build.ts";

const repo = "https://github.com/o/r";
const registry = parseRegistry({
  version: 1,
  hosts: {
    "go.b.dev": { account: "personal", modules: { y: { repo, dir: "y" } } },
    "go.a.dev": { account: "personal", modules: { x: { repo } } },
    "go.org.dev": { account: "org", modules: { z: { repo } } },
  },
});
const base = { $schema: "./node_modules/wrangler/config-schema.json", name: "go-vanity", compatibility_date: "2026-10-01" };

describe("generate", () => {
  it("bundles only the account's hosts and routes each as a custom domain", () => {
    const { hosts, config } = generate(registry, "personal", base, "/abs/registry.json", "/root");
    expect(hosts).toEqual({ "go.b.dev": { y: { repo, dir: "y" } }, "go.a.dev": { x: { repo } } });
    expect(config).toEqual({
      name: "go-vanity",
      compatibility_date: "2026-10-01",
      main: "/root/src/worker.ts",
      alias: { "virtual:registry": "/abs/registry.json" },
      routes: [
        { pattern: "go.a.dev", custom_domain: true },
        { pattern: "go.b.dev", custom_domain: true },
      ],
    });
  });

  it("fails for an account no host names", () => {
    expect(() => generate(registry, "nobody", base, "/r.json")).toThrow('no host in configuration/registry.yaml names account "nobody"');
  });

  it("fails for an account that is not a valid name", () => {
    expect(() => generate(registry, "../x", base, "/r.json")).toThrow(/does not match/);
  });
});

describe("writeGenerated", () => {
  it("writes the registry and a configuration pointing at it", () => {
    const root = mkdtempSync(join(tmpdir(), "go-vanity-"));
    writeFileSync(join(root, "wrangler.json"), JSON.stringify(base));
    const configPath = writeGenerated("org", registry, root);
    expect(configPath).toBe(join(root, ".generated", "org", "wrangler.json"));
    const config = JSON.parse(readFileSync(configPath, "utf8")) as { alias: Record<string, string> };
    const registryJson = config.alias["virtual:registry"] as string;
    expect(registryJson).toBe(join(root, ".generated", "org", "registry.json"));
    expect(JSON.parse(readFileSync(registryJson, "utf8"))).toEqual({ "go.org.dev": { z: { repo } } });
  });
});
