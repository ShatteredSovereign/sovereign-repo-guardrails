/**
 * Dead-export analysis: finds exports that nothing in the repository uses.
 *
 * @packageDocumentation
 */
import type { TypeScriptApi } from "../typescript.js";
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
/** True for files that hold tests, by directory or file-name convention. */
export declare function isTestFile(file: string): boolean;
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
export declare function analyzeExports(ts: TypeScriptApi, files: readonly SourceInput[], options: AnalyzeOptions): DeadExport[];
/** Options for {@link findDeadExports}. */
export interface FindOptions {
    /** Directories (relative to the root) whose exports are examined; `.` is the whole root. Default: `["src"]`. */
    srcDirs?: readonly string[];
    /** Files (relative to the root) that are public entry points, such as `src/index.ts`. */
    entryPoints?: readonly string[];
    /** See {@link AnalyzeOptions.commandCalls}. */
    commandCalls?: readonly string[];
}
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
export declare function findDeadExports(root: string, options?: FindOptions): DeadExport[];
