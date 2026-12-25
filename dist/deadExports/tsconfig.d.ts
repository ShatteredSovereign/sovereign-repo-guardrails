/**
 * Zero-dependency `tsconfig.json` reader for `baseUrl` and `paths` alias resolution.
 *
 * Handles JSONC (line/block comments and trailing commas) and relative `extends` chains
 * with cycle detection, depth limits, size bounds, and root containment.
 *
 * @packageDocumentation
 */
/** Resolved `baseUrl` and `paths` mappings from a project's `tsconfig.json`. */
export interface TsconfigPaths {
    /** POSIX path relative to the repository root, if `compilerOptions.baseUrl` is configured. */
    readonly baseUrl?: string;
    /** Map of alias pattern to target paths (POSIX relative to the repository root). */
    readonly paths: ReadonlyMap<string, readonly string[]>;
}
/**
 * Parse a JSONC string (JSON with comments and trailing commas).
 *
 * @param text - Raw JSONC text.
 */
export declare function parseJsonc(text: string): unknown;
/**
 * Load `baseUrl` and `paths` from `tsconfig.json` (and any relative `extends` chain) under `root`.
 * Returns `undefined` when `tsconfig.json` is absent or declares neither `baseUrl` nor `paths`.
 *
 * @param root - Project root directory.
 * @param configName - Config filename relative to `root` (default `"tsconfig.json"`).
 */
export declare function loadTsconfigPaths(root: string, configName?: string): TsconfigPaths | undefined;
