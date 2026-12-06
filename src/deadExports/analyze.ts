/**
 * Dead-export analysis: finds exports that nothing in the repository uses.
 *
 * @packageDocumentation
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { listFiles, toPosix } from "../files.js";
import { isUnder, requireSourceFiles, resolveSourceDirs } from "../sourceDirs.js";
import { loadTypeScript } from "../typescript.js";
import type { TypeScriptApi } from "../typescript.js";
import { extractFacts } from "./facts.js";
import type { ExportedName, FileFacts } from "./facts.js";
import { resolveSpecifier } from "./resolve.js";

/** How an export is (not) used. */
export type DeadExportCategory = "unused" | "tests-only" | "own-file-only";

/** An export that no production code in another file uses. */
export interface DeadExport {
  /** Path of the declaring file. */
  file: string;
  /** The export's name. */
  name: string;
  /** 1-based line of the declaration. */
  line: number;
  /** `unused`: nothing uses it. `tests-only`: only test files import it. `own-file-only`: used only inside its own file, so the `export` keyword is unnecessary. */
  category: DeadExportCategory;
}

/** A source file's path and contents. */
export interface SourceInput {
  /** POSIX path relative to the project root. */
  path: string;
  /** File contents. */
  text: string;
}

/** Options for {@link analyzeExports}. */
export interface AnalyzeOptions {
  /** Decides which files' exports are examined. References are collected from every input file. */
  isSource: (file: string) => boolean;
  /** Files whose exports are the package's public API and are never reported. */
  entryPoints?: ReadonlySet<string>;
}

const TEST_FILE = /(^|\/)(__tests__|tests?)\/|\.(test|spec)\.[cm]?[jt]sx?$/;

/** True for files that hold tests, by directory or file-name convention. */
export function isTestFile(file: string): boolean {
  return TEST_FILE.test(file);
}

interface UseFlags {
  prod: boolean;
  test: boolean;
}

/** Which kinds of file use each export of each file. */
type UseMap = Map<string, Map<string, UseFlags>>;

function collectFacts(ts: TypeScriptApi, files: readonly SourceInput[]): { facts: Map<string, FileFacts>; uses: UseMap } {
  const known = new Set(files.map((file) => file.path));
  const facts = new Map<string, FileFacts>();
  const uses: UseMap = new Map();
  for (const file of files) {
    const fileFacts = extractFacts(ts, file.path, file.text, (specifier) => resolveSpecifier(known, file.path, specifier));
    facts.set(file.path, fileFacts);
    const fromTest = isTestFile(file.path);
    for (const { target, name } of fileFacts.references.filter((ref) => ref.target !== file.path)) {
      const byName = uses.get(target) ?? new Map<string, UseFlags>();
      const flags = byName.get(name) ?? { prod: false, test: false };
      if (fromTest) flags.test = true;
      else flags.prod = true;
      byName.set(name, flags);
      uses.set(target, byName);
    }
  }
  return { facts, uses };
}

/** The category of an export, or `null` when production code in another file uses it. */
function categorise(exported: ExportedName, facts: FileFacts, byName: Map<string, UseFlags> | undefined): DeadExportCategory | null {
  const flagged = [byName?.get(exported.name), byName?.get("*")];
  if (flagged.some((flags) => flags?.prod)) return null;
  if (flagged.some((flags) => flags?.test)) return "tests-only";
  return (facts.ownUses.get(exported.local) ?? 0) > 0 ? "own-file-only" : "unused";
}

/**
 * Find exports that are never used by production code in another file.
 *
 * A barrel that re-exports a name counts as a use of it. Mark a barrel or
 * `package.json` entry file as an entry point to exempt its own exports.
 *
 * @param ts - The TypeScript compiler API.
 * @param files - Every file to analyse. References are read from all of them.
 * @param options - Which files are examined and which are entry points.
 * @returns Dead exports in file and line order.
 */
export function analyzeExports(
  ts: TypeScriptApi,
  files: readonly SourceInput[],
  options: AnalyzeOptions,
): DeadExport[] {
  const { facts, uses } = collectFacts(ts, files);
  const examined = files.filter(
    (file) => options.isSource(file.path) && !isTestFile(file.path) && !options.entryPoints?.has(file.path),
  );
  const dead: DeadExport[] = [];
  for (const file of examined) {
    const fileFacts = facts.get(file.path) as FileFacts;
    for (const exported of fileFacts.exports) {
      const category = categorise(exported, fileFacts, uses.get(file.path));
      if (category !== null) dead.push({ file: file.path, name: exported.name, line: exported.line, category });
    }
  }
  return dead.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

/** Options for {@link findDeadExports}. */
export interface FindOptions {
  /** Directories (relative to the root) whose exports are examined; `.` is the whole root. Default: `["src"]`. */
  srcDirs?: readonly string[];
  /** Files (relative to the root) that are public entry points, such as `src/index.ts`. */
  entryPoints?: readonly string[];
}

const ANALYSED_EXTENSIONS: ReadonlySet<string> = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);

/**
 * Analyse a project on disk. Every TypeScript and JavaScript file under `root`
 * (outside `node_modules` and build output) supplies references; exports are
 * examined only in `srcDirs`.
 *
 * @param root - The project root.
 * @param options - Source directories and entry points.
 * @throws {Error} When TypeScript is not installed (see {@link loadTypeScript}), or a source
 *   directory is missing, outside the root or empty (see {@link resolveSourceDirs}).
 */
export function findDeadExports(root: string, options: FindOptions = {}): DeadExport[] {
  const ts = loadTypeScript([root]);
  const srcDirs = resolveSourceDirs(root, options.srcDirs, ["src"]);
  const inputs = listFiles(root, root, { extensions: ANALYSED_EXTENSIONS })
    .filter((file) => !file.endsWith(".d.ts"))
    .map((file) => ({ path: file, text: readFileSync(path.join(root, file), "utf8") }));
  for (const dir of srcDirs) requireSourceFiles(dir, inputs.filter((input) => isUnder(dir, input.path)).length);
  return analyzeExports(ts, inputs, {
    isSource: (file) => srcDirs.some((dir) => isUnder(dir, file)),
    entryPoints: new Set((options.entryPoints ?? []).map((entry) => toPosix(path.normalize(entry)))),
  });
}
