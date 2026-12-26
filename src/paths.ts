/**
 * Hostile-path checks shared by scanning, config loading, and CLI flags.
 *
 * Encoded traversal (`%2e%2e`), mixed `\\`/`/` `..` segments, and NUL bytes are
 * rejected before a path is joined to a repository root. Containment compares
 * canonical paths and, on Windows, ignores drive-letter case.
 *
 * @packageDocumentation
 */

import path from "node:path";

const ENCODED_DOTDOT = /%(?:25)*2e%(?:25)*2e/i;
const ROOT_DOT = new Set([".", "./", ".\\"]);

/** True when `value` contains a NUL byte. */
export function hasNulByte(value: string): boolean {
  return value.includes("\0");
}

/**
 * Split a path on both `/` and `\\`, dropping empty and `.` segments.
 *
 * @param value - A relative or absolute path.
 */
export function splitPathSegments(value: string): string[] {
  return value.split(/[\\/]+/).filter((segment) => segment !== "" && segment !== ".");
}

function decodedPath(value: string): string | undefined {
  if (!value.includes("%")) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

function segmentsHaveDotDot(value: string): boolean {
  return splitPathSegments(value).includes("..");
}

/**
 * True when a repository-relative path is hostile: empty, NUL, invalid encoding,
 * encoded dots, or a `..` segment with either separator.
 *
 * @param value - Path as listed by git, a diff, or a CLI flag.
 */
export function isUnsafeRelativePath(value: string): boolean {
  if (ROOT_DOT.has(value)) return false;
  if (value === "" || hasNulByte(value) || ENCODED_DOTDOT.test(value)) return true;
  const decoded = decodedPath(value);
  if (decoded === undefined || hasNulByte(decoded)) return true;
  return segmentsHaveDotDot(value) || segmentsHaveDotDot(decoded);
}

/**
 * Throw when `value` is not a safe repository-relative path.
 *
 * @param value - Candidate path.
 * @param label - Flag or listing name used in the error.
 */
export function assertSafeRelativePath(value: string, label: string): void {
  if (isUnsafeRelativePath(value)) {
    throw new Error(`${label} is not a safe repository-relative path: ${JSON.stringify(value)}`);
  }
}

/**
 * Throw when a CLI path flag contains a NUL byte or encoded traversal.
 *
 * @param value - Flag value.
 * @param label - Flag name, for example `--root`.
 */
export function assertSafeCliPath(value: string, label: string): void {
  if (hasNulByte(value) || ENCODED_DOTDOT.test(value) || decodedPath(value) === undefined) {
    throw new Error(`${label} is not a safe path: ${JSON.stringify(value)}`);
  }
  const decoded = decodedPath(value) as string;
  if (hasNulByte(decoded)) throw new Error(`${label} is not a safe path: ${JSON.stringify(value)}`);
}

function foldWin32(value: string, platform: string): string {
  const unified = value.replaceAll("/", "\\");
  return platform === "win32" ? unified.toLowerCase() : value;
}

/**
 * True when `candidate` is `root` or a path strictly inside it.
 *
 * @param root - Canonical repository root.
 * @param candidate - Canonical candidate path.
 * @param platform - `process.platform` value; Windows compares drive letters case-insensitively.
 */
export function isInsideRoot(root: string, candidate: string, platform: string = process.platform): boolean {
  const api = platform === "win32" ? path.win32 : path.posix;
  const rel = api.relative(foldWin32(root, platform), foldWin32(candidate, platform));
  if (rel === "") return true;
  if (api.isAbsolute(rel)) return false;
  return rel.split(/[\\/]/)[0] !== "..";
}
