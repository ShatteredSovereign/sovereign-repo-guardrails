/**
 * Resolution of relative and tsconfig-aliased module specifiers to files in a known set.
 *
 * @packageDocumentation
 */

import path from "node:path";
import type { TsconfigPaths } from "./tsconfig.js";

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"] as const;

/** Output extensions that TypeScript source files are imported under (NodeNext style). */
const JS_TO_TS: Readonly<Record<string, readonly string[]>> = {
  ".js": [".ts", ".tsx"],
  ".jsx": [".tsx"],
  ".mjs": [".mts"],
  ".cjs": [".cts"],
};

function resolveCandidatePath(known: ReadonlySet<string>, base: string): string | undefined {
  const extension = path.posix.extname(base);
  const stem = base.slice(0, base.length - extension.length);
  const candidates = [
    base,
    ...(JS_TO_TS[extension] ?? []).map((replacement) => stem + replacement),
    ...SOURCE_EXTENSIONS.map((ext) => base + ext),
    ...SOURCE_EXTENSIONS.map((ext) => `${base}/index${ext}`),
  ];
  return candidates.find((candidate) => known.has(candidate));
}

function matchWildcard(pattern: string, specifier: string): string | undefined {
  const star = pattern.indexOf("*");
  if (star < 0) return undefined;
  const prefix = pattern.slice(0, star);
  const suffix = pattern.slice(star + 1);
  if (specifier.length < prefix.length + suffix.length) return undefined;
  if (!specifier.startsWith(prefix) || !specifier.endsWith(suffix)) return undefined;
  return specifier.slice(prefix.length, specifier.length - suffix.length);
}

function findMatchingTargets(paths: ReadonlyMap<string, readonly string[]>, specifier: string): string[] {
  const exact = paths.get(specifier);
  if (exact !== undefined) return [...exact];
  let bestPrefixLen = -1;
  let bestTargets: string[] = [];
  for (const [pattern, targets] of paths) {
    const captured = matchWildcard(pattern, specifier);
    if (captured === undefined) continue;
    const prefixLen = pattern.indexOf("*");
    if (prefixLen > bestPrefixLen) {
      bestPrefixLen = prefixLen;
      bestTargets = targets.map((t) => path.posix.normalize(t.replaceAll("*", captured)));
    }
  }
  return bestTargets;
}

function resolveAliased(known: ReadonlySet<string>, specifier: string, tsconfigPaths: TsconfigPaths): string | undefined {
  for (const target of findMatchingTargets(tsconfigPaths.paths, specifier)) {
    const resolved = resolveCandidatePath(known, target);
    if (resolved !== undefined) return resolved;
  }
  if (tsconfigPaths.baseUrl === undefined) return undefined;
  return resolveCandidatePath(known, path.posix.normalize(path.posix.join(tsconfigPaths.baseUrl, specifier)));
}

/**
 * Resolve a module specifier written in `from` to a file in `known`.
 *
 * Resolves relative specifiers and, when `tsconfigPaths` is provided, TypeScript
 * `compilerOptions.paths` aliases and `baseUrl` imports. Tries the path as written,
 * the TypeScript source behind a `.js` specifier, each source extension, and a directory `index` file.
 *
 * @param known - POSIX paths of every analysed file.
 * @param from - POSIX path of the importing file.
 * @param specifier - The text of the import.
 * @param tsconfigPaths - Optional `baseUrl` and `paths` from `tsconfig.json`.
 * @returns The resolved path, or `undefined` when it is not a known file.
 */
export function resolveSpecifier(
  known: ReadonlySet<string>,
  from: string,
  specifier: string,
  tsconfigPaths?: TsconfigPaths,
): string | undefined {
  if (specifier.startsWith(".")) {
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier));
    return resolveCandidatePath(known, base);
  }
  return tsconfigPaths !== undefined ? resolveAliased(known, specifier, tsconfigPaths) : undefined;
}
