/**
 * File discovery shared by the commands.
 *
 * @packageDocumentation
 */
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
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
/** True for a regular file, and for anything else only when the caller asked for special entries. */
function isListed(entry, options) {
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
export function listFiles(root, dir, options = {}) {
    const skipDirs = options.skipDirs ?? DEFAULT_SKIP_DIRS;
    const found = [];
    const walk = (current) => {
        let entries;
        try {
            entries = readdirSync(current, { withFileTypes: true });
        }
        catch {
            return; // Unreadable or missing directories are skipped by design.
        }
        for (const entry of entries) {
            const full = path.join(current, entry.name);
            if (entry.isDirectory()) {
                if (!skipDirs.has(entry.name))
                    walk(full);
            }
            else if (isListed(entry, options) && (!options.extensions || options.extensions.has(path.extname(entry.name)))) {
                found.push(toPosix(path.relative(root, full)));
            }
        }
    };
    walk(dir);
    return found.sort();
}
/**
 * List the files tracked by git in `root`, as POSIX paths relative to it.
 *
 * @returns The paths, or `null` when `root` is not a git work tree or git is not available.
 */
export function gitTrackedFiles(root) {
    try {
        const stdout = execFileSync("git", ["ls-files", "-z"], {
            cwd: root,
            encoding: "utf8",
            maxBuffer: 256 * 1024 * 1024,
            stdio: ["ignore", "pipe", "ignore"],
        });
        return stdout.split("\0").filter((entry) => entry !== "");
    }
    catch {
        return null; // Not a repository, or git is missing: the caller falls back to a directory walk.
    }
}
