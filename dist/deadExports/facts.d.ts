/**
 * Extracts, from one source file, what it exports and what it references in other files.
 *
 * @packageDocumentation
 */
import type { TypeScriptApi } from "../typescript.js";
/** A name a file exports, declared in that file. */
export interface ExportedName {
    /** The exported name, or `default`. */
    name: string;
    /** The name of the local binding behind it (differs from `name` for `export { a as b }`). */
    local: string;
    /** 1-based line of the declaration. */
    line: number;
}
/** A use of another file's export. `name` is `*` when any export may be used. */
interface FileReference {
    /** Resolved path of the file being used. */
    target: string;
    /** The export used, `default`, or `*`. */
    name: string;
}
/** One named re-export. */
interface NamedReexport {
    /** The name this file exposes. */
    exposed: string;
    /** Resolved path of the file the name comes from. */
    target: string;
    /** The name in the target file. */
    source: string;
}
/** Everything {@link extractFacts} learns about one file. */
export interface FileFacts {
    /** Names declared and exported here. Re-exports are references, not declarations. */
    exports: ExportedName[];
    /** Uses of other files' exports. */
    references: FileReference[];
    /**
     * Resolved paths of the files this file re-exports with `export * from`. Not a use of
     * anything by itself: a name counts as used only when something imports it from this file.
     */
    starReexports: string[];
    /**
     * Named re-exports: `export { a } from "./x"`, `export { a as b } from "./x"`, and the same through
     * an import (`import { a } from "./x"; export { a }`). The name this file exposes, the file it comes
     * from, and that file's name for it. A re-export is not a use by itself; it is followed to whatever
     * imports the exposed name.
     */
    namedReexports: NamedReexport[];
    /** String literals passed as the first argument of a configured command-registering call, such as `registerCommand("name", …)`. */
    commandNames: string[];
    /**
     * How many times each name is used inside this file: references that resolve to the file's own
     * top-level declaration of it, not counting its declaration, its export list, or a local that shadows it.
     */
    ownUses: Map<string, number>;
}
/** Resolves a module specifier written in the file being analysed. */
type Resolver = (specifier: string) => string | undefined;
/**
 * Parse a file and collect its export and reference facts.
 *
 * Names are resolved through lexical scopes, so a parameter, variable, type parameter or class that
 * shadows an import is not a use of it, and an import counts only where its name is read. A module
 * bound to a name (`import * as ns`, `const ns = require(...)`, `import ns = require(...)`, or an alias
 * of one) is credited with just the exports read through it: `ns.a`, `ns["a"]`, `ns.A` in a type, or
 * `const { a } = ns`. A use that cannot be narrowed (passed on, spread, a computed key, `typeof ns`)
 * counts every export.
 *
 * @param input - Compiler API, file path/text, specifier resolver, and command-registration names.
 */
export interface ExtractFactsInput {
    readonly ts: TypeScriptApi;
    readonly filePath: string;
    readonly text: string;
    readonly resolve: Resolver;
    readonly commandCalls: ReadonlySet<string>;
}
/** Extract exports, references, and re-exports from a single TypeScript/JavaScript source file. */
export declare function extractFacts({ ts, filePath: file, text, resolve, commandCalls }: ExtractFactsInput): FileFacts;
export {};
