/// <reference types="node" />
// The registry file as the build and the checks read it: configuration/registry.yaml,
// validated against configuration/registry.schema.json and then by parseRegistry.
// Runs in Node from CI and from a developer's shell, never in the Worker.
// biome-ignore lint/correctness/noNodejsModules: the registry file is read in Node from CI and a shell, never in the Worker
import { readFileSync } from "node:fs";
// biome-ignore lint/correctness/noNodejsModules: the registry file is read in Node from CI and a shell, never in the Worker
import { dirname, join } from "node:path";
// biome-ignore lint/correctness/noNodejsModules: the registry file is read in Node from CI and a shell, never in the Worker
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import { parse } from "yaml";
import { parseRegistry, type Registry, RegistryError } from "../src/registry.ts";

/** The repository root: two directories above source/vanity-worker. */
export const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const registryPath = join(repositoryRoot, "configuration", "registry.yaml");
export const schemaPath = join(repositoryRoot, "configuration", "registry.schema.json");

/**
 * Validates registry YAML text against the schema and parseRegistry and returns
 * the registry. Throws RegistryError naming every problem found.
 */
export function loadRegistryText(text: string, schema: object = readSchema()): Registry {
  let document: unknown;
  try {
    document = parse(text, { uniqueKeys: true });
  } catch (err) {
    throw new RegistryError([`registry: is not valid YAML: ${err instanceof Error ? err.message : String(err)}`]);
  }
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  const validate = ajv.compile(schema);
  if (!validate(document)) {
    throw new RegistryError(
      (validate.errors ?? []).map(
        (e) => `schema: ${e.instancePath === "" ? "/" : e.instancePath} ${e.message ?? "is invalid"}${e.params && "propertyName" in e.params ? ` (${String(e.params.propertyName)})` : ""}`,
      ),
    );
  }
  return parseRegistry(document);
}

export function readSchema(): object {
  return JSON.parse(readFileSync(schemaPath, "utf8")) as object;
}

/** Reads and validates configuration/registry.yaml. */
export function loadRegistry(): Registry {
  return loadRegistryText(readFileSync(registryPath, "utf8"));
}
