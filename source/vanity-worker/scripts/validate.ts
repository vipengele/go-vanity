/// <reference types="node" />
// Checks configuration/registry.yaml:
//
//   validate.ts [--offline] [--base <git-ref>]
//
// Always: the schema and the checks parseRegistry adds. Unless --offline: for
// every module entry, the go.mod at <dir> on the repository's default branch,
// read through the GitHub API, must declare `module <host>/<key>` or
// `module <host>/<key>/vN`. A wrong entry breaks only its own module, so a
// mismatch fails the run only for an entry that differs from the registry at
// --base (every entry when no base is given); for the others it is a warning,
// and an unrelated change is never blocked by them.
//
// GITHUB_TOKEN, when set, authenticates the API reads.
// biome-ignore lint/correctness/noNodejsModules: the registry check runs in Node from CI and a shell, never in the Worker
import { execFileSync } from "node:child_process";
// biome-ignore lint/correctness/noNodejsModules: the registry check runs in Node from CI and a shell, never in the Worker
import { fileURLToPath } from "node:url";
// biome-ignore lint/correctness/noNodejsModules: the registry check runs in Node from CI and a shell, never in the Worker
import process from "node:process";
import type { ModuleEntry, Registry } from "../src/registry.ts";
import { loadRegistry, loadRegistryText } from "./registry-file.ts";

/**
 * The module path a go.mod declares, or undefined when it declares none. It
 * reads the `module` directive the way the go command does: comments and blank
 * lines before it, a trailing `//` comment (`// Deprecated: ...` included), a
 * quoted or backquoted path, and the parenthesised block form.
 */
export function parseModulePath(gomod: string): string | undefined {
  const lines = gomod.replace(/\r\n?/g, "\n").split("\n");
  let inBlock = false;
  for (const raw of lines) {
    const line = stripComment(raw).trim();
    if (line === "") {
      continue;
    }
    if (inBlock) {
      if (line === ")") {
        return undefined;
      }
      return unquote(line);
    }
    const match = /^module(?:\s+(.*)|\s*(\())$/.exec(line);
    if (match === null) {
      continue;
    }
    if (match[2] === "(" || match[1]?.trim() === "(") {
      inBlock = true;
      continue;
    }
    return match[1] === undefined ? undefined : unquote(match[1].trim());
  }
  return undefined;
}

/** The line without a `//` comment, ignoring `//` inside a quoted string. */
function stripComment(line: string): string {
  let quote: string | undefined;
  let i = 0;
  for (let c = line[i]; c !== undefined; c = line[++i]) {
    if (quote !== undefined) {
      if (quote === '"' && c === "\\") {
        i++;
      } else if (c === quote) {
        quote = undefined;
      }
    } else if (c === '"' || c === "`") {
      quote = c;
    } else if (c === "/" && line[i + 1] === "/") {
      return line.slice(0, i);
    }
  }
  return line;
}

function unquote(token: string): string | undefined {
  if (token.startsWith("`")) {
    return token.endsWith("`") && token.length >= 2 ? token.slice(1, -1) : undefined;
  }
  if (token.startsWith('"')) {
    try {
      const value: unknown = JSON.parse(token);
      return typeof value === "string" ? value : undefined;
    } catch {
      return undefined;
    }
  }
  return /\s/.test(token) ? undefined : token;
}

/** Whether a declared module path serves `expected`: equal, or with a major version suffix /v2 and up. */
export function moduleMatches(declared: string, expected: string): boolean {
  if (declared === expected) {
    return true;
  }
  return declared.startsWith(`${expected}/`) && /^v([2-9]|[1-9][0-9]+)$/.test(declared.slice(expected.length + 1));
}

/** One module entry with the host it is served on. */
export interface Located {
  readonly host: string;
  readonly key: string;
  readonly entry: ModuleEntry;
}

export function entries(registry: Registry): Located[] {
  const all: Located[] = [];
  for (const [host, { modules }] of Object.entries(registry.hosts)) {
    for (const [key, entry] of Object.entries(modules)) {
      all.push({ host, key, entry });
    }
  }
  return all;
}

/** Whether an entry is new or different from the same host and key in `base`. */
export function isChanged(located: Located, base: Registry | undefined): boolean {
  const previous = base?.hosts[located.host]?.modules[located.key];
  return previous === undefined || previous.repo !== located.entry.repo || previous.dir !== located.entry.dir;
}

export type GoModResult = { kind: "found"; text: string } | { kind: "missing" } | { kind: "error"; message: string };

const attempts = 3;

/**
 * Reads <dir>/go.mod on the repository's default branch through the GitHub
 * contents API. A 404 is an answer, not a failure to get one; a network error,
 * a 5xx or a 429 is retried up to three attempts in all.
 */
export async function fetchGoMod(
  entry: ModuleEntry,
  token: string | undefined,
  fetchImpl: typeof fetch = fetch,
  delayMs = 2000,
): Promise<GoModResult> {
  const repository = entry.repo.replace(/^https:\/\/github\.com\//, "");
  const path = entry.dir === undefined ? "go.mod" : `${entry.dir}/go.mod`;
  const url = `https://api.github.com/repos/${repository}/contents/${path.split("/").map(encodeURIComponent).join("/")}`;
  const headers: Record<string, string> = {
    accept: "application/vnd.github.raw+json",
    "user-agent": "go-vanity-registry-check",
    "x-github-api-version": "2022-11-28",
  };
  if (token !== undefined && token !== "") {
    headers.authorization = `Bearer ${token}`;
  }
  let last = "";
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetchImpl(url, { headers });
      if (response.ok) {
        return { kind: "found", text: await response.text() };
      }
      if (response.status === 404) {
        return { kind: "missing" };
      }
      last = `GitHub answered ${response.status} for ${url}`;
      if (response.status !== 429 && response.status < 500) {
        return { kind: "error", message: last };
      }
    } catch (err) {
      last = `reading ${url} failed: ${err instanceof Error ? err.message : String(err)}`;
    }
    if (attempt < attempts) {
      await new Promise((r) => setTimeout(r, delayMs * attempt));
    }
  }
  return { kind: "error", message: last };
}

