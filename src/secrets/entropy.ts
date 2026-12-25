/**
 * Opt-in Shannon entropy detector for high-entropy secrets.
 *
 * Off by default to preserve the zero false-positive baseline. When enabled, inspects
 * assignment values and quoted token-like strings while allowlisting UUIDs, standard hex
 * hashes, SRI integrity digests, URLs, paths, and obvious placeholders.
 *
 * @packageDocumentation
 */

import { isPlaceholderValue } from "./patterns.js";

/** Default Shannon entropy threshold in bits per character. */
export const DEFAULT_ENTROPY_THRESHOLD = 4.5;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STANDARD_HEX_HASH = /^(?:[0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{64}|[0-9a-f]{128})$/i;
const SRI_DIGEST = /^sha(?:256|384|512)-[A-Za-z0-9+/=]{20,}$/i;
const QUOTED_TOKEN = /["']([A-Za-z0-9+/=_-]{20,256})["']/g;
const ASSIGNED_TOKEN = /(?:[:=][ \t]*)([A-Za-z0-9+/=_-]{20,256})(?![A-Za-z0-9+/=_-])/g;

/**
 * Validate a caller-provided entropy threshold.
 *
 * @param value - Threshold in bits per character; must be finite and in (0, 8].
 */
export function validateEntropyThreshold(value: number): number {
  if (!Number.isFinite(value) || value <= 0 || value > 8) {
    throw new Error(`Invalid entropy threshold: ${String(value)} (expected a number between 0 and 8).`);
  }
  return value;
}

/**
 * Compute Shannon entropy in bits per character for `value`.
 *
 * @param value - Candidate string.
 */
export function shannonEntropy(value: string): number {
  if (value.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / value.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

/** Count distinct character classes (lower, upper, digit, symbol) in `value`. */
function characterClasses(value: string): number {
  return (
    (/[a-z]/.test(value) ? 1 : 0) +
    (/[A-Z]/.test(value) ? 1 : 0) +
    (/[0-9]/.test(value) ? 1 : 0) +
    (/[+/=_-]/.test(value) ? 1 : 0)
  );
}

/** True when a candidate token is a known benign high-entropy artifact. */
function isAllowlistedToken(token: string): boolean {
  if (UUID.test(token) || STANDARD_HEX_HASH.test(token) || SRI_DIGEST.test(token)) return true;
  return isPlaceholderValue(token) || characterClasses(token) < 3;
}

/** Extract candidate secret tokens from one line (quoted literals and assignment RHS values). */
function extractCandidates(line: string): string[] {
  const candidates: string[] = [];
  for (const match of line.matchAll(QUOTED_TOKEN)) candidates.push(match[1] as string);
  for (const match of line.matchAll(ASSIGNED_TOKEN)) candidates.push(match[1] as string);
  return candidates;
}

/**
 * True when `line` contains at least one non-allowlisted candidate token whose Shannon
 * entropy meets or exceeds `threshold`.
 *
 * @param line - One line of text.
 * @param threshold - Minimum bits per character (default {@link DEFAULT_ENTROPY_THRESHOLD}).
 */
export function hasHighEntropySecret(line: string, threshold = DEFAULT_ENTROPY_THRESHOLD): boolean {
  for (const candidate of extractCandidates(line)) {
    if (!isAllowlistedToken(candidate) && shannonEntropy(candidate) >= threshold) return true;
  }
  return false;
}
