/**
 * Locates the TypeScript compiler API, which some commands need.
 *
 * TypeScript is an optional peer dependency: it is loaded from the project being
 * checked first, then from wherever this package is installed.
 *
 * @packageDocumentation
 */

import { createRequire } from "node:module";
import path from "node:path";
import type * as TypeScript from "typescript";

/** The TypeScript compiler module. */
export type TypeScriptApi = typeof TypeScript;

/** Install advice shared by every "TypeScript is missing or unusable" error. */
const INSTALL_ADVICE =
  'Install TypeScript 5 or 6 in the project with "npm install --save-dev typescript@6". TypeScript 7 does not ship the JavaScript compiler API these commands use.';

/** True when `candidate` exposes the classic compiler API (TypeScript 5 and 6 do; 7 does not). */
function hasCompilerApi(candidate: unknown): candidate is TypeScriptApi {
  const api = candidate as Partial<TypeScriptApi> | null;
  return typeof api?.createSourceFile === "function" && typeof api.ScriptTarget === "object";
}

/**
 * Load the TypeScript compiler API.
 *
 * A copy that cannot be resolved, or that lacks the classic compiler API, is
 * passed over in favour of the next location.
 *
 * @param roots - Project roots to try, in order, before this package's own location.
 * @param fallback - Where to resolve from last. Default: this package's location.
 * @throws {Error} When no usable TypeScript is found, naming any unusable version that was, with install instructions.
 */
export function loadTypeScript(
  roots: readonly string[],
  fallback: string = import.meta.url,
): TypeScriptApi {
  const bases = [...roots.map((root) => path.join(path.resolve(root), "package.json")), fallback];
  const unusable = new Set<string>();
  for (const base of bases) {
    let candidate: unknown;
    try {
      candidate = createRequire(base)("typescript");
    } catch {
      continue; // Not resolvable from this location; try the next one.
    }
    if (hasCompilerApi(candidate)) return candidate;
    const version = (candidate as { version?: unknown } | null)?.version;
    unusable.add(typeof version === "string" ? version : "unknown version");
  }
  if (unusable.size > 0) {
    throw new Error(`This command needs the TypeScript compiler API, but found TypeScript ${[...unusable].join(", ")}. ${INSTALL_ADVICE}`);
  }
  throw new Error(`This command needs TypeScript. ${INSTALL_ADVICE}`);
}
