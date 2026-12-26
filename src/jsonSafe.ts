/**
 * Fail-closed JSON parsing for config, baseline, rules, and audit documents.
 *
 * Rejects oversized text, truncated or invalid JSON, prototype-pollution keys,
 * and payloads nested deeper than {@link MAX_JSON_DEPTH}.
 *
 * @packageDocumentation
 */

/** Deepest object/array nesting accepted in a parsed document. */
export const MAX_JSON_DEPTH = 64;

/** Longest JSON text accepted before parsing, in UTF-16 code units. */
export const MAX_JSON_CHARS = 2_000_000;

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

function rejectForbiddenKey(key: string, label: string): void {
  if (FORBIDDEN_KEYS.has(key)) throw new Error(`${label} contains forbidden key ${JSON.stringify(key)}.`);
}

function walkArray(value: readonly unknown[], label: string, depth: number): void {
  for (const item of value) assertSafeJson(item, label, depth + 1);
}

function walkObject(value: Record<string, unknown>, label: string, depth: number): void {
  for (const key of Object.keys(value)) {
    rejectForbiddenKey(key, label);
    assertSafeJson(value[key], label, depth + 1);
  }
}

/**
 * Walk a parsed value, rejecting forbidden keys and excessive depth.
 *
 * @param value - Parsed JSON.
 * @param label - Document name used in errors.
 * @param depth - Current nesting depth.
 */
export function assertSafeJson(value: unknown, label: string, depth = 0): void {
  if (depth > MAX_JSON_DEPTH) throw new Error(`${label} is nested too deeply.`);
  if (Array.isArray(value)) {
    walkArray(value, label, depth);
    return;
  }
  if (typeof value === "object" && value !== null) walkObject(value as Record<string, unknown>, label, depth);
}

function walkDepth(value: unknown, label: string, depth: number): void {
  if (depth > MAX_JSON_DEPTH) throw new Error(`${label} is nested too deeply.`);
  if (Array.isArray(value)) {
    for (const item of value) walkDepth(item, label, depth + 1);
    return;
  }
  if (typeof value !== "object" || value === null) return;
  for (const key of Object.keys(value)) walkDepth((value as Record<string, unknown>)[key], label, depth + 1);
}

/**
 * Reject JSON nested deeper than {@link MAX_JSON_DEPTH} without policing keys.
 *
 * @param value - Parsed JSON.
 * @param label - Document name used in errors.
 */
export function assertJsonDepth(value: unknown, label: string): void {
  walkDepth(value, label, 0);
}

/**
 * Parse JSON text with size, syntax, depth, and prototype-key checks.
 *
 * @param text - Raw document text.
 * @param label - Document name used in errors.
 */
export function parseJsonSafe(text: string, label: string): unknown {
  if (text.length > MAX_JSON_CHARS) throw new Error(`${label} exceeds ${String(MAX_JSON_CHARS)} characters.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${(error as Error).message}`, { cause: error });
  }
  assertSafeJson(parsed, label);
  return parsed;
}
