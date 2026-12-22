/**
 * Tells identifiers that refer to a binding from identifiers that only name something.
 *
 * @packageDocumentation
 */
import type { Identifier } from "typescript";
import type { TypeScriptApi } from "../typescript.js";
/**
 * Which declarations an identifier can refer to. `value` and `type` look only in that space,
 * as a type reference or a call does; `namespace` accepts either, as the left side of `a.b`
 * and an `export { a }` list do.
 */
export type Meaning = "value" | "type" | "namespace";
/**
 * Whether `id` refers to a binding, and in which space.
 *
 * @returns `undefined` when the identifier only names something: a declaration, a property key or member
 *   name, a label, the imported side of `import { a as b }`, an intrinsic JSX tag, the exported side of an
 *   export list, or a name inside an `import("…").A.B` type.
 */
export declare function referenceMeaning(ts: TypeScriptApi, id: Identifier): Meaning | undefined;
