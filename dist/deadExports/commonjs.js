/**
 * CommonJS export declaration extraction (`module.exports = ...` and `exports.foo = ...`).
 *
 * @packageDocumentation
 */
function isIdentifierNamed(ts, node, text) {
    return ts.isIdentifier(node) && node.text === text;
}
function isModuleExports(ts, node) {
    return ts.isPropertyAccessExpression(node) && isIdentifierNamed(ts, node.expression, "module") && node.name.text === "exports";
}
function namedExportsTarget(ts, left) {
    if (!ts.isPropertyAccessExpression(left))
        return undefined;
    return isIdentifierNamed(ts, left.expression, "exports") || isModuleExports(ts, left.expression) ? left : undefined;
}
function propertyKeyName(ts, name) {
    return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : undefined;
}
function exportFromValue(ts, name, node, value) {
    const ref = ts.isIdentifier(value) ? value : undefined;
    return { name, local: ref?.text ?? name, node, ...(ref ? { exportRef: ref } : {}) };
}
function extractPropertyExport(ts, prop) {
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
function extractObjectLiteralExports(ts, obj) {
    const out = [];
    for (const prop of obj.properties) {
        const entry = extractPropertyExport(ts, prop);
        if (entry !== undefined)
            out.push(entry);
    }
    return out;
}
function isTopLevelAssignment(ts, node) {
    return (ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isExpressionStatement(node.parent) &&
        ts.isSourceFile(node.parent.parent));
}
/**
 * Extract CommonJS exports from a top-level `module.exports = ...` or `exports.foo = ...` assignment.
 *
 * @param ts - TypeScript compiler API.
 * @param node - Candidate AST node.
 */
export function extractCommonJsExports(ts, node) {
    if (!isTopLevelAssignment(ts, node))
        return [];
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
export function visitCommonJsExports(ts, node, refs, onExport) {
    for (const entry of extractCommonJsExports(ts, node)) {
        onExport(entry);
        if (entry.exportRef !== undefined)
            refs.set(entry.exportRef, entry.name);
    }
}
/** Return the exported name when `id` sits in an ESM export specifier or CommonJS export assignment. */
export function exposedExportName(ts, id, cjsRefs) {
    return ts.isExportSpecifier(id.parent) ? id.parent.name.text : cjsRefs.get(id);
}
