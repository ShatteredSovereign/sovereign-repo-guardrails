/**
 * Custom secret rules: loads JSON or gitleaks-compatible TOML rule files,
 * validates regexes against syntax errors and catastrophic backtracking (ReDoS),
 * and evaluates rules + allowlists against scanned lines.
 *
 * @packageDocumentation
 */
/** Compiled allowlist for global or per-rule filtering. */
export interface CompiledAllowlist {
    /** File path patterns to ignore. */
    readonly paths: readonly RegExp[];
    /** Line/value patterns to ignore. */
    readonly regexes: readonly RegExp[];
    /** Lowercased substrings whose presence suppresses a match. */
    readonly stopwords: readonly string[];
}
/** A validated, compiled custom secret rule. */
export interface CompiledSecretRule {
    /** Stable identifier reported on findings. */
    readonly id: string;
    /** Optional human description. */
    readonly description?: string;
    /** Compiled global regex. */
    readonly regex: RegExp;
    /** Optional lowercased keywords for fast prefiltering. */
    readonly keywords: readonly string[];
    /** Optional path filter regex. */
    readonly path?: RegExp;
    /** Optional per-rule allowlist. */
    readonly allowlist?: CompiledAllowlist;
}
/** A compiled custom ruleset loaded from JSON or TOML. */
export interface CompiledRuleset {
    /** Rules evaluated on every scanned line. */
    readonly rules: readonly CompiledSecretRule[];
    /** Optional top-level allowlist applied to all custom rules. */
    readonly allowlist?: CompiledAllowlist;
}
/**
 * Validate and compile a user-supplied regular expression, rejecting empty patterns,
 * oversized patterns, backreferences, nested quantifiers (ReDoS), and syntax errors.
 *
 * @param source - Regular expression source string.
 * @param flags - RegExp flags (e.g. `"g"` or `""`).
 * @param label - Context label included in error messages.
 */
export declare function compileSafeRegex(source: string, flags: string, label: string): RegExp;
/**
 * Parse a rules document from UTF-8 text (JSON or gitleaks-compatible TOML).
 *
 * @param text - File contents.
 * @param filePath - Optional path hint (used to choose JSON vs TOML when ambiguous).
 */
export declare function parseRulesContent(text: string, filePath?: string): CompiledRuleset;
/**
 * Load and validate a custom rules file from disk (JSON or gitleaks-compatible TOML).
 *
 * @param filePath - Path to the rules file.
 * @throws {Error} When the file cannot be read or contains invalid/unsafe rules.
 */
export declare function loadRulesFile(filePath: string): CompiledRuleset;
/**
 * Return the IDs of all custom rules in `ruleset` that match `line` in `file`.
 *
 * @param ruleset - Compiled ruleset.
 * @param file - POSIX path of the file being scanned.
 * @param line - One folded line of text.
 */
export declare function matchCustomRules(ruleset: CompiledRuleset, file: string, line: string): string[];
