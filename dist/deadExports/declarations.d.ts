/**
 * The names each syntax node declares, and which nodes open a scope.
 *
 * @packageDocumentation
 */
import type { BindingName, Identifier, Node } from "typescript";
import type { TypeScriptApi } from "../typescript.js";
/** What a scope can hold: the file, a function-like body (where `var` lives), or a block. */
export type ScopeKind = "module" | "function" | "block";
/**
 * Where a declared name lands, relative to the declaring node. `outer` is the scope around the node (a
 * function's name, a parameter's function, a `let`); `inner` is the scope the node opens (a function
 * expression's own name); `var` is the nearest function or module scope; `infer` is the enclosing conditional type.
 */
type Placement = "outer" | "inner" | "var" | "infer";
/** One name a node declares. */
export interface Declaration {
    name: Identifier;
    placement: Placement;
    /** Declares something in the value space. */
    value: boolean;
    /** Declares something in the type space. */
    type: boolean;
    /** An import binding, which is a use of another file's export rather than a declaration of its own. */
    isImport: boolean;
}
/** The identifiers a binding name declares; a destructuring pattern declares several. */
export declare function boundNames(ts: TypeScriptApi, name: BindingName): Identifier[];
/** The kind of scope `node` opens (the file itself is the root scope and is never asked about), or `undefined` when it opens none. */
export declare function scopeKind(ts: TypeScriptApi, node: Node): ScopeKind | undefined;
/** The names `node` itself declares (not those of its children). */
export declare function declarationsOf(ts: TypeScriptApi, node: Node): Declaration[];
export {};
