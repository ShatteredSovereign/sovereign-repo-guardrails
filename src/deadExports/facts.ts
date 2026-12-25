/**
 * Extracts, from one source file, what it exports and what it references in other files.
 *
 * @packageDocumentation
 */

import path from "node:path";
import type { CallExpression, Declaration, ExportDeclaration, ExportSpecifier, Identifier, ImportDeclaration, VariableStatement, Node, ScriptKind, SignatureDeclaration, SourceFile, SyntaxKind } from "typescript";
import type { TypeScriptApi } from "../typescript.js";
import { exposedExportName, visitCommonJsExports } from "./commonjs.js";
import { boundNames } from "./declarations.js";
import { ALL, describeUse, unwrap } from "./moduleUse.js";
import type { ModuleUse } from "./moduleUse.js";
import { analyseScopes } from "./scope.js";
import type { Binding, FileScopes, Reference } from "./scope.js";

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

/** What a local binding stands for in another module: one export, or (no `member`) the whole module. */
interface ModuleBinding {
  target: string;
  /** The export it is bound to (`default` for a default import); `undefined` for the whole module. */
  member?: string;
}

/** A whole loaded module: the value of an expression such as a `require(...)` call, or what a function returns. */
type LoadedModule = { target: string } & ({ used: Node } | { returnedFrom: SignatureDeclaration });

/** State shared by the extraction steps for one file. */
interface Context {
  ts: TypeScriptApi;
  source: SourceFile;
  resolve: Resolver;
  /** Names of the calls that register an editor command. */
  commandCalls: ReadonlySet<string>;
  facts: FileFacts;
  scopes: FileScopes;
  /** Local bindings that stand for something in another module. */
  modules: Map<Binding, ModuleBinding>;
  loads: LoadedModule[];
  cjsExportRefs: Map<Identifier, string>;
}

function scriptKind(ts: TypeScriptApi, file: string): ScriptKind | undefined {
  const extension = path.posix.extname(file);
  if (extension === ".tsx") return ts.ScriptKind.TSX;
  if (extension === ".jsx") return ts.ScriptKind.JSX;
  return undefined;
}

function addReference(ctx: Context, target: string | undefined, name: string): void {
  if (target !== undefined) ctx.facts.references.push({ target, name });
}

function addExport(ctx: Context, name: string, local: string, node: Node): void {
  const line = ctx.source.getLineAndCharacterOfPosition(node.getStart(ctx.source)).line + 1;
  ctx.facts.exports.push({ name, local, line });
}

function hasModifier(ctx: Context, node: Node, wanted: SyntaxKind): boolean {
  const { ts } = ctx;
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === wanted);
}

function isNamedDeclaration(ctx: Context, node: Node): node is Node & { name?: Identifier } {
  const { ts } = ctx;
  return (
    ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) ||
    ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node)
  );
}

/** Record the names an `export`-modified declaration exports. */
function collectVariableExports(ctx: Context, node: VariableStatement): void {
  for (const declaration of node.declarationList.declarations) {
    for (const id of boundNames(ctx.ts, declaration.name)) addExport(ctx, id.text, id.text, id);
  }
}

function collectDeclaredExports(ctx: Context, node: Node): void {
  const { ts } = ctx;
  if (!hasModifier(ctx, node, ts.SyntaxKind.ExportKeyword) || !ts.isSourceFile(node.parent)) return;
  if (hasModifier(ctx, node, ts.SyntaxKind.DefaultKeyword)) { addExport(ctx, "default", "default", node); return; }
  if (ts.isVariableStatement(node)) { collectVariableExports(ctx, node); return; }
  if (isNamedDeclaration(ctx, node) && node.name?.text) addExport(ctx, node.name.text, node.name.text, node.name);
}

/** Bind the local name of an import to what it stands for. An import is a use only where the name is read. */
function bindImport(ctx: Context, name: Identifier, target: string, member: string | undefined): void {
  const binding = ctx.scopes.declared.get(name);
  if (binding) ctx.modules.set(binding, member === undefined ? { target } : { target, member });
}

