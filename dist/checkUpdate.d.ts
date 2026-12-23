/**
 * Manual update check against the npm registry.
 *
 * It runs only when the user asks for it with the `check-update` command. Nothing calls it on
 * startup, in the background, or from any other command. The request is one read-only
 * HTTPS GET of the registry's `latest` manifest, with a time limit, and nothing is sent
 * beyond the package name that is already public in the URL.
 *
 * @packageDocumentation
 */
/** Exit code: the check ran (up to date, update available, or not published). */
export declare const CHECK_UPDATE_OK = 0;
/** Exit code: the registry could not be checked. */
export declare const CHECK_UPDATE_FAILED = 2;
/** Exit code: the command line was wrong. */
export declare const CHECK_UPDATE_USAGE = 2;
/** Time limit for the registry request, in milliseconds. */
export declare const CHECK_UPDATE_TIMEOUT_MS = 5000;
/** Outcome of a check. */
export type CheckUpdateStatus = "up-to-date" | "update-available" | "unpublished" | "error";
/** Machine-readable result, printed by `check-update --json`. */
export interface CheckUpdateResult {
    /** Package name. */
    readonly package: string;
    /** Installed version, from package.json. */
    readonly currentVersion: string;
    /** Version tagged `latest` on the registry, or null when it is unknown. */
    readonly latestVersion: string | null;
    /** True only when the registry's `latest` is newer than the installed version. */
    readonly updateAvailable: boolean;
    /** What the check found. */
    readonly status: CheckUpdateStatus;
    /** How to install the newer version; present only when an update is available. */
    readonly upgradeCommand?: string;
    /** Why the check failed; present only when `status` is `error`. */
    readonly error?: string;
}
/** The part of an HTTP response the check reads. */
export interface RegistryResponse {
    /** HTTP status code. */
    readonly status: number;
    /** Response body as text. */
    readonly text: () => Promise<string>;
}
/** Options for one registry request. */
export interface RegistryRequest {
    /** HTTP method; always GET. */
    readonly method: "GET";
    /** Abort signal that fires at the time limit. */
    readonly signal: AbortSignal;
    /** Request headers. */
    readonly headers: Readonly<Record<string, string>>;
    /** Redirect handling; redirects are refused so the request stays on the registry. */
    readonly redirect: "error";
}
/** Performs one HTTP GET. Replaced in tests so they never touch the network. */
export type RegistryFetcher = (url: string, init: RegistryRequest) => Promise<RegistryResponse>;
/** Options for {@link checkForUpdate}. */
export interface CheckUpdateOptions {
    /** HTTP client; defaults to the built-in `fetch`. */
    readonly fetcher?: RegistryFetcher;
    /** Time limit in milliseconds; defaults to {@link CHECK_UPDATE_TIMEOUT_MS}. */
    readonly timeoutMs?: number;
}
/** A parsed semantic version. Core numbers stay strings so very large numbers compare exactly. */
interface SemVer {
    readonly major: string;
    readonly minor: string;
    readonly patch: string;
    readonly pre: readonly string[];
}
/**
 * Parse a semantic version (semver.org 2.0.0), or return undefined when it is not one.
 *
 * @param text - Version string, for example `1.2.3` or `1.2.3-rc.1+build`.
 */
export declare function parseSemVer(text: string): SemVer | undefined;
/**
 * Compare two parsed versions by precedence. Build metadata is ignored, as the semver rules require.
 *
 * @returns Negative when `a` is older, 0 when equal, positive when `a` is newer.
 */
export declare function compareSemVer(a: SemVer, b: SemVer): number;
/** The registry URL for a package's `latest` manifest. */
export declare function registryLatestUrl(name: string): string;
/** Package name and installed version. */
export interface PackageInfo {
    /** Package name. */
    readonly name: string;
    /** Installed version. */
    readonly version: string;
}
/**
 * Ask the npm registry once whether a newer version is published. Never throws.
 *
 * @param pkg - Package name and installed version.
 * @param options - Replaceable HTTP client and time limit.
 */
export declare function checkForUpdate(pkg: PackageInfo, options?: CheckUpdateOptions): Promise<CheckUpdateResult>;
/** Human-readable lines for a result. */
export declare function formatCheckUpdate(result: CheckUpdateResult): {
    readonly text: string;
    readonly isError: boolean;
};
/** Where the command writes. Lines end with a newline. */
export interface CheckUpdateIo {
    /** Write to standard output. */
    readonly out: (text: string) => void;
    /** Write to standard error. */
    readonly err: (text: string) => void;
}
/**
 * Help for the `check-update` command.
 *
 * @param command - How the tool is run, for example `npx sovereign-repo-guardrails`.
 */
export declare function checkUpdateUsage(command: string, name: string): string;
/** Options for {@link runCheckUpdate}. */
export interface RunCheckUpdateOptions extends CheckUpdateOptions {
    /** How the tool is run, for the help text. Defaults to the package name. */
    readonly command?: string;
}
/**
 * Run the `check-update` command.
 *
 * @param argv - Arguments after the word `check-update`.
 * @param pkg - Package name and installed version.
 * @param io - Output.
 * @param options - Replaceable HTTP client, time limit and command name.
 * @returns Exit code.
 */
export declare function runCheckUpdate(argv: readonly string[], pkg: PackageInfo, io: CheckUpdateIo, options?: RunCheckUpdateOptions): Promise<number>;
export {};
