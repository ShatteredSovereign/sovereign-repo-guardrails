/**
 * Reads how the value of a loaded module is consumed: which of its exports that uses.
 *
 * @packageDocumentation
 */
import type { Identifier, Node, SignatureDeclaration } from "typescript";
import type { TypeScriptApi } from "../typescript.js";
/** `*` in a list of names: the use cannot be narrowed, so every export counts as used. */
export declare const ALL = "*";
/** The result of {@link describeUse}. */
export type ModuleUse = 
/** The module is bound to this new name; its uses are the uses of that name. */
{
    alias: Identifier;
}
/** The module is the return value of this function; its uses are the uses of the function's calls. */
 | {
    returnedFrom: SignatureDeclaration;
}
/** These exports are used (`*` for all of them). */
 | {
    names: readonly string[];
};
/** Strip transparent TypeScript/JS expression wrappers (parens, await, casts, non-null) around a node. */
export declare function unwrap(ts: TypeScriptApi, node: Node): Node;
/** Classify how a module value is consumed at its parent AST node. */
export declare function describeUse(ts: TypeScriptApi, used: Node): ModuleUse;
