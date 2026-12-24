/**
 * Pattern-based secret and path redaction for feedback reports.
 *
 * @packageDocumentation
 */
/** Options controlling which environment values and home directory are redacted. */
export interface RedactOptions {
    /** Environment whose secret-looking values are removed wherever they appear (default: process.env). */
    readonly env?: Readonly<Record<string, string | undefined>>;
    /** Home directory to replace with ~ (default: the current user's). */
    readonly homeDir?: string;
}
/**
 * Remove what should not leave the machine: environment-variable values,
 * private keys, API keys and tokens, credentials in URLs and headers,
 * e-mail addresses, home-directory paths and long random-looking strings.
 * Running it twice gives the same result as running it once. It is
 * pattern based, so it can miss an unusual secret; always read the result.
 *
 * @param text - The text to clean.
 * @param options - Environment and home directory to treat as private.
 * @returns The cleaned text, cut to 200,000 characters if it was longer.
 */
export declare function redactText(text: string, options?: RedactOptions): string;
/** Cut at a code point boundary so the text never ends in half a character. */
/** Cut at a code point boundary so the text never ends in half a character. */
export declare function cut(text: string, length: number): string;
