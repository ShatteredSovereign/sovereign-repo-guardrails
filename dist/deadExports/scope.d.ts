/**
 * Lexical scope resolution for one source file: which declaration each identifier refers to.
 *
 * It reads only the syntax tree, not types, so it knows nothing about globals or other files. That is
 * enough to tell an imported name from a parameter, variable, type parameter or class that shadows it.
 *
 * @packageDocumentation
 */
import type { Identifier, SourceFile } from "typescript";
import type { TypeScriptApi } from "../typescript.js";
/** A name declared in the file. Value and type declarations of one name in one scope share a binding. */
export interface Binding {
    readonly name: string;
    /** The first identifier that declared it. */
    readonly declaration: Identifier;
    /** Declared directly in the file's top-level scope. */
    readonly moduleLevel: boolean;
    /** An import binding (`import a`, `import { a }`, `import * as a`, `import a = require()`). */
    readonly isImport: boolean;
}
/** An identifier that refers to a binding declared in the same file. */
export interface Reference {
    id: Identifier;
    binding: Binding;
}
/** The scopes of one file, resolved. */
export interface FileScopes {
    /** Every reference that resolves to a binding in the file, in source order. Globals and unknown names are absent. */
    references: readonly Reference[];
    /** The binding each declaring identifier introduces. */
    declared: ReadonlyMap<Identifier, Binding>;
}
/**
 * Resolve every identifier in `source` to the declaration it refers to.
 *
 * Handles function, block, catch, class, enum, namespace, conditional-type and mapped-type scopes; `var`
 * hoisting to the function; `let`, `const`, class and function declarations in the block; type parameters
 * and `infer`; and the separate value and type spaces (a parameter named `T` does not hide a type `T`).
 *
 * @param ts - The TypeScript compiler API.
 * @param source - A parsed file with parent pointers set.
 */
export declare function analyseScopes(ts: TypeScriptApi, source: SourceFile): FileScopes;
