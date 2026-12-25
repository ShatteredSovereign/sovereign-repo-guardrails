/**
 * Dead-export analysis: finds exports that nothing in the repository uses.
 *
 * @packageDocumentation
 */

import path from "node:path";
import { listFiles, toPosix } from "../files.js";
import { isUnder, readSourceFile, reconcileTrackedSourceFiles, requireSourceFiles, resolveSourceDirs } from "../sourceDirs.js";
import { loadTypeScript } from "../typescript.js";
import type { TypeScriptApi } from "../typescript.js";
import { extractFacts } from "./facts.js";
import type { ExportedName, FileFacts } from "./facts.js";
import { resolveSpecifier } from "./resolve.js";
import { loadTsconfigPaths } from "./tsconfig.js";
import type { TsconfigPaths } from "./tsconfig.js";

/** How an export is (not) used. */
export type DeadExportCategory = "unused" | "tests-only" | "own-file-only" | "command-only";

/** An export that no production code in another file imports. */
export interface DeadExport {
  /** Path of the declaring file. */
  file: string;
  /** The export's name. */
  name: string;
  /** 1-based line of the declaration. */
  line: number;
  /**
   * `unused`: nothing uses it. `tests-only`: only test files import it. `own-file-only`: used only
   * inside its own file, so the `export` keyword is unnecessary. `command-only`: no code imports it,
   * but its name is registered as an editor command (`registerCommand("name", …)`). That is not dead
   * and not proof of use: it needs a human to confirm the command is real and wired up.
   */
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
  /**
   * Names of the calls that register an editor command, such as `registerCommand`. An export whose
   * name is the first string argument of such a call in another production file, and which nothing
   * imports, is reported as `command-only`. Default: `["registerCommand"]`; an empty list turns this off.
   */
  commandCalls?: readonly string[];
  /** Optional tsconfig `baseUrl` and `paths` mappings for resolving aliased imports. */
  tsconfigPaths?: TsconfigPaths;
}

const DEFAULT_COMMAND_CALLS: readonly string[] = ["registerCommand"];

const TEST_FILE = /(^|\/)(__tests__|tests?)\/|\.(test|spec)\.[cm]?[jt]sx?$/;

/** True for files that hold tests, by directory or file-name convention. */
export function isTestFile(file: string): boolean {
  const normalized = file.replaceAll("\\", "/");
  return TEST_FILE.test(normalized);
}

interface UseFlags {
  prod: boolean;
  test: boolean;
}

/** Which kinds of file use each export of each file. */
type UseMap = Map<string, Map<string, UseFlags>>;

/** Record that `target`'s export `name` is used by the kinds of file in `flags`. Returns true when that is new. */
function markUsed(uses: UseMap, target: string, name: string, flags: UseFlags): boolean {
  const byName = uses.get(target) ?? new Map<string, UseFlags>();
  const current = byName.get(name) ?? { prod: false, test: false };
  const changed = (flags.prod && !current.prod) || (flags.test && !current.test);
  byName.set(name, { prod: current.prod || flags.prod, test: current.test || flags.test });
  uses.set(target, byName);
  return changed;
}

function collectFacts(
  ts: TypeScriptApi,
  files: readonly SourceInput[],
  commandCalls: ReadonlySet<string>,
  tsconfigPaths?: TsconfigPaths,
): { facts: Map<string, FileFacts>; uses: UseMap } {
  const known = new Set(files.map((file) => file.path));
  const facts = new Map<string, FileFacts>();
  const uses: UseMap = new Map();
  for (const file of files) {
    const fileFacts = extractFacts({ ts, filePath: file.path, text: file.text, resolve: (specifier) => resolveSpecifier(known, file.path, specifier, tsconfigPaths), commandCalls });
    facts.set(file.path, fileFacts);
    const fromTest = isTestFile(file.path);
    for (const { target, name } of fileFacts.references.filter((ref) => ref.target !== file.path)) {
      markUsed(uses, target, name, { prod: !fromTest, test: fromTest });
    }
  }
  return { facts, uses };
}

/** An entry-point barrel is a public API, so everything it re-exports counts as used. */
function markEntryReexports(facts: ReadonlyMap<string, FileFacts>, uses: UseMap, entryPoints: ReadonlySet<string>): void {
  for (const [file, fileFacts] of facts) {
    if (!entryPoints.has(file)) continue;
    const flags = { prod: !isTestFile(file), test: isTestFile(file) };
    for (const target of fileFacts.starReexports) markUsed(uses, target, "*", flags);
    for (const reexport of fileFacts.namedReexports) markUsed(uses, reexport.target, reexport.source, flags);
  }
}

/** Pass what is used of one barrel on to the files it re-exports. Returns true when that is new. */
function propagateStarUses(
  uses: UseMap,
  target: string,
  used: readonly [string, UseFlags][],
  shadowed: ReadonlySet<string>,
): boolean {
  let changed = false;
  for (const [name, flags] of used) {
    if (name !== "default" && !shadowed.has(name) && markUsed(uses, target, name, flags)) changed = true;
  }
  return changed;
}

function passOnUses(file: string, fileFacts: FileFacts, uses: UseMap): boolean {
  const shadowed = new Set([
    ...fileFacts.exports.map((exported) => exported.name),
    ...fileFacts.namedReexports.map((reexport) => reexport.exposed),
  ]);
  const used = [...(uses.get(file) ?? [])];
  let changed = false;
  for (const target of fileFacts.starReexports) {
    if (propagateStarUses(uses, target, used, shadowed)) changed = true;
  }
  for (const reexport of fileFacts.namedReexports) {
    const flags = combinedFlags(uses.get(file), reexport.exposed);
    if (flags !== undefined && markUsed(uses, reexport.target, reexport.source, flags)) changed = true;
  }
  return changed;
}