function bindNamedImports(ctx: Context, bindings: NonNullable<ImportDeclaration["importClause"]>["namedBindings"], target: string): void {
  if (!bindings) return;
  if (ctx.ts.isNamespaceImport(bindings)) { bindImport(ctx, bindings.name, target, undefined); return; }
  for (const element of bindings.elements) bindImport(ctx, element.name, target, (element.propertyName ?? element.name).text);
}

function collectImport(ctx: Context, node: ImportDeclaration): void {
  if (!ctx.ts.isStringLiteral(node.moduleSpecifier) || !node.importClause) return;
  const target = ctx.resolve(node.moduleSpecifier.text);
  if (target === undefined) return;
  if (node.importClause.name) bindImport(ctx, node.importClause.name, target, "default");
  bindNamedImports(ctx, node.importClause.namedBindings, target);
}

/** `import lib = require("./x")` binds the whole module. */
function collectImportEquals(ctx: Context, node: Node): void {
  const { ts } = ctx;
  if (!ts.isImportEqualsDeclaration(node) || !ts.isExternalModuleReference(node.moduleReference)) return;
  const specifier = node.moduleReference.expression;
  const target = ts.isStringLiteral(specifier) ? ctx.resolve(specifier.text) : undefined;
  if (target !== undefined) bindImport(ctx, node.name, target, undefined);
}

/** The names in `export { a as b }`; empty for `export * from`. */
function listedNames(ctx: Context, node: ExportDeclaration): readonly ExportSpecifier[] {
  const clause = node.exportClause;
  return clause && ctx.ts.isNamedExports(clause) ? clause.elements : [];
}

/**
 * `export * from "./x"` is recorded as a star re-export, to be followed to a real importer;
 * `export * as ns from "./x"` exposes the module as one value, so everything in it counts as used.
 */
function collectWholeModuleReexport(ctx: Context, node: ExportDeclaration, target: string | undefined): void {
  if (!node.exportClause && target !== undefined) ctx.facts.starReexports.push(target);
  else if (node.exportClause && ctx.ts.isNamespaceExport(node.exportClause)) addReference(ctx, target, ALL);
}

function collectReexportDeclaration(ctx: Context, node: ExportDeclaration, specifier: string, names: readonly ExportSpecifier[]): void {
  const target = ctx.resolve(specifier);
  collectWholeModuleReexport(ctx, node, target);
  if (target === undefined) return;
  for (const element of names) {
    ctx.facts.namedReexports.push({ exposed: element.name.text, target, source: (element.propertyName ?? element.name).text });
  }
}

function collectExportDeclaration(ctx: Context, node: Node): void {
  const { ts } = ctx;
  if (ts.isExportAssignment(node)) { addExport(ctx, "default", "default", node); return; }
  if (!ts.isExportDeclaration(node)) return;
  const names = listedNames(ctx, node);
  if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
    collectReexportDeclaration(ctx, node, node.moduleSpecifier.text, names);
    return;
  }
  for (const element of names) addExport(ctx, element.name.text, (element.propertyName ?? element.name).text, element.name);
}

/** The module a `require("./x")` or `import("./x")` call loads, when its argument is a literal and resolves. */
function loadedModule(ctx: Context, node: CallExpression): string | undefined {
  const { ts } = ctx;
  const callee = node.expression;
  const isLoad = (ts.isIdentifier(callee) && callee.text === "require") || callee.kind === ts.SyntaxKind.ImportKeyword;
  const argument = node.arguments[0];
  return isLoad && argument && ts.isStringLiteralLike(argument) ? ctx.resolve(argument.text) : undefined;
}

/** A `require(...)` or `import(...)` call produces a module value; remember it to read how it is used. */
function collectLoad(ctx: Context, node: Node): void {
  if (!ctx.ts.isCallExpression(node)) return;
  const target = loadedModule(ctx, node);
  if (target !== undefined) ctx.loads.push({ used: unwrap(ctx.ts, node), target });
}

