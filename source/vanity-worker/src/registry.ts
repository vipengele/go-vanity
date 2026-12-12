/**
 * The registry: every host the service answers for, the account serving it,
 * and the modules it serves. configuration/registry.yaml is its source and
 * configuration/registry.schema.json its contract; this module holds the types
 * and the checks a JSON Schema cannot express.
 */

/** One module served on a host. */
export interface ModuleEntry {
  /** The repository holding the module, `https://github.com/<owner>/<repo>`. */
  readonly repo: string;
  /** The module's directory in the repository; absent when it is the root. */
  readonly dir?: string;
}

/** A host and the modules it serves, keyed by module path relative to the host. */
export interface Host {
  readonly account: string;
  readonly modules: Readonly<Record<string, ModuleEntry>>;
}

export interface Registry {
  readonly version: 1;
  readonly hosts: Readonly<Record<string, Host>>;
}

/** The hosts one deployment serves, keyed by hostname, each with its modules. */
export type Hosts = Readonly<Record<string, Readonly<Record<string, ModuleEntry>>>>;

export const accountPattern = /^[a-z][a-z0-9-]*$/;
export const hostPattern = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/;
export const keyPattern = /^[a-z0-9._-]+(\/[a-z0-9._-]+)*$/;
export const repoPattern = /^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
export const dirPattern = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;

/** The registry is malformed. The message names every problem found. */
export class RegistryError extends Error {
  override name = RegistryError.name;
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(problems.join("\n"));
    this.problems = problems;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unknownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  where: string,
  problems: string[],
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      problems.push(`${where}: unknown field "${key}"`);
    }
  }
}

function parseEntry(value: unknown, where: string, problems: string[]): ModuleEntry | undefined {
  if (!isObject(value)) {
    problems.push(`${where}: must be a mapping with repo and optional dir`);
    return undefined;
  }
  unknownKeys(value, ["repo", "dir"], where, problems);
  const { repo, dir } = value;
  let ok = true;
  if (typeof repo !== "string" || !repoPattern.test(repo)) {
    problems.push(`${where}.repo: must be https://github.com/<owner>/<repo>`);
    ok = false;
  }
  if (dir !== undefined) {
    if (
      typeof dir !== "string" ||
      !dirPattern.test(dir) ||
      dir.split("/").some((segment) => segment === "." || segment === "..")
    ) {
      problems.push(
        `${where}.dir: must be a relative directory without ".", ".." or a leading or trailing "/"`,
      );
      ok = false;
    }
  }
  if (!ok) {
    return undefined;
  }
  return dir === undefined ? { repo: repo as string } : { repo: repo as string, dir: dir as string };
}

/**
 * Checks a parsed registry document and returns it typed. Throws RegistryError
 * naming every problem: anything the schema rejects, and a module key nested
 * inside another key of the same host, which the module proxy would resolve
 * through the outer module.
 */
export function parseRegistry(document: unknown): Registry {
  const problems: string[] = [];
  if (!isObject(document)) {
    throw new RegistryError(["registry: must be a mapping with version and hosts"]);
  }
  unknownKeys(document, ["version", "hosts"], "registry", problems);
  if (document.version !== 1) {
    problems.push("registry.version: must be 1");
  }
  const hosts: Record<string, Host> = {};
  if (!isObject(document.hosts) || Object.keys(document.hosts).length === 0) {
    problems.push("registry.hosts: must map at least one host");
  } else {
    for (const [hostname, value] of Object.entries(document.hosts)) {
      const where = `hosts.${hostname}`;
      if (!hostPattern.test(hostname)) {
        problems.push(`${where}: is not a lower-case hostname`);
      }
      if (!isObject(value)) {
        problems.push(`${where}: must be a mapping with account and modules`);
        continue;
      }
      unknownKeys(value, ["account", "modules"], where, problems);
      const { account, modules } = value;
      if (typeof account !== "string" || !accountPattern.test(account)) {
        problems.push(`${where}.account: must match ${accountPattern.source}`);
      }
      if (!isObject(modules) || Object.keys(modules).length === 0) {
        problems.push(`${where}.modules: must map at least one module`);
        continue;
      }
      const entries: Record<string, ModuleEntry> = {};
      for (const [key, entryValue] of Object.entries(modules)) {
        if (!keyPattern.test(key)) {
          problems.push(
            `${where}.modules.${key}: a module key is "/"-separated lower-case segments of letters, digits, ".", "_" and "-"`,
          );
          continue;
        }
        const entry = parseEntry(entryValue, `${where}.modules.${key}`, problems);
        if (entry !== undefined) {
          entries[key] = entry;
        }
      }
      for (const outer of Object.keys(entries)) {
        for (const inner of Object.keys(entries)) {
          if (inner !== outer && inner.startsWith(`${outer}/`)) {
            problems.push(
              `${where}.modules.${inner}: is nested inside ${outer}; the module proxy would resolve it through ${hostname}/${outer}`,
            );
          }
        }
      }
      hosts[hostname] = { account: account as string, modules: entries };
    }
  }
  if (problems.length > 0) {
    throw new RegistryError(problems);
  }
  return { version: 1, hosts };
}

/** The accounts the registry names, sorted. */
export function accounts(registry: Registry): string[] {
  return [...new Set(Object.values(registry.hosts).map((host) => host.account))].sort();
}

/** The hosts of one account, with their modules: what that account's deployment serves. */
export function forAccount(registry: Registry, account: string): Hosts {
  const hosts: Record<string, Readonly<Record<string, ModuleEntry>>> = {};
  for (const [hostname, host] of Object.entries(registry.hosts)) {
    if (host.account === account) {
      hosts[hostname] = host.modules;
    }
  }
  return hosts;
}
