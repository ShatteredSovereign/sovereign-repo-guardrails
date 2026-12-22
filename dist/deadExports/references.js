/**
 * Tells identifiers that refer to a binding from identifiers that only name something.
 *
 * @packageDocumentation
 */
/** The `T` in `import("./x").T` and `import("./x").ns.T` names a member of the loaded module, not a binding. */
function inImportType(ts, name) {
    let top = name;
    while (ts.isQualifiedName(top.parent))
        top = top.parent;
    return ts.isImportTypeNode(top.parent);
}
function isMemberName(ts, id, parent) {
    if (ts.isPropertyAccessExpression(parent))
        return parent.name === id;
    if (ts.isQualifiedName(parent))
        return parent.right === id || inImportType(ts, parent);
    return ts.isImportTypeNode(parent);
}
/** Labels, and the parameter a type predicate (`x is T`) names. */
function isLabelOrPredicate(ts, id, parent) {
    if (ts.isLabeledStatement(parent) || ts.isBreakOrContinueStatement(parent))
        return parent.label === id;
    return ts.isTypePredicateNode(parent) && parent.parameterName === id;
}
/** The name a declaration introduces, a property key, or the imported side of `a as b`. */
function isDeclarationName(ts, id, parent) {
    if (ts.isShorthandPropertyAssignment(parent))
        return false; // `{ a }` reads `a`.
    if ("propertyName" in parent && parent.propertyName === id)
        return true;
    return "name" in parent && parent.name === id;
}
/** A lower-case JSX tag such as `<div>` is an intrinsic element, not a reference to a binding. */
function isIntrinsicTag(ts, id, parent) {
    const isTag = ts.isJsxOpeningElement(parent) || ts.isJsxSelfClosingElement(parent) || ts.isJsxClosingElement(parent);
    return isTag && parent.tagName === id && /^[a-z]/.test(id.text);
}
/** `implements A` and `interface I extends A` name types; `class C extends A` names a value. */
function isTypeHeritage(ts, heritage) {
    const clause = heritage.parent;
    return ts.isHeritageClause(clause) && (clause.token === ts.SyntaxKind.ImplementsKeyword || ts.isInterfaceDeclaration(clause.parent));
}
function meaningOf(ts, parent) {
    if (ts.isQualifiedName(parent) || ts.isImportEqualsDeclaration(parent))
        return "namespace";
    if (ts.isTypeReferenceNode(parent))
        return "type";
    if (ts.isExpressionWithTypeArguments(parent) && isTypeHeritage(ts, parent))
        return "type";
    return "value";
}
/** In `export { a as b }`, `a` is the local name. In `export { a }` it is `a`. Nothing is local when the list comes from another module. */
function isLocalExportName(id, specifier) {
    if (specifier.parent.parent.moduleSpecifier)
        return false;
    return (specifier.propertyName ?? specifier.name) === id;
}
/**
 * Whether `id` refers to a binding, and in which space.
 *
 * @returns `undefined` when the identifier only names something: a declaration, a property key or member
 *   name, a label, the imported side of `import { a as b }`, an intrinsic JSX tag, the exported side of an
 *   export list, or a name inside an `import("…").A.B` type.
 */
export function referenceMeaning(ts, id) {
    const parent = id.parent;
    if (ts.isExportSpecifier(parent))
        return isLocalExportName(id, parent) ? "namespace" : undefined;
    const names = isMemberName(ts, id, parent) || isLabelOrPredicate(ts, id, parent) || isDeclarationName(ts, id, parent) || isIntrinsicTag(ts, id, parent);
    return names ? undefined : meaningOf(ts, parent);
}
