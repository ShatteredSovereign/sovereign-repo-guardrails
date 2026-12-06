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
import { toPosix } from "./files.js";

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
    const target = path.resolve(realRoot, dir);
    requireDirectory(dir, target);
    const relative = path.relative(realRoot, realpathSync.native(target));
    if (relative.split(path.sep)[0] === ".." || path.isAbsolute(relative)) {
      throw new Error(`Source directory is outside the root: ${dir}`);
    }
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
