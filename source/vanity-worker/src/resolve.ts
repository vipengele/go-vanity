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

  // The path's leading runs of segments, longest first: the first that is a
  // key is the longest key answering for the path.
  const segments = path.split("/");
  while (segments.length > 0) {
    const candidate = segments.join("/");
    if (Object.hasOwn(modules, candidate)) {
      return candidate;
    }
    segments.pop();
  }
  return undefined;
}
