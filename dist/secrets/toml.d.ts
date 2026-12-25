/**
 * Small, fail-closed parser for the gitleaks-compatible TOML rules subset.
 *
 * Supports `[[rules]]`, `[allowlist]`, and `[rules.allowlist]` tables with basic
 * strings, literal strings (single- and triple-quoted), comments, and single- or
 * multi-line string arrays. Any syntax outside this subset throws an explicit error.
 *
 * @packageDocumentation
 */
/** A parsed TOML key-value map using a null-prototype object. */
export type TomlTable = Record<string, string | readonly string[]>;
/** Top-level structure parsed from a gitleaks-compatible TOML file. */
export interface ParsedRulesToml {
    /** Optional global allowlist table (`[allowlist]`). */
    allowlist?: TomlTable;
    /** Rules declared in `[[rules]]` blocks, each with an optional nested allowlist. */
    rules: {
        table: TomlTable;
        allowlist?: TomlTable;
    }[];
}
/**
 * Parse a gitleaks-compatible TOML rules document.
 *
 * @param text - UTF-8 contents of the TOML file.
 * @throws {Error} On malformed syntax or unsupported sections/values.
 */
export declare function parseRulesToml(text: string): ParsedRulesToml;
