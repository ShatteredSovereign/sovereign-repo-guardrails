/**
 * What `--src` (the directories a command examines) means, in one place.
 *
 * A directory that does not exist, or that holds nothing to examine, must stop
 * the command: otherwise a typo makes a check pass by looking at nothing.
 *
 * @packageDocumentation
 */
/**
 * Turn the requested source directories into paths relative to `root`.
 *
 * Each result is a POSIX path in the file system's own letter case (so `SRC`
 * finds `src` on Windows and macOS, where the names are the same directory). The
 * root itself is the empty string, which is what `.` means.
 *
 * @param root - The project root.
 * @param requested - The directories as the user wrote them; `undefined` means `defaults`.
 * @param defaults - The directories to use when none were requested.
 * @returns Distinct relative directories, in the order given.
 * @throws {Error} When a directory is missing, is not a directory, or is outside `root`.
 */
export declare function resolveSourceDirs(root: string, requested: readonly string[] | undefined, defaults: readonly string[]): string[];
/** True when `file` (a POSIX path relative to the root) is inside `dir` as {@link resolveSourceDirs} returns it. */
export declare function isUnder(dir: string, file: string): boolean;
/**
 * Fail when a source directory contributes no files.
 *
 * @param dir - A directory from {@link resolveSourceDirs}.
 * @param count - How many analysable files were found under it.
 * @throws {Error} When `count` is zero.
 */
export declare function requireSourceFiles(dir: string, count: number): void;
/**
 * Reconcile walked source files against git's file list when inside a git repository.
 *
 * The list is tracked files plus untracked files that are not gitignored. Throws if
 * any such source file matching `dirs` and `extensions` (outside default skipped
 * directories and `.d.ts` declarations) is missing from `walked`. Returns the
 * authoritative candidate file count.
 */
export declare function reconcileTrackedSourceFiles(root: string, walked: readonly string[], dirs: readonly string[], extensions: ReadonlySet<string>): number;
/** Read one source file as UTF-8, failing closed with a clear message on any read error. */
export declare function readSourceFile(root: string, file: string): string;
