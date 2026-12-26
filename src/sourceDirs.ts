/**
 * What `--src` (the directories a command examines) means, in one place.
 *
 * A directory that does not exist, or that holds nothing to examine, must stop
 * the command: otherwise a typo makes a check pass by looking at nothing.
 *
 * @packageDocumentation
 */

import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import { MAX_SOURCE_BYTES, readBoundedUtf8 } from "./boundedRead.js";
import { gitTrackedFiles, isInSkippedDir, toPosix } from "./files.js";
import { assertSafeCliPath, isInsideRoot } from "./paths.js";

/** Throws when `target` is not an existing directory. */
function requireDirectory(requested: string, target: string): void {
  const stat = statSync(target, { throwIfNoEntry: false });
  if (stat === undefined) throw new Error(`Source directory not found: ${requested}`);
  if (!stat.isDirectory()) throw new Error(`Source path is not a directory: ${requested}`);
}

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
export function resolveSourceDirs(root: string, requested: readonly string[] | undefined, defaults: readonly string[]): string[] {
  const realRoot = realpathSync.native(root);
  const resolved = new Set<string>();
  for (const dir of requested ?? defaults) {
    assertSafeCliPath(dir, "Source directory");
    const target = path.resolve(realRoot, dir);
    requireDirectory(dir, target);
    const realTarget = realpathSync.native(target);
    if (!isInsideRoot(realRoot, realTarget)) {
      throw new Error(`Source directory is outside the root: ${dir}`);
    }
    const relative = path.relative(realRoot, realTarget);
    resolved.add(toPosix(relative));
  }
  return [...resolved];
}

/** True when `file` (a POSIX path relative to the root) is inside `dir` as {@link resolveSourceDirs} returns it. */
export function isUnder(dir: string, file: string): boolean {
  return dir === "" || file.startsWith(`${dir}/`);
}

/**
 * Fail when a source directory contributes no files.
 *
 * @param dir - A directory from {@link resolveSourceDirs}.
 * @param count - How many analysable files were found under it.
 * @throws {Error} When `count` is zero.
 */
export function requireSourceFiles(dir: string, count: number): void {
  if (count === 0) throw new Error(`No TypeScript or JavaScript files found under source directory: ${dir === "" ? "." : dir}`);
}

function isTrackedCandidate(file: string, dirs: readonly string[], extensions: ReadonlySet<string>): boolean {
  return (
    !file.endsWith(".d.ts") &&
    extensions.has(path.extname(file)) &&
    !isInSkippedDir(file) &&
    dirs.some((dir) => isUnder(dir, file))
  );
}

/**
 * Reconcile walked source files against git's file list when inside a git repository.
 *
 * The list is tracked files plus untracked files that are not gitignored. Throws if
 * any such source file matching `dirs` and `extensions` (outside default skipped
 * directories and `.d.ts` declarations) is missing from `walked`. Returns the
 * authoritative candidate file count.
 */
export function reconcileTrackedSourceFiles(
  root: string,
  walked: readonly string[],
  dirs: readonly string[],
  extensions: ReadonlySet<string>,
): number {
  const tracked = gitTrackedFiles(root);
  if (tracked === null) return walked.length;
  const expected = tracked.filter((file) => isTrackedCandidate(file, dirs, extensions));
  const walkedSet = new Set(walked);
  const missing = expected.filter((file) => !walkedSet.has(file));
  if (missing.length > 0) {
    const preview = missing.slice(0, 10).join(", ");
    const suffix = missing.length > 10 ? `, and ${String(missing.length - 10)} more` : "";
    throw new Error(
      `Incomplete source file scan: checked ${String(walked.length)} of ${String(expected.length)} tracked source files; ${String(missing.length)} missing (${preview}${suffix}).`,
    );
  }
  return Math.max(walked.length, expected.length);
}

/** Read one source file as UTF-8, failing closed with a clear message on any read error. */
export function readSourceFile(root: string, file: string): string {
  try {
    return readBoundedUtf8(path.join(root, file), MAX_SOURCE_BYTES);
  } catch (error) {
    throw new Error(`Could not read source file ${file}: ${(error as Error).message}`, { cause: error });
  }
}
