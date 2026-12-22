/**
 * Locates the TypeScript compiler API, which some commands need.
 *
 * TypeScript is an optional peer dependency: it is loaded from the project being
 * checked first, then from wherever this package is installed.
 *
 * @packageDocumentation
 */
import type * as TypeScript from "typescript";
/** The TypeScript compiler module. */
export type TypeScriptApi = typeof TypeScript;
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
export declare function loadTypeScript(roots: readonly string[], fallback?: string): TypeScriptApi;
