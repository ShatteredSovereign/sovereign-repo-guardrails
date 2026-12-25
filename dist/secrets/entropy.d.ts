/**
 * Opt-in Shannon entropy detector for high-entropy secrets.
 *
 * Off by default to preserve the zero false-positive baseline. When enabled, inspects
 * assignment values and quoted token-like strings while allowlisting UUIDs, standard hex
 * hashes, SRI integrity digests, URLs, paths, and obvious placeholders.
 *
 * @packageDocumentation
 */
/** Default Shannon entropy threshold in bits per character. */
export declare const DEFAULT_ENTROPY_THRESHOLD = 4.5;
/**
 * Validate a caller-provided entropy threshold.
 *
 * @param value - Threshold in bits per character; must be finite and in (0, 8].
 */
export declare function validateEntropyThreshold(value: number): number;
/**
 * Compute Shannon entropy in bits per character for `value`.
 *
 * @param value - Candidate string.
 */
export declare function shannonEntropy(value: string): number;
/**
 * True when `line` contains at least one non-allowlisted candidate token whose Shannon
 * entropy meets or exceeds `threshold`.
 *
 * @param line - One line of text.
 * @param threshold - Minimum bits per character (default {@link DEFAULT_ENTROPY_THRESHOLD}).
 */
export declare function hasHighEntropySecret(line: string, threshold?: number): boolean;
