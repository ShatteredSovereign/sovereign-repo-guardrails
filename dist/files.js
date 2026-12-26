/**
 * File discovery shared by the commands.
 *
 * @packageDocumentation
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { assertSafeRelativePath } from "./paths.js";
/** Directory names that are never searched. */
const DEFAULT_SKIP_DIRS = new Set([
    "node_modules",
    ".git",
    "dist",
    "build",
    "out",
    "coverage",
]);
/** Convert a path to forward slashes, so output is the same on every platform. */
export function toPosix(file) {
    return file.split(path.sep).join("/");
}
/** True when any directory segment of a POSIX relative path is in `skipDirs`. */
export function isInSkippedDir(posixPath, skipDirs = DEFAULT_SKIP_DIRS) {
    return posixPath.split("/").slice(0, -1).some((segment) => skipDirs.has(segment));
}
/** True for a regular file, and for anything else only when the caller asked for special entries. */
function isListed(entry, options) {
    return entry.isFile() || options.includeSpecial === true;
}
const DEFAULT_GIT_MAX_BUFFER = 256 * 1024 * 1024;
const GIT_LS_TIMEOUT_MS = 60_000;
function matchesExtension(name, extensions) {
    return extensions === undefined || extensions.has(path.extname(name));
}
function readDirEntries(dir) {
    try {
        return readdirSync(dir, { withFileTypes: true });
    }
    catch (error) {
        throw new Error(`Could not read directory ${dir}: ${error.message}`, { cause: error });
    }
}
function shouldRecordEntry(entry, options) {
    return isListed(entry, options) && matchesExtension(entry.name, options.extensions);
}
function walkDir(root, current, options, found) {
    const skipDirs = options.skipDirs ?? DEFAULT_SKIP_DIRS;
    for (const entry of readDirEntries(current)) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
            if (!skipDirs.has(entry.name))
                walkDir(root, full, options, found);
        }
        else if (shouldRecordEntry(entry, options)) {
            found.push(toPosix(path.relative(root, full)));
        }
    }
}
/**
 * Recursively list files under `dir` as sorted POSIX paths relative to `root`, never
 * following symlinks. Throws if `dir` or any walked subdirectory cannot be read.
 */
export function listFiles(root, dir, options = {}) {
    const found = [];
    walkDir(root, dir, options, found);
    return found.sort();
}
function hasGitMarker(root) {
    let current = path.resolve(root);
    for (;;) {
        if (existsSync(path.join(current, ".git")))
            return true;
        const parent = path.dirname(current);
        if (parent === current)
            return false;
        current = parent;
    }
}
function defaultGitExec(args, options) {
    return execFileSync("git", args, {
        cwd: options.cwd,
        encoding: "utf8",
        maxBuffer: options.maxBuffer,
        timeout: options.timeout,
        stdio: ["ignore", "pipe", "pipe"],
    });
}
function formatGitFailure(root, error) {
    const err = error;
    const stderr = typeof err.stderr === "string" ? err.stderr.trim() : "";
    const detail = stderr !== "" ? stderr : err.message;
    return `git ls-files failed in ${root}: ${detail}`;
}
/** Split NUL-delimited `git ls-files -z` output, dropping empty records and later duplicates. */
function uniqueNulPaths(stdout) {
    const seen = new Set();
    const files = [];
    for (const entry of stdout.split("\0")) {
        if (entry === "" || seen.has(entry))
            continue;
        assertSafeRelativePath(entry, "git listing");
        seen.add(entry);
        files.push(entry);
    }
    return files;
}
/**
 * List the files git knows about in `root`, as POSIX paths relative to it:
 * tracked files, plus untracked files that are not excluded by `.gitignore`
 * (or the other standard exclude sources).
 *
 * Returns `null` only when `root` is genuinely outside a git work tree. Inside a
 * git repository, any `git ls-files` failure (such as `ENOBUFS`, timeout, missing
 * `git`, or a corrupt index) throws instead of falling back silently.
 */
export function gitTrackedFiles(root, options = {}) {
    if (!hasGitMarker(root))
        return null;
    const runner = options.exec ?? defaultGitExec;
    const maxBuffer = options.maxBuffer ?? DEFAULT_GIT_MAX_BUFFER;
    const timeout = options.timeoutMs ?? GIT_LS_TIMEOUT_MS;
    try {
        const stdout = runner(["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
            cwd: root,
            maxBuffer,
            timeout,
        });
        return uniqueNulPaths(stdout);
    }
    catch (error) {
        throw new Error(formatGitFailure(root, error), { cause: error });
    }
}
