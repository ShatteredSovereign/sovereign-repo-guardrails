/**
 * Offline build-age hint for zero-telemetry update awareness.
 *
 * The release date is baked into the build. When a build is more than
 * {@link BUILD_AGE_HINT_DAYS} days old, interactive terminals get one neutral
 * stderr line suggesting the manual `check-update` command. The hint makes
 * zero network calls, starts no background watcher, and writes no state file.
 * It is strictly suppressed when stderr is not a TTY, in CI, with `--json`,
 * with `--quiet`, or when `NO_UPDATE_NOTIFIER` is set.
 *
 * @packageDocumentation
 */
/** ISO date (`YYYY-MM-DD`) this build was released. Updated on every release. */
export declare const TOOL_RELEASE_DATE = "2026-12-24";
/** Age in whole days after which the offline hint is shown. */
export declare const BUILD_AGE_HINT_DAYS = 90;
/** Inputs for {@link buildAgeHintLine}; all injected so the decision is deterministic. */
export interface BuildAgeHintInput {
    readonly toolName: string;
    readonly version: string;
    readonly releaseDate: string;
    readonly now: Date;
    readonly isStderrTty: boolean;
    readonly argv: readonly string[];
    readonly env: Readonly<Record<string, string | undefined>>;
}
/**
 * Parse a strict `YYYY-MM-DD` calendar date as UTC midnight.
 * Returns `null` for malformed or impossible dates (for example `2026-02-30`).
 */
export declare function parseIsoDateUtc(value: string): number | null;
/** Whole days elapsed from `releaseDate` to `now` (UTC), or `null` if either is invalid. */
export declare function buildAgeDays(releaseDate: string, now: Date): number | null;
/** Return true when output conditions forbid the hint (non-TTY, CI, JSON, quiet, or opt-out env). */
export declare function isAgeHintSuppressed(input: Pick<BuildAgeHintInput, "isStderrTty" | "argv" | "env">): boolean;
/**
 * Build the single-line offline age hint, or `null` when it must stay silent.
 * Pure: depends only on its arguments.
 */
export declare function buildAgeHintLine(input: BuildAgeHintInput): string | null;
