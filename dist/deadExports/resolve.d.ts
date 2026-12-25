/**
 * Resolution of relative and tsconfig-aliased module specifiers to files in a known set.
 *
 * @packageDocumentation
 */
import type { TsconfigPaths } from "./tsconfig.js";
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
export declare function resolveSpecifier(known: ReadonlySet<string>, from: string, specifier: string, tsconfigPaths?: TsconfigPaths): string | undefined;
