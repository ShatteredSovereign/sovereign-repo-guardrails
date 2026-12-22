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
/** Convert a path to forward slashes, so output is the same on every platform. */
export declare function toPosix(file: string): string;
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
export declare function listFiles(root: string, dir: string, options?: ListOptions): string[];
/**
 * List the files tracked by git in `root`, as POSIX paths relative to it.
 *
 * @returns The paths, or `null` when `root` is not a git work tree or git is not available.
 */
export declare function gitTrackedFiles(root: string): string[] | null;
export {};
