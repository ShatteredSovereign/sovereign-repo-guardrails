/**
 * Lexical scope resolution for one source file: which declaration each identifier refers to.
 *
 * It reads only the syntax tree, not types, so it knows nothing about globals or other files. That is
 * enough to tell an imported name from a parameter, variable, type parameter or class that shadows it.
 *
 * @packageDocumentation
 */
import { declarationsOf, scopeKind } from "./declarations.js";
import { referenceMeaning } from "./references.js";
function newScope(kind, parent, conditional) {
    return { kind, parent, conditional, entries: new Map() };
}
/** The scope `node` opens, created on first sight; `outer` when it opens none. */
function scopeFor(builder, node, outer) {
    const known = builder.scopes.get(node);
    if (known)
        return known;
    const kind = scopeKind(builder.ts, node);
    if (kind === undefined)
        return outer;
    const scope = newScope(kind, outer, builder.ts.isConditionalTypeNode(node));
    builder.scopes.set(node, scope);
    return scope;
}
function targetScope(declaration, outer, inner) {
    if (declaration.placement === "outer")
        return outer;
    if (declaration.placement === "inner")
        return inner;
    let scope = outer;
    const wanted = (candidate) => (declaration.placement === "var" ? candidate.kind !== "block" : candidate.conditional);
    while (!wanted(scope) && scope.parent)
        scope = scope.parent;
    return wanted(scope) ? scope : outer; // `infer` outside any conditional type is invalid syntax; keep it local.
}
function declareName(builder, declaration, scope) {
    const name = declaration.name.text;
    if (name === "")
        return; // The parser recovers from invalid source with an empty identifier.
    const entry = scope.entries.get(name) ?? {
        binding: { name, declaration: declaration.name, moduleLevel: scope.kind === "module", isImport: declaration.isImport },
        value: false,
        type: false,
    };
    entry.value ||= declaration.value;
    entry.type ||= declaration.type;
    scope.entries.set(name, entry);
    builder.declared.set(declaration.name, entry.binding);
}
function declareIn(builder, node, outer) {
    const inner = scopeFor(builder, node, outer);
    for (const declaration of declarationsOf(builder.ts, node))
        declareName(builder, declaration, targetScope(declaration, outer, inner));
    builder.ts.forEachChild(node, (child) => { declareIn(builder, child, inner); });
}
function lookup(scope, name, meaning) {
    for (let current = scope; current; current = current.parent) {
        const entry = current.entries.get(name);
        if (entry && (meaning === "namespace" || entry[meaning]))
            return entry.binding;
    }
    return undefined;
}
function resolveIn(builder, node, outer, found) {
    const scope = builder.scopes.get(node) ?? outer;
    if (builder.ts.isIdentifier(node)) {
        const meaning = referenceMeaning(builder.ts, node);
        const binding = meaning === undefined ? undefined : lookup(scope, node.text, meaning);
        if (binding)
            found.push({ id: node, binding });
    }
    builder.ts.forEachChild(node, (child) => { resolveIn(builder, child, scope, found); });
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
export function analyseScopes(ts, source) {
    const root = newScope("module", undefined, false);
    const builder = { ts, scopes: new Map([[source, root]]), declared: new Map() };
    declareIn(builder, source, root);
    const references = [];
    resolveIn(builder, source, root, references);
    return { references, declared: builder.declared };
}
