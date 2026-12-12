/**
 * Extracts, from one source file, what it exports and what it references in other files.
 *
 * @packageDocumentation
 */

import path from "node:path";
import type { BindingName, CallExpression, ExportDeclaration, ExportSpecifier, Identifier, Node, ScriptKind, SourceFile, SyntaxKind } from "typescript";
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
interface Reference {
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
  references: Reference[];
  /**
   * Resolved paths of the files this file re-exports with `export * from`. Not a use of
   * anything by itself: a name counts as used only when something imports it from this file.
   */
  starReexports: string[];
  /**
   * Named re-exports, `export { a } from "./x"` and `export { a as b } from "./x"`: the name this
   * file exposes, the file it comes from, and that file's name for it. A re-export is not a use
   * by itself; it is followed to whatever imports the exposed name.
   */
  namedReexports: NamedReexport[];
  /** String literals passed as the first argument of a configured command-registering call, such as `registerCommand("name", …)`. */
  commandNames: string[];
  /** How many times each name is used inside this file, not counting its declaration or export list. */
  ownUses: Map<string, number>;
}

/** Resolves a module specifier written in the file being analysed. */
type Resolver = (specifier: string) => string | undefined;

/** State shared by the extraction steps for one file. */
interface Context {
  ts: TypeScriptApi;
  source: SourceFile;
  resolve: Resolver;
  /** Names of the calls that register an editor command. */
  commandCalls: ReadonlySet<string>;
  facts: FileFacts;
  /** Local names bound to a whole module, mapped to the module's resolved path. */
  namespaces: Map<string, string>;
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

/** The identifiers a declaration name binds; a destructuring pattern binds several. */
function boundNames(ctx: Context, name: BindingName): Identifier[] {
  if (ctx.ts.isIdentifier(name)) return [name];
  return name.elements.flatMap((element) => (ctx.ts.isOmittedExpression(element) ? [] : boundNames(ctx, element.name)));
}

function isNamedDeclaration(ctx: Context, node: Node): node is Node & { name?: Identifier } {
  const { ts } = ctx;
  return (
    ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) ||
    ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node)
  );
}

/** Record the names an `export`-modified declaration exports. */
function collectDeclaredExports(ctx: Context, node: Node): void {
  const { ts } = ctx;
  if (!hasModifier(ctx, node, ts.SyntaxKind.ExportKeyword)) return;
  if (hasModifier(ctx, node, ts.SyntaxKind.DefaultKeyword)) {
    addExport(ctx, "default", "default", node);
  } else if (ts.isVariableStatement(node)) {
    for (const declaration of node.declarationList.declarations) {
      for (const id of boundNames(ctx, declaration.name)) addExport(ctx, id.text, id.text, id);
    }
  } else if (isNamedDeclaration(ctx, node)) {
    // For invalid source such as `export function () {}` the parser recovers with an empty
    // identifier; an export with no name is not an export, so it is not recorded.
    const id = node.name;
    if (id?.text) addExport(ctx, id.text, id.text, id);
  }
}

function collectImport(ctx: Context, node: Node): void {
  const { ts } = ctx;
  if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) return;
  const target = ctx.resolve(node.moduleSpecifier.text);
  const clause = node.importClause;
  if (!clause) return; // `import "./x"` uses no export.
  if (clause.name) addReference(ctx, target, "default");
  const bindings = clause.namedBindings;
  if (bindings && ts.isNamespaceImport(bindings) && target !== undefined) {
    ctx.namespaces.set(bindings.name.text, target);
  } else if (bindings && ts.isNamedImports(bindings)) {
    for (const element of bindings.elements) addReference(ctx, target, (element.propertyName ?? element.name).text);
  }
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
  else if (node.exportClause && ctx.ts.isNamespaceExport(node.exportClause)) addReference(ctx, target, "*");
}

function collectExportDeclaration(ctx: Context, node: Node): void {
  const { ts } = ctx;
  if (ts.isExportAssignment(node)) {
    addExport(ctx, "default", "default", node);
  } else if (ts.isExportDeclaration(node)) {
    const names = listedNames(ctx, node);
    if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const target = ctx.resolve(node.moduleSpecifier.text);
      collectWholeModuleReexport(ctx, node, target);
      for (const element of names) {
        if (target !== undefined) {
          ctx.facts.namedReexports.push({ exposed: element.name.text, target, source: (element.propertyName ?? element.name).text });
        }
      }
    } else {
      for (const element of names) addExport(ctx, element.name.text, (element.propertyName ?? element.name).text, element.name);
    }
  }
}

