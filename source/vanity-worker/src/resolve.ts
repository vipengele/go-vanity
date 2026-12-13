/**
 * Returns the module key that answers for a request path: the longest key of
 * `modules` equal to the path or to a leading run of its `/`-separated
 * segments. `cli/core` answers for `cli/core` and `cli/core/internal/x`, never
 * for `cli/corex`. A grouping directory or unknown path yields `undefined`.
 *
 * `requestPath` is the URL path without its leading slash. Leading and trailing
 * slashes are ignored, and an empty segment anywhere makes the path match no
 * module.
 */
export function resolve(
  modules: Readonly<Record<string, unknown>>,
  requestPath: string,
): string | undefined {
  const path = requestPath.replace(/^\/+/, "").replace(/\/+$/, "");
  if (path === "" || path.split("/").some((segment) => segment === "")) {
    return undefined;
  }

  // The keys, longest first: the first that answers for the path is the
  // longest. The work grows with the registry, which is fixed at build time,
  // and once with the path's length, never with how deep the request nests.
  return Object.keys(modules)
    .sort((a, b) => b.length - a.length)
    .find((module) => path === module || path.startsWith(`${module}/`));
}
