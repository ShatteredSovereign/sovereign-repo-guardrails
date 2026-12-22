/**
 * Extracts, from one source file, what it exports and what it references in other files.
 *
 * @packageDocumentation
 */
import path from "node:path";
import { boundNames } from "./declarations.js";
import { ALL, describeUse, unwrap } from "./moduleUse.js";
import { analyseScopes } from "./scope.js";
function scriptKind(ts, file) {
    const extension = path.posix.extname(file);
    if (extension === ".tsx")
        return ts.ScriptKind.TSX;
    if (extension === ".jsx")
        return ts.ScriptKind.JSX;
    return undefined;
}
function addReference(ctx, target, name) {
    if (target !== undefined)
        ctx.facts.references.push({ target, name });
}
function addExport(ctx, name, local, node) {
    const line = ctx.source.getLineAndCharacterOfPosition(node.getStart(ctx.source)).line + 1;
    ctx.facts.exports.push({ name, local, line });
}
function hasModifier(ctx, node, wanted) {
    const { ts } = ctx;
    return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === wanted);
}
function isNamedDeclaration(ctx, node) {
    const { ts } = ctx;
    return (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) ||
        ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node));
}
/** Record the names an `export`-modified declaration exports. */
function collectDeclaredExports(ctx, node) {
    const { ts } = ctx;
    // Only a top-level declaration is an export of the file. An `export` inside a namespace body (or an ambient
    // `declare module` block) names a member of that namespace, reached as `NS.member`, never the file's own export.
    if (!hasModifier(ctx, node, ts.SyntaxKind.ExportKeyword) || !ts.isSourceFile(node.parent))
        return;
    if (hasModifier(ctx, node, ts.SyntaxKind.DefaultKeyword)) {
        addExport(ctx, "default", "default", node);
    }
    else if (ts.isVariableStatement(node)) {
        for (const declaration of node.declarationList.declarations) {
            for (const id of boundNames(ts, declaration.name))
                addExport(ctx, id.text, id.text, id);
        }
    }
    else if (isNamedDeclaration(ctx, node)) {
        // For invalid source such as `export function () {}` the parser recovers with an empty
        // identifier; an export with no name is not an export, so it is not recorded.
        const id = node.name;
        if (id?.text)
            addExport(ctx, id.text, id.text, id);
    }
}
/** Bind the local name of an import to what it stands for. An import is a use only where the name is read. */
function bindImport(ctx, name, target, member) {
    const binding = ctx.scopes.declared.get(name);
    if (binding)
        ctx.modules.set(binding, member === undefined ? { target } : { target, member });
}
function collectImport(ctx, node) {
    const { ts } = ctx;
    if (!ts.isStringLiteral(node.moduleSpecifier) || !node.importClause)
        return; // `import "./x"` uses no export.
    const target = ctx.resolve(node.moduleSpecifier.text);
    if (target === undefined)
        return;
    const clause = node.importClause;
    if (clause.name)
        bindImport(ctx, clause.name, target, "default");
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings))
        bindImport(ctx, bindings.name, target, undefined);
    else if (bindings) {
        for (const element of bindings.elements)
            bindImport(ctx, element.name, target, (element.propertyName ?? element.name).text);
    }
}
/** `import lib = require("./x")` binds the whole module. */
function collectImportEquals(ctx, node) {
    const { ts } = ctx;
    if (!ts.isImportEqualsDeclaration(node) || !ts.isExternalModuleReference(node.moduleReference))
        return;
    const specifier = node.moduleReference.expression;
    const target = ts.isStringLiteral(specifier) ? ctx.resolve(specifier.text) : undefined;
    if (target !== undefined)
        bindImport(ctx, node.name, target, undefined);
}
/** The names in `export { a as b }`; empty for `export * from`. */
function listedNames(ctx, node) {
    const clause = node.exportClause;
    return clause && ctx.ts.isNamedExports(clause) ? clause.elements : [];
}
/**
 * `export * from "./x"` is recorded as a star re-export, to be followed to a real importer;
 * `export * as ns from "./x"` exposes the module as one value, so everything in it counts as used.
 */
