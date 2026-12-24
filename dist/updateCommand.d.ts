/**
 * CLI handlers for `check-update`, `check-update --apply`, and `update`.
 *
 * @packageDocumentation
 */
import type { CheckUpdateIo, CheckUpdateOptions, PackageInfo } from "./checkUpdate.js";
import type { CommandRunner } from "./selfUpdate.js";
/** Options for {@link handleUpdateCommand}. */
export interface UpdateCommandOptions extends CheckUpdateOptions {
    /** How the tool is run, for help text. Defaults to the package name. */
    readonly command?: string;
    /** Resolved path of the running CLI script, for install-mode detection. */
    readonly scriptPath?: string;
    /** Environment variables for install-mode detection. */
    readonly env?: Readonly<Record<string, string | undefined>>;
    /** Injectable process runner for global self-update. */
    readonly commandRunner?: CommandRunner;
}
/** Context for {@link handleUpdateCommand}. */
export interface UpdateCommandContext {
    readonly pkg: PackageInfo;
    readonly io: CheckUpdateIo;
    readonly options?: UpdateCommandOptions;
}
/**
 * Handle `check-update [--apply] [--dry-run] [--json]` and `update [--dry-run] [--json]`.
 * Queries npm only because the user explicitly ran one of these commands.
 */
export declare function handleUpdateCommand(command: "check-update" | "update", args: readonly string[], ctx: UpdateCommandContext): Promise<number>;
