/**
 * Code-smell counts for a ratchet: a count that may fall but must not rise.
 *
 * @packageDocumentation
 */
import path from "node:path";
import { listFiles, toPosix } from "../files.js";
import { isUnder, readSourceFile, reconcileTrackedSourceFiles, requireSourceFiles, resolveSourceDirs } from "../sourceDirs.js";
import { loadTypeScript } from "../typescript.js";
/** The measured smells. */
export const RULES = ["emptyCatch", "requireInFunction", "longFunction", "dangerousCall"];
const PROCESS_CALLS = new Set(["exec", "execSync", "execFile", "execFileSync", "spawn", "spawnSync"]);
const PROCESS_MODULES = new Set(["child_process", "childProcess", "cp"]);
/**
 * Ways of injecting text into a page, matched inside template-literal text, where an
 * HTML page or its script is usually written: `innerHTML =`, `insertAdjacentHTML(`, and
 * `eval(` or `new Function(` in the page's own script. Each match is one `dangerousCall`.
 */
const PAGE_SINKS = [/innerHTML\s*=/g, /insertAdjacentHTML\s*\(/g, /\beval\s*\(/g, /new\s+Function\s*\(/g];
/** A zeroed {@link Counts}. */
function emptyCounts() {
    return { emptyCatch: 0, requireInFunction: 0, longFunction: 0, dangerousCall: 0 };
}
function isFunction(ts, node) {
    return (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) ||
        ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node) || ts.isGetAccessor(node) || ts.isSetAccessor(node));
}
function insideFunction(ts, node) {
    let current = node;
    while (!ts.isSourceFile(current)) {
        current = current.parent;
        if (isFunction(ts, current))
            return true;
    }
    return false;
}
function isProcessLaunch(ts, callee) {
    if (ts.isIdentifier(callee))
        return PROCESS_CALLS.has(callee.text);
    return (ts.isPropertyAccessExpression(callee) && PROCESS_CALLS.has(callee.name.text) &&
        ts.isIdentifier(callee.expression) && PROCESS_MODULES.has(callee.expression.text));
}
function isNamed(ts, node, name) {
    return ts.isIdentifier(node) && node.text === name;
}
function countCall(ctx, node) {
    const { ts, counts } = ctx;
    const callee = node.expression;
    if (isNamed(ts, callee, "require") && insideFunction(ts, node))
        counts.requireInFunction += 1;
    if (isNamed(ts, callee, "eval") || isProcessLaunch(ts, callee))
        counts.dangerousCall += 1;
}
function countFunctionLength(ctx, node) {
    if (!ctx.countLongFunctions)
        return;
    const start = ctx.source.getLineAndCharacterOfPosition(node.getStart(ctx.source)).line;
    const end = ctx.source.getLineAndCharacterOfPosition(node.end).line;
    if (end - start + 1 > ctx.maxLines)
        ctx.counts.longFunction += 1;
}
function isTemplatePart(ts, node) {
    return (ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node));
}
/** Count the page-injection sinks written in one piece of template text. */
function countPageSinks(ctx, text) {
    for (const sink of PAGE_SINKS)
        ctx.counts.dangerousCall += text.match(sink)?.length ?? 0;
}
function visit(ctx, node) {
    const { ts, counts } = ctx;
    if (ts.isCatchClause(node) && node.block.statements.length === 0)
        counts.emptyCatch += 1;
    if (ts.isCallExpression(node))
        countCall(ctx, node);
    if (ts.isNewExpression(node) && isNamed(ts, node.expression, "Function"))
        counts.dangerousCall += 1;
    if (isTemplatePart(ts, node))
        countPageSinks(ctx, node.text);
    if (isFunction(ts, node))
        countFunctionLength(ctx, node);
    ts.forEachChild(node, (child) => { visit(ctx, child); });
}
/**
 * Count smells in one file's text.
 *
 * - `emptyCatch`: a `catch` block with no statements. A comment inside does not make it non-empty.
 * - `requireInFunction`: a `require(...)` call inside a function body rather than at module level.
 * - `longFunction`: a function, method or arrow function longer than `maxFunctionLines`
 *   (not counted when `countLongFunctions` is false).
 * - `dangerousCall`: `eval`, `new Function`, a `child_process` launch (`exec`, `execSync`,
 *   `execFile`, `execFileSync`, `spawn`, `spawnSync`), or a page-injection sink written inside a
 *   template literal: `innerHTML =`, `insertAdjacentHTML(`, `eval(` or `new Function(`. Each
 *   occurrence counts once; a sink in a comment or an ordinary string is not seen.
 *
 * @param ts - The TypeScript compiler API.
 * @param file - File name, used to choose the parser mode.
 * @param text - The file's contents.
 * @param options - Thresholds.
 */
export function measureText(ts, file, text, options = {}) {
    const extension = path.extname(file);
    const kind = extension === ".tsx" ? ts.ScriptKind.TSX : extension === ".jsx" ? ts.ScriptKind.JSX : undefined;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
    const ctx = { ts, source, counts: emptyCounts(), maxLines: options.maxFunctionLines ?? 100, countLongFunctions: options.countLongFunctions ?? true };
    visit(ctx, source);
    return ctx.counts;
}
const MEASURED_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
/**
 * Measure every TypeScript and JavaScript file under the source directories.
 *
 * @param root - The project root.
 * @param options - Source directories and thresholds.
 * @throws {Error} When TypeScript is not installed (see {@link loadTypeScript}), or a source
 *   directory is missing, outside the root or empty (see {@link resolveSourceDirs}).
 */
function recordFileCounts(report, file, counts) {
    if (RULES.every((rule) => counts[rule] === 0))
        return;
    report.files[toPosix(file)] = counts;
    for (const rule of RULES)
        report.totals[rule] += counts[rule];
}
function collectMeasuredFiles(root, dirs) {
    const seen = new Set();
    for (const dir of dirs) {
        const files = listFiles(root, path.join(root, dir), { extensions: MEASURED_EXTENSIONS }).filter((file) => !file.endsWith(".d.ts"));
        requireSourceFiles(dir, files.length);
        for (const file of files)
            seen.add(file);
    }
    return [...seen];
}
function assertLongDirsCovered(longDirs, files) {
    for (const dir of longDirs ?? []) {
        if (!files.some((file) => isUnder(dir, toPosix(file)))) {
            throw new Error(`No measured file under long-function directory: ${dir}`);
        }
    }
}
/** Measure every TypeScript and JavaScript file under the configured source directories. */
export function measureProject(root, options = {}) {
    const ts = loadTypeScript([root]);
    const srcDirs = resolveSourceDirs(root, options.srcDirs, ["src"]);
    const longDirs = options.longFunctionDirs === undefined ? undefined : resolveSourceDirs(root, options.longFunctionDirs, []);
    const files = collectMeasuredFiles(root, srcDirs);
    const filesExpected = reconcileTrackedSourceFiles(root, files, srcDirs, MEASURED_EXTENSIONS);
    const report = { totals: emptyCounts(), files: {}, filesChecked: 0, filesExpected };
    for (const file of files) {
        const countLongFunctions = longDirs === undefined || longDirs.some((dir) => isUnder(dir, toPosix(file)));
        const counts = measureText(ts, file, readSourceFile(root, file), { ...options, countLongFunctions });
        recordFileCounts(report, file, counts);
        report.filesChecked += 1;
    }
    assertLongDirsCovered(longDirs, files);
    return report;
}