function collectWholeModuleReexport(ctx, node, target) {
    if (!node.exportClause && target !== undefined)
        ctx.facts.starReexports.push(target);
    else if (node.exportClause && ctx.ts.isNamespaceExport(node.exportClause))
        addReference(ctx, target, ALL);
}
function collectExportDeclaration(ctx, node) {
    const { ts } = ctx;
    if (ts.isExportAssignment(node)) {
        addExport(ctx, "default", "default", node);
    }
    else if (ts.isExportDeclaration(node)) {
        const names = listedNames(ctx, node);
        if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
            const target = ctx.resolve(node.moduleSpecifier.text);
            collectWholeModuleReexport(ctx, node, target);
            for (const element of names) {
                if (target !== undefined) {
                    ctx.facts.namedReexports.push({ exposed: element.name.text, target, source: (element.propertyName ?? element.name).text });
                }
            }
        }
        else {
            for (const element of names)
                addExport(ctx, element.name.text, (element.propertyName ?? element.name).text, element.name);
        }
    }
}
/** The module a `require("./x")` or `import("./x")` call loads, when its argument is a literal and resolves. */
function loadedModule(ctx, node) {
    const { ts } = ctx;
    const callee = node.expression;
    const isLoad = (ts.isIdentifier(callee) && callee.text === "require") || callee.kind === ts.SyntaxKind.ImportKeyword;
    const argument = node.arguments[0];
    return isLoad && argument && ts.isStringLiteralLike(argument) ? ctx.resolve(argument.text) : undefined;
}
/** A `require(...)` or `import(...)` call produces a module value; remember it to read how it is used. */
function collectLoad(ctx, node) {
    if (!ctx.ts.isCallExpression(node))
        return;
    const target = loadedModule(ctx, node);
    if (target !== undefined)
        ctx.loads.push({ used: unwrap(ctx.ts, node), target });
}
/** The cast `value as typeof import("./x")` (or `satisfies`, or `<typeof import("./x")>value`) that `node` is the type of. */
function castOf(ctx, node) {
    const { ts } = ctx;
    const parent = node.parent;
    const isCast = ts.isAsExpression(parent) || ts.isSatisfiesExpression(parent) || ts.isTypeAssertionExpression(parent);
    return isCast && parent.type === node ? parent : undefined;
}
/**
 * Take what the declared type `typeof import("./x")` of a variable or parameter lets through: the name is a
 * binding for the whole module, credited with the members read through it. An exported variable, or a
 * destructuring pattern, cannot be followed, so it takes everything. Returns false for other holders.
 */
function bindTypedValue(ctx, parent, target) {
    const { ts } = ctx;
    if (!ts.isVariableDeclaration(parent) && !ts.isParameter(parent))
        return false;
    const exported = ts.isVariableDeclaration(parent) && (ts.getCombinedModifierFlags(parent) & ts.ModifierFlags.Export) !== 0;
    if (exported || !ts.isIdentifier(parent.name))
        addReference(ctx, target, ALL);
    else
        bindImport(ctx, parent.name, target, undefined);
    return true;
}
/**
 * `import("./x").A` takes `A`. `typeof import("./x")` is the type of the whole module. It only labels a value:
 * as a cast it makes the cast value a module, as a function's return type it makes the function's calls modules,
 * and as a variable's or parameter's type it makes that name a module (see {@link bindTypedValue}); what those
 * values are used for decides what is taken. Anywhere else it takes everything.
 */
function collectImportType(ctx, node) {
    const { ts } = ctx;
    if (!ts.isImportTypeNode(node) || !ts.isLiteralTypeNode(node.argument) || !ts.isStringLiteral(node.argument.literal))
        return;
    const target = ctx.resolve(node.argument.literal.text);
    if (target === undefined)
        return;
    let first = node.qualifier;
    while (first && ts.isQualifiedName(first))
        first = first.left;
    if (first !== undefined)
        addReference(ctx, target, first.text);
    else
        collectWholeModuleType(ctx, node, target);
}
/** `typeof import("./x")` with no member: the module's type, in a cast, a return type, a declared name, or anywhere else. */
function collectWholeModuleType(ctx, node, target) {
    const { ts } = ctx;
    const parent = node.parent;
    const cast = castOf(ctx, node);
    if (cast)
        ctx.loads.push({ target, used: unwrap(ts, cast) });
    else if (ts.isFunctionLike(parent) && parent.type === node)
        ctx.loads.push({ target, returnedFrom: parent });
    else if (!bindTypedValue(ctx, parent, target))
        addReference(ctx, target, ALL);
}
/** Record the string passed to a command-registering call, such as `registerCommand("name", handler)`. */
function collectCommand(ctx, node) {
    const { ts } = ctx;
    if (!ts.isCallExpression(node))
        return;
    const callee = node.expression;
    const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : undefined;
    const first = node.arguments[0];
    if (name !== undefined && ctx.commandCalls.has(name) && first && ts.isStringLiteralLike(first))
        ctx.facts.commandNames.push(first.text);
}
function declarationPass(ctx, node) {
    const { ts } = ctx;
    collectDeclaredExports(ctx, node);
    collectCommand(ctx, node);
    if (ts.isImportDeclaration(node))
        collectImport(ctx, node);
    collectImportEquals(ctx, node);
    collectExportDeclaration(ctx, node);
    collectLoad(ctx, node);
    collectImportType(ctx, node);
    ts.forEachChild(node, (child) => { declarationPass(ctx, child); });
}
/** The local binding behind a function that nothing outside this file can call, or `undefined` for an exported or anonymous one. */
function privateFunctionBinding(ctx, fn) {
    const { ts } = ctx;
    const holder = ts.isFunctionDeclaration(fn) ? fn : fn.parent;
    const named = ts.isFunctionDeclaration(holder) ? holder.name : ts.isVariableDeclaration(holder) && holder.initializer === fn ? holder.name : undefined;
    if (!named || !ts.isIdentifier(named) || (ts.getCombinedModifierFlags(holder) & ts.ModifierFlags.Export) !== 0)
        return undefined;
    return ctx.scopes.declared.get(named);
}
/**
 * What a module returned by `fn` is used for: the uses of each call `fn()` in this file. A function that is
 * exported, anonymous, or used other than by calling it hands the module to code this file cannot see, so
 * every export counts. `seen` ends loops of functions that return each other's results.
 */
