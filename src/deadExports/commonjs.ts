/**
 * CommonJS export declaration extraction (`module.exports = ...` and `exports.foo = ...`).
 *
 * @packageDocumentation
 */

import type { BinaryExpression, Expression, Identifier, Node, ObjectLiteralElementLike, ObjectLiteralExpression, PropertyAccessExpression } from "typescript";
import type { TypeScriptApi } from "../typescript.js";

/** One CommonJS export extracted from a top-level assignment statement. */
export interface CommonJsExport {
  /** Exported property name, or `"default"` for `module.exports = expr`. */
  readonly name: string;
  /** Local identifier name behind the export. */
  readonly local: string;
  /** AST node used to compute the 1-based declaration line. */
  readonly node: Node;
  /** Identifier reference on the RHS that is part of the export list (not an own-file use). */
  readonly exportRef?: Identifier;
}

function isIdentifierNamed(ts: TypeScriptApi, node: Node, text: string): boolean {
  return ts.isIdentifier(node) && node.text === text;
}

function isModuleExports(ts: TypeScriptApi, node: Node): boolean {
  return ts.isPropertyAccessExpression(node) && isIdentifierNamed(ts, node.expression, "module") && node.name.text === "exports";
}

function namedExportsTarget(ts: TypeScriptApi, left: Expression): PropertyAccessExpression | undefined {
  if (!ts.isPropertyAccessExpression(left)) return undefined;
  return isIdentifierNamed(ts, left.expression, "exports") || isModuleExports(ts, left.expression) ? left : undefined;
}

function propertyKeyName(ts: TypeScriptApi, name: Node): string | undefined {
  return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : undefined;
}

function exportFromValue(ts: TypeScriptApi, name: string, node: Node, value: Expression): CommonJsExport {
  const ref = ts.isIdentifier(value) ? value : undefined;
  return { name, local: ref?.text ?? name, node, ...(ref ? { exportRef: ref } : {}) };
}

function extractPropertyExport(ts: TypeScriptApi, prop: ObjectLiteralElementLike): CommonJsExport | undefined {
  if (ts.isShorthandPropertyAssignment(prop)) {
    return { name: prop.name.text, local: prop.name.text, node: prop.name, exportRef: prop.name };
  }
  if (ts.isPropertyAssignment(prop)) {
    const key = propertyKeyName(ts, prop.name);
    return key === undefined ? undefined : exportFromValue(ts, key, prop.name, prop.initializer);
  }
  if (ts.isMethodDeclaration(prop)) {
    const key = propertyKeyName(ts, prop.name);
    return key === undefined ? undefined : { name: key, local: key, node: prop.name };
  }
  return undefined;
}

function extractObjectLiteralExports(ts: TypeScriptApi, obj: ObjectLiteralExpression): CommonJsExport[] {
  const out: CommonJsExport[] = [];
  for (const prop of obj.properties) {
    const entry = extractPropertyExport(ts, prop);
    if (entry !== undefined) out.push(entry);
  }
  return out;
}

function isTopLevelAssignment(ts: TypeScriptApi, node: Node): node is BinaryExpression {
  return (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ts.isExpressionStatement(node.parent) &&
    ts.isSourceFile(node.parent.parent)
  );
}

/**
 * Extract CommonJS exports from a top-level `module.exports = ...` or `exports.foo = ...` assignment.
 *
 * @param ts - TypeScript compiler API.
 * @param node - Candidate AST node.
 */
export function extractCommonJsExports(ts: TypeScriptApi, node: Node): CommonJsExport[] {
  if (!isTopLevelAssignment(ts, node)) return [];
  if (isModuleExports(ts, node.left)) {
    return ts.isObjectLiteralExpression(node.right)
      ? extractObjectLiteralExports(ts, node.right)
      : [exportFromValue(ts, "default", node.left, node.right)];
  }
  const target = namedExportsTarget(ts, node.left);
  return target === undefined ? [] : [exportFromValue(ts, target.name.text, target.name, node.right)];
}

/**
 * Apply {@link extractCommonJsExports} to `node`, invoking `onExport` for each discovered export.
 *
 * @param ts - TypeScript compiler API.
 * @param node - Candidate AST node.
 * @param onExport - Callback receiving each CommonJS export.
 */
export function visitCommonJsExports(
  ts: TypeScriptApi,
  node: Node,
  refs: Map<Identifier, string>,
  onExport: (entry: CommonJsExport) => void,
): void {
  for (const entry of extractCommonJsExports(ts, node)) {
    onExport(entry);
    if (entry.exportRef !== undefined) refs.set(entry.exportRef, entry.name);
  }
}

/** Return the exported name when `id` sits in an ESM export specifier or CommonJS export assignment. */
export function exposedExportName(ts: TypeScriptApi, id: Identifier, cjsRefs: ReadonlyMap<Identifier, string>): string | undefined {
  return ts.isExportSpecifier(id.parent) ? id.parent.name.text : cjsRefs.get(id);
}
