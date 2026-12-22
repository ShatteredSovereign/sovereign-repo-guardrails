/**
 * The names each syntax node declares, and which nodes open a scope.
 *
 * @packageDocumentation
 */
/** The identifiers a binding name declares; a destructuring pattern declares several. */
export function boundNames(ts, name) {
    if (ts.isIdentifier(name))
        return [name];
    return name.elements.flatMap((element) => (ts.isOmittedExpression(element) ? [] : boundNames(ts, element.name)));
}
function opensBlock(ts, node) {
    return (ts.isBlock(node) || ts.isCaseBlock(node) || ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node) ||
        ts.isCatchClause(node) || ts.isClassLike(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) ||
        ts.isEnumDeclaration(node) || ts.isConditionalTypeNode(node) || ts.isMappedTypeNode(node));
}
/** The kind of scope `node` opens (the file itself is the root scope and is never asked about), or `undefined` when it opens none. */
export function scopeKind(ts, node) {
    if (ts.isFunctionLike(node) || ts.isClassStaticBlockDeclaration(node) || ts.isModuleBlock(node))
        return "function";
    return opensBlock(ts, node) ? "block" : undefined;
}
function declare(name, placement, space, isImport = false) {
    return { name, placement, value: space !== "type", type: space !== "value", isImport };
}
function variableDeclarations(ts, node) {
    const lexical = ts.isCatchClause(node.parent) || (ts.getCombinedNodeFlags(node) & ts.NodeFlags.BlockScoped) !== 0;
    return boundNames(ts, node.name).map((name) => declare(name, lexical ? "outer" : "var", "value"));
}
function importDeclarations(ts, node) {
    if (ts.isImportClause(node))
        return node.name ? [declare(node.name, "outer", "both", true)] : [];
    if (ts.isNamespaceImport(node) || ts.isImportSpecifier(node) || ts.isImportEqualsDeclaration(node)) {
        return [declare(node.name, "outer", "both", true)];
    }
    return [];
}
/** Functions, classes, interfaces, type aliases, enums and namespaces. A function or class expression binds its own name inside itself. */
function namedDeclarations(ts, node) {
    const name = node.name;
    if (!name || !ts.isIdentifier(name))
        return [];
    if (ts.isFunctionDeclaration(node))
        return [declare(name, "outer", "value")];
    if (ts.isFunctionExpression(node))
        return [declare(name, "inner", "value")];
    if (ts.isClassDeclaration(node) || ts.isEnumDeclaration(node) || ts.isModuleDeclaration(node))
        return [declare(name, "outer", "both")];
    if (ts.isClassExpression(node))
        return [declare(name, "inner", "both")];
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node))
        return [declare(name, "outer", "type")];
    return [];
}
/** The names `node` itself declares (not those of its children). */
export function declarationsOf(ts, node) {
    if (ts.isVariableDeclaration(node))
        return variableDeclarations(ts, node);
    if (ts.isParameter(node))
        return boundNames(ts, node.name).map((name) => declare(name, "outer", "value"));
    if (ts.isTypeParameterDeclaration(node))
        return [declare(node.name, ts.isInferTypeNode(node.parent) ? "infer" : "outer", "type")];
    if (ts.isEnumMember(node))
        return ts.isIdentifier(node.name) ? [declare(node.name, "outer", "value")] : [];
    const imported = importDeclarations(ts, node);
    return imported.length > 0 ? imported : namedDeclarations(ts, node);
}
