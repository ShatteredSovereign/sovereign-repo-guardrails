/**
 * The shapes of secrets the scanner looks for.
 *
 * @packageDocumentation
 */
/** The category of a finding. The matched text is never reported. */
export type SecretKind = "provider-key" | "bearer-token" | "private-key" | "env-assignment" | "custom-rule" | "high-entropy";
/** A pattern and the kind of secret it indicates. */
interface SecretPattern {
    /** The category reported for a match. */
    kind: SecretKind;
    /** A global pattern. */
    pattern: RegExp;
}
/** Key shapes with a fixed prefix, each preceded by a non-alphanumeric character so a longer word never matches. */
export declare const PROVIDER_KEY_SHAPES: readonly string[];
/** Patterns applied to every scanned line. A private key spans lines, so it is detected separately (see `privateKey.ts`). */
export declare const LINE_PATTERNS: readonly SecretPattern[];
/**
 * True when `file` is a dotenv file: `.env` or `.env.*`.
 *
 * The check ignores case and accepts both path separators, because the same
 * file is `.env` and `.ENV` on Windows and (by default) macOS, and Windows
 * paths use backslashes. Windows also drops trailing dots and spaces from a
 * name, so `.env.` and `.env ` are the same file as `.env`.
 */
export declare function isEnvFile(file: string): boolean;
/**
 * True when a raw value looks like an obvious placeholder, empty string, or repeated fill.
 *
 * @param value - The raw or unquoted value.
 */
export declare function isPlaceholderValue(value: string): boolean;
/**
 * True when an assignment in a dotenv file does not hold a real secret: the name
 * is not sensitive, or the value is empty, a URL or a recognisable placeholder.
 *
 * @param name - The variable name.
 * @param value - The raw value as written, possibly quoted.
 */
export declare function isPlaceholder(name: string, value: string): boolean;
/**
 * True when text holds at least one match of pattern that is not a placeholder.
 *
 * @param kind - The pattern's kind.
 * @param pattern - A global pattern.
 * @param text - One line.
 */
export declare function hasCredential(kind: SecretKind, pattern: RegExp, text: string): boolean;
export {};
