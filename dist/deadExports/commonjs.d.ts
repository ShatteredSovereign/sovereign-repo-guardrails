/**
 * CommonJS export declaration extraction (`module.exports = ...` and `exports.foo = ...`).
 *
 * @packageDocumentation
 */
import type { Identifier, Node } from "typescript";
import type { TypeScriptApi } from "../typescript.js";
/** One CommonJS export extracted from a top-level assignment statement. */
export interface CommonJsExport {
    /** Exported property name, or `"default"` for `module.exports = expr`. */
    readonly name: string;
    /** Local identifier name behind the export. */
    readonly local: string;
    /** AST node used to compute the 1-based declaration line. */
    readonly node: Node;
    /** Identifier reference on the RHS that is part of the export list (not an own-file use). */
    readonly exportRef?: Identifier;
}
/**
 * Extract CommonJS exports from a top-level `module.exports = ...` or `exports.foo = ...` assignment.
 *
 * @param ts - TypeScript compiler API.
 * @param node - Candidate AST node.
 */
export declare function extractCommonJsExports(ts: TypeScriptApi, node: Node): CommonJsExport[];
/**
 * Apply {@link extractCommonJsExports} to `node`, invoking `onExport` for each discovered export.
 *
 * @param ts - TypeScript compiler API.
 * @param node - Candidate AST node.
 * @param onExport - Callback receiving each CommonJS export.
 */
export declare function visitCommonJsExports(ts: TypeScriptApi, node: Node, refs: Map<Identifier, string>, onExport: (entry: CommonJsExport) => void): void;
/** Return the exported name when `id` sits in an ESM export specifier or CommonJS export assignment. */
export declare function exposedExportName(ts: TypeScriptApi, id: Identifier, cjsRefs: ReadonlyMap<Identifier, string>): string | undefined;
