import { describe, expect, it } from "vitest";
import { RegistryError } from "../src/registry.ts";
import { loadRegistry, loadRegistryText } from "./registry-file.ts";

function rejects(text: string): readonly string[] {
  try {
    loadRegistryText(text);
  } catch (err) {
    if (err instanceof RegistryError) {
      return err.problems;
    }
    throw err;
  }
  throw new Error("expected the registry to be rejected");
}

describe("the registry file", () => {
  it("is valid as committed", () => {
    const registry = loadRegistry();
    expect(Object.keys(registry.hosts).length).toBeGreaterThan(0);
  });

  it("is rejected by the schema for an unknown field", () => {
    expect(
      rejects(`version: 1
hosts:
  go.a.dev:
    account: a
    modules:
      x:
        repo: https://github.com/o/r
        branch: main
`)[0],
    ).toMatch(/^schema: \/hosts\/go\.a\.dev\/modules\/x /);
  });

  it("is rejected by the schema for a repository outside GitHub", () => {
    expect(
      rejects(`version: 1
hosts:
  go.a.dev:
    account: a
    modules:
      x:
        repo: https://gitlab.com/o/r
`),
    ).toEqual([expect.stringContaining("/hosts/go.a.dev/modules/x/repo")]);
  });

  it("is rejected by the schema for a dot segment in a directory", () => {
    expect(
      rejects(`version: 1
hosts:
  go.a.dev:
    account: a
    modules:
      x:
        repo: https://github.com/o/r
        dir: source/../x
`),
    ).toEqual([expect.stringContaining("/hosts/go.a.dev/modules/x/dir")]);
  });

  it("accepts a key nested inside another", () => {
    const registry = loadRegistryText(`version: 1
hosts:
  go.a.dev:
    account: a
    modules:
      x:
        repo: https://github.com/o/r
        dir: source/x
      x/y:
        repo: https://github.com/o/r
        dir: source/x/y
`);
    expect(Object.keys(registry.hosts["go.a.dev"]?.modules ?? {})).toEqual(["x", "x/y"]);
  });

  it("is rejected for a duplicate key", () => {
    expect(
      rejects(`version: 1
hosts:
  go.a.dev:
    account: a
    modules:
      x:
        repo: https://github.com/o/r
      x:
        repo: https://github.com/o/s
`)[0],
    ).toMatch(/not valid YAML/);
  });

  it("is rejected when it is not YAML", () => {
    expect(rejects("hosts: [")[0]).toMatch(/not valid YAML/);
  });
});