function returnedUses(ctx, fn, seen) {
    const { ts } = ctx;
    const binding = privateFunctionBinding(ctx, fn);
    if (!binding)
        return [{ names: [ALL] }];
    if (seen.has(fn))
        return [];
    seen.add(fn);
    const uses = [];
    for (const { id, binding: referenced } of ctx.scopes.references) {
        if (referenced !== binding)
            continue;
        const call = id.parent;
        const isCall = ts.isCallExpression(call) && call.expression === id;
        uses.push(...(isCall ? expandUse(ctx, describeUse(ts, unwrap(ts, call)), seen) : [{ names: [ALL] }]));
    }
    return uses;
}
function expandUse(ctx, use, seen) {
    return "returnedFrom" in use ? returnedUses(ctx, use.returnedFrom, seen) : [use];
}
/** How each whole-module value in the file is used: loads, and every reference to a binding that stands for a whole module (outside an export list). */
function moduleValues(ctx) {
    const { ts } = ctx;
    const values = [...ctx.loads];
    for (const { id, binding } of ctx.scopes.references) {
        const bound = ctx.modules.get(binding);
        if (bound && bound.member === undefined && !ts.isExportSpecifier(id.parent))
            values.push({ used: unwrap(ts, id), target: bound.target });
    }
    return values.flatMap((value) => {
        const first = "returnedFrom" in value ? value : describeUse(ts, value.used);
        return expandUse(ctx, first, new Set()).map((use) => ({ use, target: value.target }));
    });
}
/**
 * `const again = ns` makes `again` stand for the same module. Repeat until no new alias appears, so a
 * chain of aliases, and an alias read before its declaration in the file, are both followed.
 */
function bindAliases(ctx) {
    let changed = true;
    while (changed) {
        changed = false;
        for (const { use, target } of moduleValues(ctx)) {
            const alias = "alias" in use ? ctx.scopes.declared.get(use.alias) : undefined;
            if (alias && !ctx.modules.has(alias)) {
                ctx.modules.set(alias, { target });
                changed = true;
            }
        }
    }
}
/** `import { a } from "./x"; export { a }` re-exports like `export { a } from "./x"`; exporting a namespace exposes the module. */
function collectLocalExport(ctx, reference, bound) {
    const specifier = reference.id.parent;
    if (bound?.member !== undefined) {
        ctx.facts.namedReexports.push({ exposed: specifier.name.text, target: bound.target, source: bound.member });
    }
    else if (bound) {
        addReference(ctx, bound.target, ALL);
    }
}
function countReference(ctx, reference) {
    const bound = ctx.modules.get(reference.binding);
    if (ctx.ts.isExportSpecifier(reference.id.parent)) {
        collectLocalExport(ctx, reference, bound);
    }
    else if (bound?.member !== undefined) {
        addReference(ctx, bound.target, bound.member);
    }
    else if (!bound && reference.binding.moduleLevel && !reference.binding.isImport) {
        const name = reference.id.text;
        ctx.facts.ownUses.set(name, (ctx.facts.ownUses.get(name) ?? 0) + 1);
    }
}
/** Credit what each use of an imported name, a loaded module or an alias of one takes from the other file. */
function usagePass(ctx) {
    bindAliases(ctx);
    for (const reference of ctx.scopes.references)
        countReference(ctx, reference);
    for (const { use, target } of moduleValues(ctx)) {
        if ("names" in use)
            for (const name of use.names)
                addReference(ctx, target, name);
    }
}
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
 * @param ts - The TypeScript compiler API.
 * @param file - POSIX path of the file, used to choose the parser mode.
 * @param text - The file's contents.
 * @param resolve - Resolves this file's relative specifiers.
 * @param commandCalls - Names of calls that register an editor command; their first string argument is recorded.
 */
export function extractFacts(ts, file, text, resolve, commandCalls) {
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(ts, file));
    const ctx = {
        ts,
        source,
        resolve,
        commandCalls,
        facts: { exports: [], references: [], starReexports: [], namedReexports: [], commandNames: [], ownUses: new Map() },
        scopes: analyseScopes(ts, source),
        modules: new Map(),
        loads: [],
    };
    declarationPass(ctx, source);
    usagePass(ctx);
    return ctx.facts;
}
