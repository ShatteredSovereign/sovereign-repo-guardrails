/**
 * Code-smell counts for a ratchet: a count that may fall but must not rise.
 *
 * @packageDocumentation
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import type { CallExpression, Node, SourceFile } from "typescript";
import { listFiles, toPosix } from "../files.js";
import { requireSourceFiles, resolveSourceDirs } from "../sourceDirs.js";
import { loadTypeScript } from "../typescript.js";
import type { TypeScriptApi } from "../typescript.js";

/** The measured smells. */
export const RULES = ["emptyCatch", "requireInFunction", "longFunction", "dangerousCall"] as const;

/** One of {@link RULES}. */
export type Rule = (typeof RULES)[number];

/** Counts per rule. */
export type Counts = Record<Rule, number>;

/** Measurements for a set of files. */
export interface SmellReport {
  /** Sum over all files. */
  totals: Counts;
  /** Counts per file, only for files with at least one smell. */
  files: Record<string, Counts>;
}

/** Options for measuring. */
export interface MeasureOptions {
  /** A function longer than this many lines is a smell. Default: 100. */
  maxFunctionLines?: number;
}

const PROCESS_CALLS: ReadonlySet<string> = new Set(["exec", "execSync", "execFile", "execFileSync", "spawn", "spawnSync"]);
const PROCESS_MODULES: ReadonlySet<string> = new Set(["child_process", "childProcess", "cp"]);

/** A zeroed {@link Counts}. */
function emptyCounts(): Counts {
  return { emptyCatch: 0, requireInFunction: 0, longFunction: 0, dangerousCall: 0 };
}

interface Context {
  ts: TypeScriptApi;
  source: SourceFile;
  counts: Counts;
  maxLines: number;
}

function isFunction(ts: TypeScriptApi, node: Node): boolean {
  return (
    ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node) || ts.isGetAccessor(node) || ts.isSetAccessor(node)
  );
}

function insideFunction(ts: TypeScriptApi, node: Node): boolean {
  let current: Node = node;
  while (!ts.isSourceFile(current)) {
    current = current.parent;
    if (isFunction(ts, current)) return true;
  }
  return false;
}

function isProcessLaunch(ts: TypeScriptApi, callee: Node): boolean {
  if (ts.isIdentifier(callee)) return PROCESS_CALLS.has(callee.text);
  return (
    ts.isPropertyAccessExpression(callee) && PROCESS_CALLS.has(callee.name.text) &&
    ts.isIdentifier(callee.expression) && PROCESS_MODULES.has(callee.expression.text)
  );
}

function isNamed(ts: TypeScriptApi, node: Node, name: string): boolean {
  return ts.isIdentifier(node) && node.text === name;
}

function countCall(ctx: Context, node: CallExpression): void {
  const { ts, counts } = ctx;
  const callee = node.expression;
  if (isNamed(ts, callee, "require") && insideFunction(ts, node)) counts.requireInFunction += 1;
  if (isNamed(ts, callee, "eval") || isProcessLaunch(ts, callee)) counts.dangerousCall += 1;
}

function countFunctionLength(ctx: Context, node: Node): void {
  const start = ctx.source.getLineAndCharacterOfPosition(node.getStart(ctx.source)).line;
  const end = ctx.source.getLineAndCharacterOfPosition(node.end).line;
  if (end - start + 1 > ctx.maxLines) ctx.counts.longFunction += 1;
}

function visit(ctx: Context, node: Node): void {
  const { ts, counts } = ctx;
  if (ts.isCatchClause(node) && node.block.statements.length === 0) counts.emptyCatch += 1;
  if (ts.isCallExpression(node)) countCall(ctx, node);
  if (ts.isNewExpression(node) && isNamed(ts, node.expression, "Function")) counts.dangerousCall += 1;
  if (isFunction(ts, node)) countFunctionLength(ctx, node);
  ts.forEachChild(node, (child) => { visit(ctx, child); });
}

/**
 * Count smells in one file's text.
 *
 * - `emptyCatch`: a `catch` block with no statements. A comment inside does not make it non-empty.
 * - `requireInFunction`: a `require(...)` call inside a function body rather than at module level.
 * - `longFunction`: a function, method or arrow function longer than `maxFunctionLines`.
 * - `dangerousCall`: `eval`, `new Function`, or a `child_process` launch (`exec`, `spawn` and variants).
 *
 * @param ts - The TypeScript compiler API.
 * @param file - File name, used to choose the parser mode.
 * @param text - The file's contents.
 * @param options - Thresholds.
 */
export function measureText(ts: TypeScriptApi, file: string, text: string, options: MeasureOptions = {}): Counts {
  const extension = path.extname(file);
  const kind = extension === ".tsx" ? ts.ScriptKind.TSX : extension === ".jsx" ? ts.ScriptKind.JSX : undefined;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const ctx: Context = { ts, source, counts: emptyCounts(), maxLines: options.maxFunctionLines ?? 100 };
  visit(ctx, source);
  return ctx.counts;
}

/** Options for {@link measureProject}. */
export interface ProjectOptions extends MeasureOptions {
  /** Directories (relative to the root) to measure; `.` is the whole root. Default: `["src"]`. */
  srcDirs?: readonly string[];
}

const MEASURED_EXTENSIONS: ReadonlySet<string> = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);

/**
 * Measure every TypeScript and JavaScript file under the source directories.
 *
 * @param root - The project root.
 * @param options - Source directories and thresholds.
 * @throws {Error} When TypeScript is not installed (see {@link loadTypeScript}), or a source
 *   directory is missing, outside the root or empty (see {@link resolveSourceDirs}).
 */
export function measureProject(root: string, options: ProjectOptions = {}): SmellReport {
  const ts = loadTypeScript([root]);
  const report: SmellReport = { totals: emptyCounts(), files: {} };
  const seen = new Set<string>();
  for (const dir of resolveSourceDirs(root, options.srcDirs, ["src"])) {
    const files = listFiles(root, path.join(root, dir), { extensions: MEASURED_EXTENSIONS }).filter((file) => !file.endsWith(".d.ts"));
    requireSourceFiles(dir, files.length);
    for (const file of files) {
      if (seen.has(file)) continue;
      seen.add(file);
      const counts = measureText(ts, file, readFileSync(path.join(root, file), "utf8"), options);
      if (RULES.every((rule) => counts[rule] === 0)) continue;
      report.files[toPosix(file)] = counts;
      for (const rule of RULES) report.totals[rule] += counts[rule];
    }
  }
  return report;
}
