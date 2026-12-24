/**
 * File discovery shared by the commands.
 *
 * @packageDocumentation
 */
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
/** Options for {@link gitTrackedFiles}. */
export interface GitTrackedFilesOptions {
    /** Maximum stdout buffer in bytes for `git ls-files`. Default: 256 MiB. */
    maxBuffer?: number;
    /** Timeout in milliseconds for `git ls-files`. Default: 60,000. */
    timeoutMs?: number;
    /** Injected git command runner, for deterministic testing of git errors. */
    exec?: (args: readonly string[], options: {
        cwd: string;
        maxBuffer: number;
        timeout: number;
    }) => string;
}
/** Convert a path to forward slashes, so output is the same on every platform. */
export declare function toPosix(file: string): string;
/** True when any directory segment of a POSIX relative path is in `skipDirs`. */
export declare function isInSkippedDir(posixPath: string, skipDirs?: ReadonlySet<string>): boolean;
/**
 * Recursively list files under `dir` as sorted POSIX paths relative to `root`, never
 * following symlinks. Throws if `dir` or any walked subdirectory cannot be read.
 */
export declare function listFiles(root: string, dir: string, options?: ListOptions): string[];
/**
 * List the files git knows about in `root`, as POSIX paths relative to it:
 * tracked files, plus untracked files that are not excluded by `.gitignore`
 * (or the other standard exclude sources).
 *
 * Returns `null` only when `root` is genuinely outside a git work tree. Inside a
 * git repository, any `git ls-files` failure (such as `ENOBUFS`, timeout, missing
 * `git`, or a corrupt index) throws instead of falling back silently.
 */
export declare function gitTrackedFiles(root: string, options?: GitTrackedFilesOptions): string[] | null;
export {};
