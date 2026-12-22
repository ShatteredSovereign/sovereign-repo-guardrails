/**
 * What git is about to commit: the files staged in the index, and their contents.
 *
 * A hook must check the staged version of a file, not the working-tree one: the
 * two differ whenever a change is partly staged or edited after `git add`.
 *
 * @packageDocumentation
 */
import type { SkipReason } from "./secrets/read.js";
/** One staged file: its bytes, or why they were not read. */
export type StagedFile = {
    path: string;
    content: Buffer;
} | {
    path: string;
    skipped: SkipReason;
};
/**
 * The files staged for the next commit, read from the index.
 *
 * Symbolic links and submodules are reported as skipped, as in a working-tree
 * scan; blobs larger than `maxBytes` are skipped without being read. Contents are
 * read lazily in bounded batches.
 *
 * @param root - A directory inside the work tree; paths are relative to it, and files outside it are not listed.
 * @param maxBytes - Larger blobs are skipped as `too-large`.
 * @param batchBytes - Most blob bytes held in memory at once; only tests need to change it.
 * @throws {Error} When `root` is not inside a git work tree, or git fails.
 */
export declare function stagedFiles(root: string, maxBytes: number, batchBytes?: number): Generator<StagedFile>;