/**
 * Follow re-export barrels, named (`export { a } from`, `export { a as b } from`) and `export *`.
 * A barrel does not use what it re-exports: a name is used
 * only when something imports it from the barrel, and that use passes on to the file
 * the name comes from (a name the barrel declares itself stays its own, and `default`
 * is never re-exported by `export *`). An entry-point barrel is a public API, so
 * everything it re-exports counts as used. Repeats until nothing changes, so chains and
 * cycles of barrels settle; each pass only adds flags, so it ends.
 */
function followReexports(facts: ReadonlyMap<string, FileFacts>, uses: UseMap, entryPoints: ReadonlySet<string>): void {
  markEntryReexports(facts, uses, entryPoints);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [file, fileFacts] of facts) if (passOnUses(file, fileFacts, uses)) changed = true;
  }
}

/** How `name` (or anything, through `*`) is used in the given file's use map; `undefined` when it is not used. */
function combinedFlags(byName: Map<string, UseFlags> | undefined, name: string): UseFlags | undefined {
  const exact = byName?.get(name);
  const all = byName?.get("*");
  if (exact === undefined && all === undefined) return undefined;
  return { prod: exact?.prod === true || all?.prod === true, test: exact?.test === true || all?.test === true };
}

/** Names registered as editor commands, with the production files that register them. */
function commandRegistrations(facts: ReadonlyMap<string, FileFacts>): Map<string, Set<string>> {
  const registered = new Map<string, Set<string>>();
  for (const [file, fileFacts] of facts) {
    if (isTestFile(file)) continue;
    for (const name of fileFacts.commandNames) registered.set(name, (registered.get(name) ?? new Set<string>()).add(file));
  }
  return registered;
}

/** The category of an export, or `null` when production code in another file uses it. */
interface CategoriseInput {
  readonly exported: ExportedName;
  readonly declaring: string;
  readonly facts: FileFacts;
  readonly byName: Map<string, UseFlags> | undefined;
  readonly registeredBy: ReadonlySet<string> | undefined;
}

function categorise({ exported, declaring, facts, byName, registeredBy }: CategoriseInput): DeadExportCategory | null {
  const flagged = [byName?.get(exported.name), byName?.get("*")];
  if (flagged.some((flags) => flags?.prod)) return null;
  if ([...(registeredBy ?? [])].some((file) => file !== declaring)) return "command-only";
  if (flagged.some((flags) => flags?.test)) return "tests-only";
  return (facts.ownUses.get(exported.local) ?? 0) > 0 ? "own-file-only" : "unused";
}

function collectDeadForFile(
  file: string,
  fileFacts: FileFacts,
  byName: Map<string, UseFlags> | undefined,
  registrations: ReadonlyMap<string, ReadonlySet<string>>,
): DeadExport[] {
  const out: DeadExport[] = [];
  for (const exported of fileFacts.exports) {
    const category = categorise({ exported, declaring: file, facts: fileFacts, byName, registeredBy: registrations.get(exported.name) });
    if (category !== null) out.push({ file, name: exported.name, line: exported.line, category });
  }
  return out;
}

/**
 * Find exports that are never used by production code in another file.
 *
 * A re-export is never a use by itself, whether it names its exports (`export { a } from`,
 * `export { a as b } from`) or re-exports everything (`export * from`): each name is followed
 * through barrels, chains and cycles to a file that really imports it, and a name nobody
 * imports stays reported. Mark a barrel or `package.json` entry file as an entry point to
 * exempt its own exports and count everything it re-exports as used.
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
  const entryPoints = options.entryPoints ?? new Set<string>();
  const { facts, uses } = collectFacts(ts, files, new Set(options.commandCalls ?? DEFAULT_COMMAND_CALLS), options.tsconfigPaths);
  followReexports(facts, uses, entryPoints);
  const registrations = commandRegistrations(facts);
  const examined = files.filter(
    (file) => options.isSource(file.path) && !isTestFile(file.path) && !entryPoints.has(file.path),
  );
  const dead: DeadExport[] = [];
  for (const file of examined) {
    const fileFacts = facts.get(file.path) as FileFacts;
    dead.push(...collectDeadForFile(file.path, fileFacts, uses.get(file.path), registrations));
  }
  return dead.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

/** Options for {@link findDeadExports}. */
export interface FindOptions {
  /** Directories (relative to the root) whose exports are examined; `.` is the whole root. Default: `["src"]`. */
  srcDirs?: readonly string[];
  /** Files (relative to the root) that are public entry points, such as `src/index.ts`. */
  entryPoints?: readonly string[];
  /** See {@link AnalyzeOptions.commandCalls}. */
  commandCalls?: readonly string[];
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
  const files = listFiles(root, root, { extensions: ANALYSED_EXTENSIONS }).filter((file) => !file.endsWith(".d.ts"));
  reconcileTrackedSourceFiles(root, files, srcDirs, ANALYSED_EXTENSIONS);
  const inputs = files.map((file) => ({ path: file, text: readSourceFile(root, file) }));
  for (const dir of srcDirs) requireSourceFiles(dir, inputs.filter((input) => isUnder(dir, input.path)).length);
  const tsconfigPaths = loadTsconfigPaths(root);
  return analyzeExports(ts, inputs, {
    isSource: (file) => srcDirs.some((dir) => isUnder(dir, file)),
    entryPoints: new Set((options.entryPoints ?? []).map((entry) => toPosix(path.normalize(entry)))),
    ...(options.commandCalls ? { commandCalls: options.commandCalls } : {}),
    ...(tsconfigPaths !== undefined ? { tsconfigPaths } : {}),
  });
}
