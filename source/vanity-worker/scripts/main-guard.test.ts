// biome-ignore lint/correctness/noNodejsModules: the test runs scripts as subprocesses in Node, never in the Worker
import { spawnSync } from "node:child_process";
// biome-ignore lint/correctness/noNodejsModules: the test runs in Node, never in the Worker
import { dirname, join } from "node:path";
// biome-ignore lint/correctness/noNodejsModules: the test runs in Node, never in the Worker
import process from "node:process";
// biome-ignore lint/correctness/noNodejsModules: the test runs in Node, never in the Worker
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

// Computed here rather than imported from build.ts: a static import would evaluate build.ts
// before the import test's spies exist, and that test would then check nothing for it.
const workerRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

function run(script: string, args: string[], env: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, ["--experimental-strip-types", `scripts/${script}`, ...args], {
    cwd: workerRoot,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe("running a script directly", () => {
  it("build.ts reports its usage and exits 2 without an account", () => {
    const result = run("build.ts", []);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("usage: build.ts <account> [--deploy]");
  });

  it("domains.ts refuses an account the registry does not name and exits 1", () => {
    const result = run("domains.ts", ["nobody", "check"], {
      CLOUDFLARE_API_TOKEN: "dummy",
      CLOUDFLARE_ACCOUNT_ID: "dummy",
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('names account "nobody"');
  });

  it("validate.ts --offline prints its summary and exits 0", () => {
    const result = run("validate.ts", ["--offline"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/^configuration\/registry\.yaml: \d+ hosts, \d+ modules, valid$/m);
  });

  it("validate.ts reports its usage and exits 2 for --base without a ref", () => {
    const result = run("validate.ts", ["--base"]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("usage: validate.ts [--offline] [--base <git-ref>]");
  });
});

describe("importing a script", () => {
  it("does not run its main", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const before = process.exitCode;
    try {
      vi.resetModules();
      await import("./build.ts");
      await import("./domains.ts");
      await import("./validate.ts");
      expect(error).not.toHaveBeenCalled();
      expect(log).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(before);
    } finally {
      error.mockRestore();
      log.mockRestore();
    }
  });
});
