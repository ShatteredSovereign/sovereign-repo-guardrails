/**
 * Fail-closed JSON parsing for config, baseline, rules, and audit documents.
 *
 * Rejects oversized text, truncated or invalid JSON, prototype-pollution keys,
 * and payloads nested deeper than {@link MAX_JSON_DEPTH}.
 *
 * @packageDocumentation
 */
/** Deepest object/array nesting accepted in a parsed document. */
export declare const MAX_JSON_DEPTH = 64;
/** Longest JSON text accepted before parsing, in UTF-16 code units. */
export declare const MAX_JSON_CHARS = 2000000;
/**
 * Walk a parsed value, rejecting forbidden keys and excessive depth.
 *
 * @param value - Parsed JSON.
 * @param label - Document name used in errors.
 * @param depth - Current nesting depth.
 */
export declare function assertSafeJson(value: unknown, label: string, depth?: number): void;
/**
 * Reject JSON nested deeper than {@link MAX_JSON_DEPTH} without policing keys.
 *
 * @param value - Parsed JSON.
 * @param label - Document name used in errors.
 */
export declare function assertJsonDepth(value: unknown, label: string): void;
/**
 * Parse JSON text with size, syntax, depth, and prototype-key checks.
 *
 * @param text - Raw document text.
 * @param label - Document name used in errors.
 */
export declare function parseJsonSafe(text: string, label: string): unknown;
