/**
 * Reads how the value of a loaded module is consumed: which of its exports that uses.
 *
 * @packageDocumentation
 */

import type { BinaryExpression, Expression, Identifier, Node, ObjectBindingPattern, ObjectLiteralExpression, ParameterDeclaration, PropertyAccessExpression, SignatureDeclaration, VariableDeclaration } from "typescript";
import type { TypeScriptApi } from "../typescript.js";

/** `*` in a list of names: the use cannot be narrowed, so every export counts as used. */
export const ALL = "*";

/** The result of {@link describeUse}. */
export type ModuleUse =
  /** The module is bound to this new name; its uses are the uses of that name. */
  | { alias: Identifier }
  /** The module is the return value of this function; its uses are the uses of the function's calls. */
  | { returnedFrom: SignatureDeclaration }
  /** These exports are used (`*` for all of them). */
  | { names: readonly string[] };

/**
 * Skip the wrappers around a value that do not change which value it is: `await`, parentheses,
 * `!`, `as`, `satisfies` and angle-bracket assertions.
 */
function isTransparentWrapper(ts: TypeScriptApi, node: Node): node is Node & { readonly expression: Node } {
  if (ts.isAwaitExpression(node) || ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) return true;
  return ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isTypeAssertionExpression(node);
}

/** Strip transparent TypeScript/JS expression wrappers (parens, await, casts, non-null) around a node. */
export function unwrap(ts: TypeScriptApi, node: Node): Node {
  let current = node;
  for (;;) {
    const parent = current.parent;
    const transparent = isTransparentWrapper(ts, parent);
    if (!transparent || parent.expression !== current) return current;
    current = parent;
  }
}

/** The name an object key spells, or `*` for a computed key. */
function keyName(ts: TypeScriptApi, key: Node | undefined): string {
  if (key && (ts.isIdentifier(key) || ts.isStringLiteralLike(key) || ts.isNumericLiteral(key))) return key.text;
  return ALL;
}

/** The exports `const { a, b: c } = module` takes; a rest element or a computed key takes everything. */
function patternNames(ts: TypeScriptApi, pattern: ObjectBindingPattern): string[] {
  return pattern.elements.map((element) => (element.dotDotDotToken ? ALL : keyName(ts, element.propertyName ?? element.name)));
}

/** The exports `({ a, b: c } = module)` takes. */
function assignmentNames(ts: TypeScriptApi, target: ObjectLiteralExpression): string[] {
  return target.properties.map((property) => {
    if (ts.isShorthandPropertyAssignment(property)) return property.name.text;
    return ts.isPropertyAssignment(property) ? keyName(ts, property.name) : ALL;
  });
}

function fromDeclaration(ts: TypeScriptApi, declaration: VariableDeclaration): ModuleUse {
  // An exported alias hands the whole module to every importer of that name.
  if ((ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Export) !== 0) return { names: [ALL] };
  if (ts.isIdentifier(declaration.name)) return { alias: declaration.name };
  return { names: ts.isObjectBindingPattern(declaration.name) ? patternNames(ts, declaration.name) : [ALL] };
}

/** `return used`: the module leaves through its function. A return outside any function is invalid; it takes everything. */
function fromReturn(ts: TypeScriptApi, statement: Node): ModuleUse {
  const fn = ts.findAncestor(statement, ts.isFunctionLike);
  return fn ? { returnedFrom: fn } : { names: [ALL] };
}

function fromElementAccess(ts: TypeScriptApi, argument: Expression): ModuleUse {
  return { names: [ts.isStringLiteralLike(argument) ? argument.text : ALL] };
}

/** Reading one member: `used.a`, `used["a"]`, or the qualified type name `used.A`. */
function fromAccess(ts: TypeScriptApi, parent: Node, used: Node): ModuleUse | undefined {
  if (ts.isPropertyAccessExpression(parent) && parent.expression === used) return { names: [parent.name.text] };
  if (ts.isElementAccessExpression(parent) && parent.expression === used) return fromElementAccess(ts, parent.argumentExpression);
  if (ts.isQualifiedName(parent) && parent.left === used) return { names: [parent.right.text] };
  return undefined;
}

/** `({ a } = used)`: an assignment whose target is an object pattern. */
function isDestructuringAssignment(ts: TypeScriptApi, parent: Node, used: Node): parent is BinaryExpression & { left: ObjectLiteralExpression } {
  return (
    ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && parent.right === used &&
    ts.isObjectLiteralExpression(parent.left)
  );
}

/** `import("./x")` itself: a promise of the module, not the module. */
function isDynamicImport(ts: TypeScriptApi, node: Node): boolean {
  return ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword;
}

/** The first parameter of the inline callback in `promise.then(callback)`, when there is one. */
function thenCallbackParameter(ts: TypeScriptApi, access: PropertyAccessExpression): ParameterDeclaration | undefined {
  const call = access.parent;
  const callback = access.name.text === "then" && ts.isCallExpression(call) && call.expression === access ? call.arguments[0] : undefined;
  return callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) ? callback.parameters[0] : undefined;
}

/**
 * A member read straight off `import("./x")` is a Promise member, not an export. `.then(callback)` hands the
 * module to the callback's first parameter, so that parameter is the module: a plain name is an alias and an
 * object pattern takes its keys. Any other callback, `.catch`, `.finally`, a rest parameter and the like
 * cannot be followed, so they take everything.
 */
function fromPromiseMember(ts: TypeScriptApi, parent: Node, used: Node): ModuleUse | undefined {
  if (!isDynamicImport(ts, used) || !ts.isPropertyAccessExpression(parent) || parent.expression !== used) return undefined;
  const first = thenCallbackParameter(ts, parent);
  if (!first || first.dotDotDotToken) return { names: [ALL] };
  if (ts.isIdentifier(first.name)) return { alias: first.name };
  return { names: ts.isObjectBindingPattern(first.name) ? patternNames(ts, first.name) : [ALL] };
}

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
function fallbackUse(ts: TypeScriptApi, parent: Node, used: Node): ModuleUse {
  const member = fromPromiseMember(ts, parent, used) ?? fromAccess(ts, parent, used);
  if (member !== undefined) return member;
  return { names: isDestructuringAssignment(ts, parent, used) ? assignmentNames(ts, parent.left) : [ALL] };
}

/** Classify how a module value is consumed at its parent AST node. */
export function describeUse(ts: TypeScriptApi, used: Node): ModuleUse {
  const parent = used.parent;
  if (ts.isVariableDeclaration(parent) && parent.initializer === used) return fromDeclaration(ts, parent);
  if (ts.isArrowFunction(parent) && parent.body === used) return { returnedFrom: parent };
  if (ts.isReturnStatement(parent)) return fromReturn(ts, parent);
  return fallbackUse(ts, parent, used);
}
