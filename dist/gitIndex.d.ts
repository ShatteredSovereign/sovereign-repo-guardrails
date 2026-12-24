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
/** Yield staged files from the git index in bounded memory batches. */
export declare function stagedFiles(root: string, maxBytes: number, batchBytes?: number): Generator<StagedFile>;
