import bundled from "virtual:registry";
import { createHandler } from "./index.ts";

/**
 * The deployed entry. `virtual:registry` is the registry filtered to the
 * account being deployed, written by scripts/build.ts and bound by the
 * generated wrangler configuration's alias.
 */
export default createHandler(bundled);