/** The cast `value as typeof import("./x")` (or `satisfies`, or `<typeof import("./x")>value`) that `node` is the type of. */
function castOf(ctx: Context, node: Node): Node | undefined {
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
function bindTypedValue(ctx: Context, parent: Node, target: string): boolean {
  const { ts } = ctx;
  if (!ts.isVariableDeclaration(parent) && !ts.isParameter(parent)) return false;
  const exported = ts.isVariableDeclaration(parent) && (ts.getCombinedModifierFlags(parent) & ts.ModifierFlags.Export) !== 0;
  if (exported || !ts.isIdentifier(parent.name)) addReference(ctx, target, ALL);
  else bindImport(ctx, parent.name, target, undefined);
  return true;
}

/**
 * `import("./x").A` takes `A`. `typeof import("./x")` is the type of the whole module. It only labels a value:
 * as a cast it makes the cast value a module, as a function's return type it makes the function's calls modules,
 * and as a variable's or parameter's type it makes that name a module (see {@link bindTypedValue}); what those
 * values are used for decides what is taken. Anywhere else it takes everything.
 */
function collectImportType(ctx: Context, node: Node): void {
  const { ts } = ctx;
  if (!ts.isImportTypeNode(node) || !ts.isLiteralTypeNode(node.argument) || !ts.isStringLiteral(node.argument.literal)) return;
  const target = ctx.resolve(node.argument.literal.text);
  if (target === undefined) return;
  let first = node.qualifier;
  while (first && ts.isQualifiedName(first)) first = first.left;
  if (first !== undefined) addReference(ctx, target, first.text);
  else collectWholeModuleType(ctx, node, target);
}

/** `typeof import("./x")` with no member: the module's type, in a cast, a return type, a declared name, or anywhere else. */
function collectWholeModuleType(ctx: Context, node: Node, target: string): void {
  const { ts } = ctx;
  const parent = node.parent;
  const cast = castOf(ctx, node);
  if (cast) ctx.loads.push({ target, used: unwrap(ts, cast) });
  else if (ts.isFunctionLike(parent) && parent.type === node) ctx.loads.push({ target, returnedFrom: parent });
  else if (!bindTypedValue(ctx, parent, target)) addReference(ctx, target, ALL);
}

/** Record the string passed to a command-registering call, such as `registerCommand("name", handler)`. */
function collectCommand(ctx: Context, node: Node): void {
  const { ts } = ctx;
  if (!ts.isCallExpression(node)) return;
  const callee = node.expression;
  const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : undefined;
  const first = node.arguments[0];
  if (name !== undefined && ctx.commandCalls.has(name) && first && ts.isStringLiteralLike(first)) ctx.facts.commandNames.push(first.text);
}

function declarationPass(ctx: Context, node: Node): void {
  const { ts } = ctx;
  collectDeclaredExports(ctx, node);
  collectCommand(ctx, node);
  if (ts.isImportDeclaration(node)) collectImport(ctx, node);
  collectImportEquals(ctx, node);
  collectExportDeclaration(ctx, node);
  visitCommonJsExports(ts, node, ctx.cjsExportRefs, (cjs) => { addExport(ctx, cjs.name, cjs.local, cjs.node); });
  collectLoad(ctx, node);
  collectImportType(ctx, node);
  ts.forEachChild(node, (child) => { declarationPass(ctx, child); });
}

/** The local binding behind a function that nothing outside this file can call, or `undefined` for an exported or anonymous one. */
function privateFunctionBinding(ctx: Context, fn: SignatureDeclaration): Binding | undefined {
  const { ts } = ctx;
  const holder = ts.isFunctionDeclaration(fn) ? fn : fn.parent;
  const named = ts.isFunctionDeclaration(holder) ? holder.name : ts.isVariableDeclaration(holder) && holder.initializer === fn ? holder.name : undefined;
  if (!named || !ts.isIdentifier(named) || (ts.getCombinedModifierFlags(holder as Declaration) & ts.ModifierFlags.Export) !== 0) return undefined;
  return ctx.scopes.declared.get(named);
}

/**
 * What a module returned by `fn` is used for: the uses of each call `fn()` in this file. A function that is
 * exported, anonymous, or used other than by calling it hands the module to code this file cannot see, so
 * every export counts. `seen` ends loops of functions that return each other's results.
 */
function returnedUses(ctx: Context, fn: SignatureDeclaration, seen: Set<Node>): ModuleUse[] {
  const { ts } = ctx;
  const binding = privateFunctionBinding(ctx, fn);
  if (!binding) return [{ names: [ALL] }];
  if (seen.has(fn)) return [];
  seen.add(fn);
  const uses: ModuleUse[] = [];
  for (const { id, binding: referenced } of ctx.scopes.references) {
    if (referenced !== binding) continue;
    const call = id.parent;
    const isCall = ts.isCallExpression(call) && call.expression === id;
    uses.push(...(isCall ? expandUse(ctx, describeUse(ts, unwrap(ts, call)), seen) : [{ names: [ALL] }]));
  }
  return uses;
}

function expandUse(ctx: Context, use: ModuleUse, seen: Set<Node>): ModuleUse[] {
  return "returnedFrom" in use ? returnedUses(ctx, use.returnedFrom, seen) : [use];
}

/** How each whole-module value in the file is used: loads, and every reference to a binding that stands for a whole module (outside an export list). */
function moduleValues(ctx: Context): { use: ModuleUse; target: string }[] {
  const { ts } = ctx;
  const values: LoadedModule[] = [...ctx.loads];
  for (const { id, binding } of ctx.scopes.references) {
    const bound = ctx.modules.get(binding);
    if (bound && bound.member === undefined && !ts.isExportSpecifier(id.parent)) values.push({ used: unwrap(ts, id), target: bound.target });
  }
  return values.flatMap((value) => {
    const first = "returnedFrom" in value ? value : describeUse(ts, value.used);
    return expandUse(ctx, first, new Set<Node>()).map((use) => ({ use, target: value.target }));
  });
}

/**
 * `const again = ns` makes `again` stand for the same module. Repeat until no new alias appears, so a
 * chain of aliases, and an alias read before its declaration in the file, are both followed.
 */
function bindAliases(ctx: Context): void {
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
function collectLocalExport(ctx: Context, exposed: string, bound: ModuleBinding | undefined): void {
  if (bound?.member !== undefined) {
    ctx.facts.namedReexports.push({ exposed, target: bound.target, source: bound.member });
  } else if (bound) {
    addReference(ctx, bound.target, ALL);
  }
}

function countReference(ctx: Context, reference: Reference): void {
  const bound = ctx.modules.get(reference.binding);
  const exposed = exposedExportName(ctx.ts, reference.id, ctx.cjsExportRefs);
  if (exposed !== undefined) collectLocalExport(ctx, exposed, bound);
  else if (bound?.member !== undefined) addReference(ctx, bound.target, bound.member);
  else if (!bound && reference.binding.moduleLevel && !reference.binding.isImport) {
    ctx.facts.ownUses.set(reference.id.text, (ctx.facts.ownUses.get(reference.id.text) ?? 0) + 1);
  }
}

/** Credit what each use of an imported name, a loaded module or an alias of one takes from the other file. */
function usagePass(ctx: Context): void {
  bindAliases(ctx);
  for (const reference of ctx.scopes.references) countReference(ctx, reference);
  for (const { use, target } of moduleValues(ctx)) {
    if ("names" in use) for (const name of use.names) addReference(ctx, target, name);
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
export function extractFacts({ ts, filePath: file, text, resolve, commandCalls }: ExtractFactsInput): FileFacts {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(ts, file));
  const ctx: Context = {
    ts,
    source,
    resolve,
    commandCalls,
    facts: { exports: [], references: [], starReexports: [], namedReexports: [], commandNames: [], ownUses: new Map() },
    scopes: analyseScopes(ts, source),
    modules: new Map(),
    loads: [],
    cjsExportRefs: new Map(),
  };
  declarationPass(ctx, source);
  usagePass(ctx);
  return ctx.facts;
}