export interface Report {
  readonly errors: string[];
  readonly warnings: string[];
}

/** Checks every entry's go.mod; a problem is an error for a changed entry and a warning otherwise. */
export async function checkModules(
  registry: Registry,
  base: Registry | undefined,
  read: (entry: ModuleEntry) => Promise<GoModResult>,
): Promise<Report> {
  const report: Report = { errors: [], warnings: [] };
  await Promise.all(
    entries(registry).map(async (located) => {
      const problem = await check(located, read);
      if (problem !== undefined) {
        (isChanged(located, base) ? report.errors : report.warnings).push(problem);
      }
    }),
  );
  report.errors.sort();
  report.warnings.sort();
  return report;
}

async function check(located: Located, read: (entry: ModuleEntry) => Promise<GoModResult>): Promise<string | undefined> {
  const { host, key, entry } = located;
  const expected = `${host}/${key}`;
  const where = `${expected} (${entry.repo}${entry.dir === undefined ? "" : ` ${entry.dir}`})`;
  const result = await read(entry);
  switch (result.kind) {
    case "missing":
      return `${where}: no go.mod at ${entry.dir === undefined ? "the repository root" : entry.dir} on the default branch, or the repository is not public`;
    case "error":
      return `${where}: ${result.message}`;
    case "found": {
      const declared = parseModulePath(result.text);
      if (declared === undefined) {
        return `${where}: go.mod declares no module`;
      }
      if (!moduleMatches(declared, expected)) {
        return `${where}: go.mod declares module ${declared}, not ${expected}`;
      }
      return undefined;
    }
  }
}

/** The registry at a git ref, or undefined when the ref has none or it does not validate. */
function registryAt(ref: string): Registry | undefined {
  let text: string;
  try {
    text = execFileSync("git", ["show", `${ref}:configuration/registry.yaml`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return undefined;
  }
  try {
    return loadRegistryText(text);
  } catch {
    return undefined;
  }
}

async function main(args: readonly string[]): Promise<number> {
  const offline = args.includes("--offline");
  const baseIndex = args.indexOf("--base");
  const baseRef = baseIndex === -1 ? undefined : args[baseIndex + 1];
  if (baseIndex !== -1 && (baseRef === undefined || baseRef.startsWith("--"))) {
    console.error("usage: validate.ts [--offline] [--base <git-ref>]");
    return 2;
  }

  let registry: Registry;
  try {
    registry = loadRegistry();
  } catch (err) {
    console.error(`configuration/registry.yaml is invalid:\n${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
  const count = entries(registry).length;
  console.log(`configuration/registry.yaml: ${Object.keys(registry.hosts).length} hosts, ${count} modules, valid`);
  if (offline) {
    return 0;
  }

  const base = baseRef === undefined ? undefined : registryAt(baseRef);
  const token = process.env.GITHUB_TOKEN;
  const report = await checkModules(registry, base, (entry) => fetchGoMod(entry, token));
  for (const warning of report.warnings) {
    console.log(`::warning::${warning}`);
  }
  for (const error of report.errors) {
    console.log(`::error::${error}`);
  }
  if (report.errors.length > 0) {
    return 1;
  }
  console.log(`every go.mod checked: ${count - report.warnings.length} match, ${report.warnings.length} warnings`);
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
