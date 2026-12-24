/**
 * File discovery shared by the commands.
 *
 * @packageDocumentation
 */

import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import type { Dirent } from "node:fs";
import path from "node:path";

/** Directory names that are never searched. */
const DEFAULT_SKIP_DIRS: ReadonlySet<string> = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "out",
  "coverage",
]);

/** Options for {@link listFiles}. */
interface ListOptions {
  /** Directory names to skip. Default: {@link DEFAULT_SKIP_DIRS}. */
  skipDirs?: ReadonlySet<string>;
  /** When set, only files whose extension is in this set are returned (for example `.ts`). */
  extensions?: ReadonlySet<string>;
  /**
   * Also list symbolic links and other entries that are not regular files or directories
   * (sockets, named pipes), without following or opening them, so the caller can count
   * them as skipped. By default they are left out. Extension filters still apply.
   */
  includeSpecial?: boolean;
}

/** Convert a path to forward slashes, so output is the same on every platform. */
export function toPosix(file: string): string {
  return file.split(path.sep).join("/");
}

/** True for a regular file, and for anything else only when the caller asked for special entries. */
function isListed(entry: Dirent, options: ListOptions): boolean {
  return entry.isFile() || options.includeSpecial === true;
}

/**
 * Recursively list the files under `dir`, as POSIX paths relative to `root`,
 * sorted. A directory that cannot be read is treated as empty. Symbolic links are
 * never followed: a link to a directory is not entered, so a link cannot make the
 * walk loop or leave the root.
 *
 * @param root - The path the results are relative to.
 * @param dir - The directory to walk (absolute, or relative to the working directory).
 * @param options - Skip and filter rules.
 */
const GIT_LS_TIMEOUT_MS = 60_000;

function matchesExtension(name: string, extensions: ReadonlySet<string> | undefined): boolean {
  return extensions === undefined || extensions.has(path.extname(name));
}

function readDirEntries(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return []; // Unreadable or missing directories are skipped by design.
  }
}

function shouldRecordEntry(entry: Dirent, options: ListOptions): boolean {
  return isListed(entry, options) && matchesExtension(entry.name, options.extensions);
}

function walkDir(root: string, current: string, options: ListOptions, found: string[]): void {
  const skipDirs = options.skipDirs ?? DEFAULT_SKIP_DIRS;
  for (const entry of readDirEntries(current)) {
    const full = path.join(current, entry.name);
    if (entry.isDirectory()) {
      if (!skipDirs.has(entry.name)) walkDir(root, full, options, found);
    } else if (shouldRecordEntry(entry, options)) {
      found.push(toPosix(path.relative(root, full)));
    }
  }
}

/** Recursively list files under `dir` as sorted POSIX paths relative to `root`, never following symlinks. */
export function listFiles(root: string, dir: string, options: ListOptions = {}): string[] {
  const found: string[] = [];
  walkDir(root, dir, options, found);
  return found.sort();
}

/**
 * List the files tracked by git in `root`, as POSIX paths relative to it.
 *
 * @returns The paths, or `null` when `root` is not a git work tree or git is not available.
 */
export function gitTrackedFiles(root: string): string[] | null {
  try {
    const stdout = execFileSync("git", ["ls-files", "-z"], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      timeout: GIT_LS_TIMEOUT_MS,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return stdout.split("\0").filter((entry) => entry !== "");
  } catch {
    return null; // Not a repository, or git is missing: the caller falls back to a directory walk.
  }
}
