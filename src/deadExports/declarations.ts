/**
 * The names each syntax node declares, and which nodes open a scope.
 *
 * @packageDocumentation
 */

import type { BindingName, Identifier, Node, VariableDeclaration } from "typescript";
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
export function boundNames(ts: TypeScriptApi, name: BindingName): Identifier[] {
  if (ts.isIdentifier(name)) return [name];
  return name.elements.flatMap((element) => (ts.isOmittedExpression(element) ? [] : boundNames(ts, element.name)));
}

function opensStatementBlock(ts: TypeScriptApi, node: Node): boolean {
  return ts.isBlock(node) || ts.isCaseBlock(node) || ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node) || ts.isCatchClause(node);
}

function opensTypeBlock(ts: TypeScriptApi, node: Node): boolean {
  return ts.isClassLike(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node) || ts.isConditionalTypeNode(node) || ts.isMappedTypeNode(node);
}

function opensBlock(ts: TypeScriptApi, node: Node): boolean {
  return opensStatementBlock(ts, node) || opensTypeBlock(ts, node);
}

/** The kind of scope `node` opens (the file itself is the root scope and is never asked about), or `undefined` when it opens none. */
export function scopeKind(ts: TypeScriptApi, node: Node): ScopeKind | undefined {
  if (ts.isFunctionLike(node) || ts.isClassStaticBlockDeclaration(node) || ts.isModuleBlock(node)) return "function";
  return opensBlock(ts, node) ? "block" : undefined;
}

function declare(name: Identifier, placement: Placement, space: "value" | "type" | "both", isImport = false): Declaration {
  return { name, placement, value: space !== "type", type: space !== "value", isImport };
}

function variableDeclarations(ts: TypeScriptApi, node: VariableDeclaration): Declaration[] {
  const lexical = ts.isCatchClause(node.parent) || (ts.getCombinedNodeFlags(node) & ts.NodeFlags.BlockScoped) !== 0;
  return boundNames(ts, node.name).map((name) => declare(name, lexical ? "outer" : "var", "value"));
}

function importDeclarations(ts: TypeScriptApi, node: Node): Declaration[] {
  if (ts.isImportClause(node)) return node.name ? [declare(node.name, "outer", "both", true)] : [];
  if (ts.isNamespaceImport(node) || ts.isImportSpecifier(node) || ts.isImportEqualsDeclaration(node)) {
    return [declare(node.name, "outer", "both", true)];
  }
  return [];
}

/** Functions, classes, interfaces, type aliases, enums and namespaces. A function or class expression binds its own name inside itself. */
function namedValueShape(ts: TypeScriptApi, node: Node): readonly [Placement, "value" | "both"] | undefined {
  if (ts.isFunctionDeclaration(node)) return ["outer", "value"];
  if (ts.isFunctionExpression(node)) return ["inner", "value"];
  if (ts.isClassExpression(node)) return ["inner", "both"];
  return undefined;
}

function namedDeclarationShape(ts: TypeScriptApi, node: Node): readonly [Placement, "value" | "type" | "both"] | undefined {
  const val = namedValueShape(ts, node);
  if (val !== undefined) return val;
  if (ts.isClassDeclaration(node) || ts.isEnumDeclaration(node) || ts.isModuleDeclaration(node)) return ["outer", "both"];
  if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return ["outer", "type"];
  return undefined;
}

function namedDeclarations(ts: TypeScriptApi, node: Node & { name?: Node }): Declaration[] {
  const name = node.name;
  if (!name || !ts.isIdentifier(name)) return [];
  const shape = namedDeclarationShape(ts, node);
  return shape === undefined ? [] : [declare(name, shape[0], shape[1])];
}

/** The names `node` itself declares (not those of its children). */
export function declarationsOf(ts: TypeScriptApi, node: Node): Declaration[] {
  if (ts.isVariableDeclaration(node)) return variableDeclarations(ts, node);
  if (ts.isParameter(node)) return boundNames(ts, node.name).map((name) => declare(name, "outer", "value"));
  if (ts.isTypeParameterDeclaration(node)) return [declare(node.name, ts.isInferTypeNode(node.parent) ? "infer" : "outer", "type")];
  if (ts.isEnumMember(node)) return ts.isIdentifier(node.name) ? [declare(node.name, "outer", "value")] : [];
  const imported = importDeclarations(ts, node);
  return imported.length > 0 ? imported : namedDeclarations(ts, node);
}
