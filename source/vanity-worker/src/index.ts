import type { Hosts, ModuleEntry } from "./registry.ts";
import { resolve } from "./resolve.ts";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * The `go-import` content for a module: `<prefix> git <repo>`, followed by the
 * module's directory in the repository when it has one. The four-field form is
 * read by Go 1.25 and later; a module at the repository root needs only three.
 */
export function goImportContent(prefix: string, entry: ModuleEntry): string {
  const fields = [prefix, "git", entry.repo];
  if (entry.dir !== undefined) {
    fields.push(entry.dir);
  }
  return fields.join(" ");
}

/** The page the Go command reads for a module whose import prefix is `prefix`. */
function goImportPage(prefix: string, entry: ModuleEntry): string {
  const importPath = escapeHtml(prefix);
  const content = escapeHtml(goImportContent(prefix, entry));
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="go-import" content="${content}">
<title>${importPath}</title>
</head>
<body>${importPath}</body>
</html>
`;
}

/**
 * Returns the Worker's handler, answering from `hosts`: the hosts this
 * deployment serves, compiled into it at build time. The host is the request's
 * hostname and the module path is the URL path without its leading slash.
 *
 * A request without `go-get=1` is a person following an import path and is
 * redirected to its pkg.go.dev page, on any host. A go-get request is answered
 * with the `go-import` page of the module whose key is the longest prefix of
 * the path, and 404 when the host is not served here or no key matches.
 */
export function createHandler(hosts: Hosts) {
  return {
    async fetch(request: Request): Promise<Response> {
      const url = new URL(request.url);
      const host = url.hostname.toLowerCase();
      const requestPath = url.pathname.replace(/^\/+/, "");

      if (url.searchParams.get("go-get") !== "1") {
        const path = requestPath.replace(/\/+$/, "");
        const target = new URL(
          path === "" ? `https://pkg.go.dev/${host}` : `https://pkg.go.dev/${host}/${path}`,
        );
        return Response.redirect(target.toString(), 302);
      }

      const modules = Object.hasOwn(hosts, host) ? hosts[host] : undefined;
      const key = modules === undefined ? undefined : resolve(modules, requestPath);
      const entry = key === undefined ? undefined : modules?.[key];
      if (key === undefined || entry === undefined) {
        return new Response("Not Found\n", { status: 404 });
      }
      return new Response(goImportPage(`${host}/${key}`, entry), {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    },
  } satisfies ExportedHandler;
}