/** The module a `require("./x")` or `import("./x")` call loads, when its argument is a literal and resolves. */
function loadedModule(ctx: Context, node: CallExpression): string | undefined {
  const { ts } = ctx;
  const callee = node.expression;
  const isLoad = (ts.isIdentifier(callee) && callee.text === "require") || callee.kind === ts.SyntaxKind.ImportKeyword;
  const argument = node.arguments[0];
  return isLoad && argument && ts.isStringLiteralLike(argument) ? ctx.resolve(argument.text) : undefined;
}

/** Skip the wrappers around a call that do not change which value it produces. */
function unwrap(ctx: Context, node: Node): Node {
  const { ts } = ctx;
  let current = node;
  while (ts.isAwaitExpression(current.parent) || ts.isParenthesizedExpression(current.parent) || ts.isNonNullExpression(current.parent)) {
    current = current.parent;
  }
  return current;
}

/** Record a use of `target` according to how the loaded module is consumed. */
function collectLoadUse(ctx: Context, target: string, used: Node): void {
  const { ts } = ctx;
  const parent = used.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.expression === used) {
    addReference(ctx, target, parent.name.text);
  } else if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
    ctx.namespaces.set(parent.name.text, target);
  } else if (ts.isVariableDeclaration(parent) && ts.isObjectBindingPattern(parent.name)) {
    for (const element of parent.name.elements) {
      const key = element.propertyName ?? element.name;
      addReference(ctx, target, element.dotDotDotToken || !ts.isIdentifier(key) ? "*" : key.text);
    }
  } else {
    addReference(ctx, target, "*");
  }
}

/** Record what a `require(...)`/`import(...)` call uses, from how its result is consumed. */
function collectLoad(ctx: Context, node: Node): void {
  if (!ctx.ts.isCallExpression(node)) return;
  const target = loadedModule(ctx, node);
  if (target !== undefined) collectLoadUse(ctx, target, unwrap(ctx, node));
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
  collectDeclaredExports(ctx, node);
  collectCommand(ctx, node);
  collectImport(ctx, node);
  collectExportDeclaration(ctx, node);
  collectLoad(ctx, node);
  ctx.ts.forEachChild(node, (child) => { declarationPass(ctx, child); });
}

/** True when an identifier names something rather than using it. */
function isDeclaredName(ctx: Context, node: Identifier): boolean {
  const { ts } = ctx;
  const parent = node.parent;
  if (ts.isShorthandPropertyAssignment(parent)) return false; // `{ a }` uses `a`.
  return ts.isExportSpecifier(parent) || ts.isImportSpecifier(parent) || ("name" in parent && parent.name === node);
}

function countIdentifier(ctx: Context, node: Identifier): void {
  const target = ctx.namespaces.get(node.text);
  const parent = node.parent;
  if (target !== undefined) {
    const accessed = ctx.ts.isPropertyAccessExpression(parent) && parent.expression === node;
    addReference(ctx, target, accessed ? parent.name.text : "*");
  }
  ctx.facts.ownUses.set(node.text, (ctx.facts.ownUses.get(node.text) ?? 0) + 1);
}

/** Count uses of names, and uses of whole-module bindings (which need the declaration pass first). */
function usagePass(ctx: Context, node: Node): void {
  if (ctx.ts.isIdentifier(node) && !isDeclaredName(ctx, node)) countIdentifier(ctx, node);
  ctx.ts.forEachChild(node, (child) => { usagePass(ctx, child); });
}

/**
 * Parse a file and collect its export and reference facts.
 *
 * A namespace import (`import * as ns`, `const ns = require(...)`) is tracked by
 * its property accesses; if the namespace is used any other way, every export of
 * the target counts as used. Shadowed names are not distinguished.
 *
 * @param ts - The TypeScript compiler API.
 * @param file - POSIX path of the file, used to choose the parser mode.
 * @param text - The file's contents.
 * @param resolve - Resolves this file's relative specifiers.
 * @param commandCalls - Names of calls that register an editor command; their first string argument is recorded.
 */
export function extractFacts(
  ts: TypeScriptApi,
  file: string,
  text: string,
  resolve: Resolver,
  commandCalls: ReadonlySet<string>,
): FileFacts {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(ts, file));
  const ctx: Context = {
    ts,
    source,
    resolve,
    commandCalls,
    facts: { exports: [], references: [], starReexports: [], namedReexports: [], commandNames: [], ownUses: new Map() },
    namespaces: new Map(),
  };
  declarationPass(ctx, source);
  usagePass(ctx, source);
  return ctx.facts;
}
