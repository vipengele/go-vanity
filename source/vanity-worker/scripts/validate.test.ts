import { describe, expect, it, vi } from "vitest";
import { parseRegistry, type Registry } from "../src/registry.ts";
import { checkModules, fetchGoMod, type GoModResult, isChanged, moduleMatches, parseModulePath } from "./validate.ts";

describe("parseModulePath", () => {
  it("reads a plain module directive", () => {
    expect(parseModulePath("module go.vipengele.org/cli/core\n\ngo 1.27.2\n")).toBe("go.vipengele.org/cli/core");
  });

  it("skips leading comments and blank lines", () => {
    expect(parseModulePath("// A library.\n\n// More.\nmodule a.dev/x\n")).toBe("a.dev/x");
  });

  it("drops a trailing comment, including a deprecation notice", () => {
    expect(parseModulePath("module a.dev/x // Deprecated: use a.dev/y\n")).toBe("a.dev/x");
  });

  it("reads a quoted and a backquoted path", () => {
    expect(parseModulePath('module "a.dev/x"\n')).toBe("a.dev/x");
    expect(parseModulePath("module `a.dev/x`\n")).toBe("a.dev/x");
    expect(parseModulePath('module "a.dev/x//y" // note\n')).toBe("a.dev/x//y");
  });

  it("reads the block form", () => {
    expect(parseModulePath("module (\n\t// comment\n\ta.dev/x\n)\n")).toBe("a.dev/x");
    expect(parseModulePath("module(\na.dev/x\n)\n")).toBe("a.dev/x");
  });

  it("reads CRLF line endings", () => {
    expect(parseModulePath("// c\r\nmodule a.dev/x\r\n\r\ngo 1.25\r\n")).toBe("a.dev/x");
  });

  it("finds no module where there is none", () => {
    expect(parseModulePath("go 1.27\n")).toBeUndefined();
    expect(parseModulePath("// module a.dev/x\n")).toBeUndefined();
    expect(parseModulePath("modulex a.dev/x\n")).toBeUndefined();
    expect(parseModulePath("module (\n)\n")).toBeUndefined();
  });
});

describe("moduleMatches", () => {
  it("accepts the exact path and a major version suffix from v2", () => {
    expect(moduleMatches("h/x", "h/x")).toBe(true);
    expect(moduleMatches("h/x/v2", "h/x")).toBe(true);
    expect(moduleMatches("h/x/v12", "h/x")).toBe(true);
  });

  it("rejects anything else", () => {
    expect(moduleMatches("h/x/v1", "h/x")).toBe(false);
    expect(moduleMatches("h/x/v0", "h/x")).toBe(false);
    expect(moduleMatches("h/x/v02", "h/x")).toBe(false);
    expect(moduleMatches("h/x/sub", "h/x")).toBe(false);
    expect(moduleMatches("h/xy", "h/x")).toBe(false);
    expect(moduleMatches("h", "h/x")).toBe(false);
  });
});

const repo = "https://github.com/o/r";

function registry(modules: Record<string, { repo: string; dir?: string }>): Registry {
  return parseRegistry({ version: 1, hosts: { "go.a.dev": { account: "a", modules } } });
}

function reader(files: Record<string, GoModResult>) {
  return async (entry: { dir?: string }): Promise<GoModResult> =>
    files[entry.dir ?? ""] ?? { kind: "missing" };
}

describe("checkModules", () => {
  const head = registry({
    good: { repo, dir: "good" },
    renamed: { repo, dir: "renamed" },
    gone: { repo, dir: "gone" },
    root: { repo },
  });
  const files: Record<string, GoModResult> = {
    good: { kind: "found", text: "module go.a.dev/good\n" },
    renamed: { kind: "found", text: "module go.a.dev/other\n" },
    "": { kind: "found", text: "module go.a.dev/root/v3\n" },
  };

  it("fails every problem when there is no base", async () => {
    const report = await checkModules(head, undefined, reader(files));
    expect(report.warnings).toEqual([]);
    expect(report.errors).toEqual([
      "go.a.dev/gone (https://github.com/o/r gone): no go.mod at gone on the default branch, or the repository is not public",
      "go.a.dev/renamed (https://github.com/o/r renamed): go.mod declares module go.a.dev/other, not go.a.dev/renamed",
    ]);
  });

  it("only warns for entries the base already has unchanged", async () => {
    const base = registry({ renamed: { repo, dir: "renamed" }, gone: { repo, dir: "elsewhere" } });
    const report = await checkModules(head, base, reader(files));
    expect(report.warnings).toEqual([expect.stringContaining("go.a.dev/renamed")]);
    expect(report.errors).toEqual([expect.stringContaining("go.a.dev/gone")]);
  });

  it("reports an unreadable go.mod as a problem", async () => {
    const report = await checkModules(registry({ x: { repo } }), undefined, async () => ({
      kind: "error",
      message: "GitHub answered 503",
    }));
    expect(report.errors).toEqual(["go.a.dev/x (https://github.com/o/r): GitHub answered 503"]);
  });
});

describe("isChanged", () => {
  const base = registry({ x: { repo, dir: "x" } });
  it("tells a new or edited entry from an unchanged one", () => {
    expect(isChanged({ host: "go.a.dev", key: "x", entry: { repo, dir: "x" } }, base)).toBe(false);
    expect(isChanged({ host: "go.a.dev", key: "x", entry: { repo } }, base)).toBe(true);
    expect(isChanged({ host: "go.a.dev", key: "x", entry: { repo: `${repo}2`, dir: "x" } }, base)).toBe(true);
    expect(isChanged({ host: "go.a.dev", key: "y", entry: { repo } }, base)).toBe(true);
    expect(isChanged({ host: "go.b.dev", key: "x", entry: { repo, dir: "x" } }, base)).toBe(true);
  });
});

describe("fetchGoMod", () => {
  it("reads the file at the directory through the contents API with the token", async () => {
    const fetchImpl = vi.fn(async () => new Response("module go.a.dev/x\n"));
    const result = await fetchGoMod({ repo, dir: "source/x" }, "t0ken", fetchImpl, 0);
    expect(result).toEqual({ kind: "found", text: "module go.a.dev/x\n" });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://api.github.com/repos/o/r/contents/source/x/go.mod",
      expect.objectContaining({ headers: expect.objectContaining({ authorization: "Bearer t0ken" }) }),
    );
  });

  it("reads the root go.mod when there is no directory, without a token", async () => {
    const fetchImpl = vi.fn(async () => new Response("module x\n"));
    await fetchGoMod({ repo }, undefined, fetchImpl, 0);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.github.com/repos/o/r/contents/go.mod");
    expect(init.headers).not.toHaveProperty("authorization");
  });

  it("answers missing for a 404 without retrying", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 404 }));
    expect(await fetchGoMod({ repo }, undefined, fetchImpl, 0)).toEqual({ kind: "missing" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("retries a server error and a network failure, then succeeds", async () => {
    const fetchImpl = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(new Response("", { status: 502 }))
      .mockRejectedValueOnce(new Error("reset"))
      .mockResolvedValueOnce(new Response("module x\n"));
    expect(await fetchGoMod({ repo }, undefined, fetchImpl, 0)).toEqual({ kind: "found", text: "module x\n" });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("gives up after three attempts", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 429 }));
    const result = await fetchGoMod({ repo }, undefined, fetchImpl, 0);
    expect(result).toEqual({ kind: "error", message: expect.stringContaining("429") });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("does not retry another client error", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 403 }));
    expect((await fetchGoMod({ repo }, undefined, fetchImpl, 0)).kind).toBe("error");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
