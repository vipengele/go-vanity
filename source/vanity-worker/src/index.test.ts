import { describe, expect, it } from "vitest";
import { createHandler, goImportContent } from "./index.ts";
import type { Hosts } from "./registry.ts";

const HOSTS: Hosts = {
  "go.vipengele.org": {
    "cli/core": { repo: "https://github.com/vipengele/go", dir: "source/cli/core" },
    "cli/spec": { repo: "https://github.com/vipengele/go", dir: "source/cli/spec" },
    update: { repo: "https://github.com/vipengele/go", dir: "source/update" },
    daemon: { repo: "https://github.com/vipengele/go", dir: "source/daemon" },
    "daemon/telemetry": { repo: "https://github.com/vipengele/go", dir: "source/daemon/telemetry" },
  },
  "go.example.dev": {
    rooted: { repo: "https://github.com/example/rooted" },
  },
};

function getFrom(hosts: Hosts, url: string): Promise<Response> {
  return createHandler(hosts).fetch(new Request(url));
}

function get(path: string, host = "go.vipengele.org"): Promise<Response> {
  return getFrom(HOSTS, `https://${host}${path}`);
}

describe("worker", () => {
  it("answers a go-get request for a module with its go-import page", async () => {
    const res = await get("/cli/core?go-get=1");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await res.text()).toContain(
      '<meta name="go-import" content="go.vipengele.org/cli/core git https://github.com/vipengele/go source/cli/core">',
    );
  });

  it("answers a go-get request for a module nested in another with the nested module's page", async () => {
    for (const path of ["/daemon/telemetry?go-get=1", "/daemon/telemetry/internal/x?go-get=1"]) {
      const res = await get(path);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain(
        'content="go.vipengele.org/daemon/telemetry git https://github.com/vipengele/go source/daemon/telemetry"',
      );
    }
    const outer = await get("/daemon/service?go-get=1");
    expect(await outer.text()).toContain('content="go.vipengele.org/daemon git https://github.com/vipengele/go source/daemon"');
  });

  it("answers a go-get request for a sub-package with the module's page", async () => {
    const res = await get("/cli/core/internal/x?go-get=1");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(
      'content="go.vipengele.org/cli/core git https://github.com/vipengele/go source/cli/core"',
    );
  });

  it("answers a major-version path with the page of the module it extends", async () => {
    const res = await get("/cli/core/v2?go-get=1");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('content="go.vipengele.org/cli/core git ');
  });

  it("answers a go-get request with a trailing slash", async () => {
    expect((await get("/update/?go-get=1")).status).toBe(200);
  });

  it("answers each host from its own modules", async () => {
    const res = await get("/rooted/pkg?go-get=1", "go.example.dev");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('content="go.example.dev/rooted git https://github.com/example/rooted"');
    expect((await get("/cli/core?go-get=1", "go.example.dev")).status).toBe(404);
    expect((await get("/rooted?go-get=1")).status).toBe(404);
  });

  it("emits the three-field tag for a module at the repository root", async () => {
    const body = await (await get("/rooted?go-get=1", "go.example.dev")).text();
    expect(body).toContain('<meta name="go-import" content="go.example.dev/rooted git https://github.com/example/rooted">');
  });

  it("matches the host case-insensitively", async () => {
    expect((await get("/cli/core?go-get=1", "GO.VIPENGELE.ORG")).status).toBe(200);
  });

  it("answers 404 for a host it does not serve", async () => {
    const res = await get("/cli/core?go-get=1", "go.unknown.dev");
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not Found\n");
  });

  it("answers 404 for a host named like an inherited object property", async () => {
    expect((await get("/x?go-get=1", "constructor.dev")).status).toBe(404);
  });

  it("answers 404 for a grouping directory", async () => {
    expect((await get("/cli?go-get=1")).status).toBe(404);
  });

  it("answers 404 for an unknown module", async () => {
    expect((await get("/nope?go-get=1")).status).toBe(404);
  });

  it("answers 404 for a go-get request for the root path", async () => {
    expect((await get("/?go-get=1")).status).toBe(404);
  });

  it("does not match a module on a partial segment", async () => {
    expect((await get("/cli/corex?go-get=1")).status).toBe(404);
  });

  it("answers 404 for a hostile path", async () => {
    expect((await get("/%3Cscript%3E?go-get=1")).status).toBe(404);
  });

  it("redirects the root path to the host on pkg.go.dev", async () => {
    const res = await get("/");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://pkg.go.dev/go.vipengele.org");
  });

  it("redirects a request without go-get to pkg.go.dev", async () => {
    const res = await get("/cli/core/x");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://pkg.go.dev/go.vipengele.org/cli/core/x");
  });

  it("redirects a request without go-get on a host it does not serve", async () => {
    const res = await get("/x", "go.unknown.dev");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://pkg.go.dev/go.unknown.dev/x");
  });

  it("drops the trailing slash from the pkg.go.dev redirect", async () => {
    const res = await get("/cli/core/");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://pkg.go.dev/go.vipengele.org/cli/core");
  });

  it("redirects when go-get is not 1", async () => {
    expect((await get("/cli/core?go-get=0")).status).toBe(302);
  });

  it("escapes HTML-significant characters of the module name", async () => {
    const res = await getFrom(
      { "go.vipengele.org": { "a&b'c": { repo: "https://github.com/vipengele/go", dir: "source/a&b'c" } } },
      "https://go.vipengele.org/a&b'c?go-get=1",
    );
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain(
      'content="go.vipengele.org/a&amp;b&#39;c git https://github.com/vipengele/go source/a&amp;b&#39;c"',
    );
    expect(body).toContain("<title>go.vipengele.org/a&amp;b&#39;c</title>");
    expect(body).not.toContain("a&b'c");
  });
});

describe("goImportContent", () => {
  it("names the directory as the fourth field when the module has one", () => {
    expect(goImportContent("h/m", { repo: "https://github.com/o/r", dir: "source/m" })).toBe(
      "h/m git https://github.com/o/r source/m",
    );
  });

  it("has three fields for a module at the repository root", () => {
    expect(goImportContent("h/m", { repo: "https://github.com/o/r" })).toBe("h/m git https://github.com/o/r");
  });
});
