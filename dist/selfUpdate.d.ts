/**
 * Install-mode detection and the explicit, opt-in self-update command.
 *
 * The npm registry is queried only when the user runs `check-update` or
 * `update`. Only global installs are upgraded, and only when the user
 * explicitly asks (`update` or `check-update --apply`) without `--dry-run`.
 * Project-local `node_modules`, `npx` caches, and source checkouts are never
 * modified; the exact copy-paste upgrade command is printed instead.
 * Package managers are spawned with `execFileSync` and an argument array
 * (never a shell), so no argument can be interpreted by a shell.
 *
 * @packageDocumentation
 */
/** Where the running CLI binary is installed. */
export type InstallMode = "global-npm" | "global-pnpm" | "global-yarn" | "global-bun" | "npx" | "local" | "unknown";
/** Package manager used to phrase or run the upgrade. */
export type PackageManager = "npm" | "pnpm" | "yarn" | "bun";
/** Result of an explicit update run. */
export interface UpdateOutcome {
    readonly installMode: InstallMode;
    readonly packageManager: PackageManager;
    readonly upgradeCommand: string;
    readonly applied: boolean;
    readonly dryRun: boolean;
    readonly error?: string;
}
/** Injectable runner for package-manager processes. */
export interface CommandRunner {
    (file: string, args: readonly string[]): {
        readonly status: number;
        readonly stdout: string;
        readonly stderr: string;
    };
}
/** Inputs used to detect the install mode of the running binary. */
export interface InstallDetectInput {
    readonly scriptPath: string | undefined;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly exists?: (p: string) => boolean;
    readonly realpath?: (p: string) => string;
}
/** Classify a normalized binary path by well-known install directory markers. */
export declare function classifyInstallPath(normalized: string): InstallMode | null;
/**
 * Detect how the running CLI was installed from its resolved script path.
 * Unknown layouts are treated conservatively by callers (never mutated).
 */
export declare function detectInstallMode(input: InstallDetectInput): InstallMode;
/** Pick the package manager that manages a project-local install, from lockfiles next to it. */
export declare function detectLocalPackageManager(scriptPath: string | undefined, exists?: (p: string) => boolean, platform?: NodeJS.Platform): PackageManager;
/** Return true only for global install modes, the only ones `update` may modify. */
export declare function isGlobalInstall(mode: InstallMode): boolean;
/** Choose the package manager and exact upgrade command for an install mode. */
export declare function upgradeCommandFor(mode: InstallMode, packageName: string, localManager: PackageManager): {
    readonly packageManager: PackageManager;
    readonly command: string;
};
/** Default package-manager process runner using `execFileSync` with `shell: false`. */
export declare const defaultCommandRunner: CommandRunner;
/** Resolve how to spawn a package manager without a shell (Windows `.cmd` shims go through cmd.exe explicitly). */
export declare function spawnTarget(manager: PackageManager, args: readonly string[], platform?: NodeJS.Platform): {
    readonly file: string;
    readonly args: readonly string[];
};
/** Options for {@link applyUpdate}. */
export interface ApplyUpdateOptions {
    readonly packageName: string;
    readonly installMode: InstallMode;
    readonly localManager: PackageManager;
    readonly dryRun: boolean;
    readonly runner?: CommandRunner;
    readonly platform?: NodeJS.Platform;
}
/**
 * Upgrade a global install when explicitly requested and not a dry run.
 * Every other install mode only reports the command to run.
 */
export declare function applyUpdate(options: ApplyUpdateOptions): UpdateOutcome;
