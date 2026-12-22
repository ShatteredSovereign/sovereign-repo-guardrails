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
/**
 * Skip the wrappers around a value that do not change which value it is: `await`, parentheses,
 * `!`, `as`, `satisfies` and angle-bracket assertions.
 */
export declare function unwrap(ts: TypeScriptApi, node: Node): Node;
/**
 * What using `used`, an expression whose value is a module, takes from it.
 *
 * Reading one property (`m.a`, `m["a"]`, a qualified type name `m.A`) or destructuring (`const { a } = m`,
 * `({ a } = m)`) takes those names. Binding it to a plain name makes that name an alias, and returning it makes
 * the function's calls stand for the module. Anything else,
 * such as passing it on, spreading it, returning it, `Object.keys(m)`, a computed key or `typeof m`,
 * takes everything.
 *
 * @param ts - The TypeScript compiler API.
 * @param used - The expression, already stripped of wrappers by {@link unwrap}.
 */
export declare function describeUse(ts: TypeScriptApi, used: Node): ModuleUse;
