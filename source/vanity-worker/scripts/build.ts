/// <reference types="node" />
// Builds, and with --deploy deploys, the Worker for one account:
//
//   build.ts <account> [--deploy]
//
// The registry is validated whole, then filtered to the hosts that name the
// account. Those hosts are bundled into the Worker as JSON and become the
// custom-domain routes of a wrangler configuration generated next to them, so
// what a deployment serves and where it is routed come from the same entries.
// Without --deploy the bundle is built with `wrangler deploy --dry-run` and
// nothing reaches Cloudflare; --deploy needs CLOUDFLARE_API_TOKEN and
// CLOUDFLARE_ACCOUNT_ID in the environment.
// biome-ignore lint/correctness/noNodejsModules: the build runs in Node from CI and a shell, never in the Worker
import { execFileSync, spawnSync } from "node:child_process";
// biome-ignore lint/correctness/noNodejsModules: the build runs in Node from CI and a shell, never in the Worker
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
// biome-ignore lint/correctness/noNodejsModules: the build runs in Node from CI and a shell, never in the Worker
import { dirname, join } from "node:path";
// biome-ignore lint/correctness/noNodejsModules: the build runs in Node from CI and a shell, never in the Worker
import { fileURLToPath } from "node:url";
// biome-ignore lint/correctness/noNodejsModules: the build runs in Node from CI and a shell, never in the Worker
import process from "node:process";
import { accountPattern, forAccount, type Hosts, type Registry } from "../src/registry.ts";
import { loadRegistry } from "./registry-file.ts";

export const workerRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

export interface Generated {
  readonly hosts: Hosts;
  readonly config: Record<string, unknown>;
}

/**
 * The bundled registry and the wrangler configuration for one account. Paths
 * are absolute because wrangler resolves `main` relative to the configuration
 * file and an alias from the project root, and the file lives under .generated/.
 */
export function generate(
  registry: Registry,
  account: string,
  base: Record<string, unknown>,
  registryJsonPath: string,
  root: string = workerRoot,
): Generated {
  if (!accountPattern.test(account)) {
    throw new Error(`account "${account}" does not match ${accountPattern.source}`);
  }
  const hosts = forAccount(registry, account);
  const hostnames = Object.keys(hosts).sort();
  if (hostnames.length === 0) {
    throw new Error(`no host in configuration/registry.yaml names account "${account}"`);
  }
  const { $schema: _schema, ...settings } = base;
  return {
    hosts,
    config: {
      ...settings,
      main: join(root, "src", "worker.ts"),
      alias: { "virtual:registry": registryJsonPath },
      routes: hostnames.map((pattern) => ({ pattern, custom_domain: true })),
    },
  };
}

/** Writes the account's generated files and returns the configuration path. */
export function writeGenerated(account: string, registry: Registry, root: string = workerRoot): string {
  const dir = join(root, ".generated", account);
  mkdirSync(dir, { recursive: true });
  const registryJson = join(dir, "registry.json");
  const base = JSON.parse(readFileSync(join(root, "wrangler.json"), "utf8")) as Record<string, unknown>;
  const { hosts, config } = generate(registry, account, base, registryJson, root);
  writeFileSync(registryJson, `${JSON.stringify(hosts, null, 2)}\n`);
  const configPath = join(dir, "wrangler.json");
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
  return configPath;
}

function main(args: readonly string[]): number {
  const deploy = args.includes("--deploy");
  const positional = args.filter((a) => !a.startsWith("--"));
  if (positional.length !== 1 || positional[0] === undefined) {
    console.error("usage: build.ts <account> [--deploy]");
    return 2;
  }
  const account = positional[0];
  const configPath = writeGenerated(account, loadRegistry());
  const wranglerArgs = ["wrangler", "deploy", "--config", configPath];
  if (deploy) {
    const sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
    wranglerArgs.push("--message", `${account} ${sha}`);
  } else {
    wranglerArgs.push("--dry-run", "--outdir", join(workerRoot, "dist", account));
  }
  const result = spawnSync("npx", wranglerArgs, { cwd: workerRoot, stdio: "inherit" });
  return result.status ?? 1;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
