/// <reference types="node" />
// Prints the accounts configuration/registry.yaml names, as a JSON array: the
// accounts a build or a deploy runs for, one job each.
// biome-ignore lint/correctness/noNodejsModules: the account list is printed in Node from CI, never in the Worker
import process from "node:process";
import { accounts } from "../src/registry.ts";
import { loadRegistry } from "./registry-file.ts";

try {
  console.log(JSON.stringify(accounts(loadRegistry())));
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
}
