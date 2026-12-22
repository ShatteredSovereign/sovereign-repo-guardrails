/**
 * What git is about to commit: the files staged in the index, and their contents.
 *
 * A hook must check the staged version of a file, not the working-tree one: the
 * two differ whenever a change is partly staged or edited after `git add`.
 *
 * @packageDocumentation
 */
import { spawnSync } from "node:child_process";
const REGULAR_MODES = new Set(["100644", "100755"]);
const SYMLINK_MODE = "120000";
/** By default blobs are read in batches no larger than this many bytes, so a huge commit does not sit in memory at once. */
const BATCH_BYTES = 64 * 1024 * 1024;
const MAX_OUTPUT = 256 * 1024 * 1024;
/** Run git in `root`; returns standard output, or throws with git's own message. */
function git(root, args, input) {
    const result = spawnSync("git", ["-C", root, ...args], { input, maxBuffer: MAX_OUTPUT, stdio: ["pipe", "pipe", "pipe"] });
    if (result.error)
        throw new Error(`Could not run git: ${result.error.message}`);
    if (result.status !== 0)
        throw new Error(`git ${args.join(" ")} failed (exit ${String(result.status)}): ${result.stderr.toString("utf8").trim()}`);
    return result.stdout;
}
/**
 * The added, copied, modified, renamed and type-changed files in the index, with
 * their staged mode and blob id. Deletions are not listed: there is nothing to scan.
 */
function stagedEntries(root) {
    git(root, ["rev-parse", "--is-inside-work-tree"]); // Throws, with git's message, outside a repository.
    const fields = git(root, ["diff", "--cached", "--raw", "-z", "--no-abbrev", "--no-renames", "--no-ext-diff", "--no-color", "--diff-filter=ACMRT", "--relative"])
        .toString("utf8")
        .split("\0");
    const entries = [];
    for (let index = 0; index + 1 < fields.length; index += 2) {
        const [, mode = "", , sha = ""] = fields[index].slice(1).split(" ");
        entries.push({ path: fields[index + 1], mode, sha });
    }
    return entries;
}
/** Sizes of the blobs named by `shas`, from one `git cat-file --batch-check`. */
function blobSizes(root, shas) {
    const sizes = new Map();
    for (const line of git(root, ["cat-file", "--batch-check"], `${shas.join("\n")}\n`).toString("utf8").split("\n")) {
        const [sha, type, size] = line.split(" ");
        if (sha !== undefined && type === "blob" && size !== undefined)
            sizes.set(sha, Number(size));
    }
    return sizes;
}
/** Contents of `shas`, one `git cat-file --batch` for the whole group. */
function readBlobs(root, shas) {
    const output = git(root, ["cat-file", "--batch"], `${shas.join("\n")}\n`);
    const blobs = new Map();
    let offset = 0;
    for (const sha of shas) {
        const headerEnd = output.indexOf(0x0a, offset);
        const size = Number(output.toString("utf8", offset, headerEnd).split(" ")[2]);
        blobs.set(sha, output.subarray(headerEnd + 1, headerEnd + 1 + size));
        offset = headerEnd + 1 + size + 1;
    }
    return blobs;
}
/** Split `entries` into groups whose blobs total at most `limit` bytes (a single larger blob gets a group to itself). */
function batches(entries, sizes, limit) {
    const groups = [];
    let current = [];
    let bytes = 0;
    for (const entry of entries) {
        const size = sizes.get(entry.sha); // Only entries whose size is known reach here.
        if (current.length > 0 && bytes + size > limit) {
            groups.push(current);
            current = [];
            bytes = 0;
        }
        current.push(entry);
        bytes += size;
    }
    if (current.length > 0)
        groups.push(current);
    return groups;
}
/** Why an entry cannot be read as text, or `undefined` when it is a regular file. */
function unreadableReason(entry) {
    if (entry.mode === SYMLINK_MODE)
        return "symlink";
    return REGULAR_MODES.has(entry.mode) ? undefined : "not-a-file"; // A submodule.
}
const uniqueShas = (entries) => [...new Set(entries.map((entry) => entry.sha))];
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
export function* stagedFiles(root, maxBytes, batchBytes = BATCH_BYTES) {
    const readable = [];
    for (const entry of stagedEntries(root)) {
        const reason = unreadableReason(entry);
        if (reason === undefined)
            readable.push(entry);
        else
            yield { path: entry.path, skipped: reason };
    }
    const sizes = readable.length === 0 ? new Map() : blobSizes(root, uniqueShas(readable));
    const reading = [];
    for (const entry of readable) {
        const size = sizes.get(entry.sha);
        if (size === undefined)
            yield { path: entry.path, skipped: "unreadable" };
        else if (size > maxBytes)
            yield { path: entry.path, skipped: "too-large" };
        else
            reading.push(entry);
    }
    for (const group of batches(reading, sizes, batchBytes)) {
        const blobs = readBlobs(root, uniqueShas(group));
        for (const entry of group)
            yield { path: entry.path, content: blobs.get(entry.sha) };
    }
}
