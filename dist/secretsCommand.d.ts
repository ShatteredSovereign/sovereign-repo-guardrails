/**
 * CLI formatting and option parsing for the `secrets` command.
 *
 * @packageDocumentation
 */
import type { ExitCodeValue, Output } from "./types.js";
/** Subset of CLI flags consumed by the `secrets` command. */
export interface SecretsCliFlags {
    /** Scan every file including gitignored files. */
    all?: boolean;
    /** Scan the git staged index. */
    staged?: boolean;
    /** Scan git commit history. */
    history?: boolean;
    /** Maximum commits for `--history`. */
    "max-commits"?: string;
    /** Base git ref for `<ref>...HEAD` diff scanning. */
    base?: string;
    /** Path to custom JSON or TOML rules file. */
    rules?: string;
    /** Enable opt-in Shannon entropy detection. */
    entropy?: boolean;
    /** Custom entropy threshold. */
    "entropy-threshold"?: string;
    /** Optional SARIF root override. */
    "sarif-root"?: string;
}
/** Execute the `secrets` CLI subcommand and format its output. */
export declare function runSecretsCommand(root: string, flags: SecretsCliFlags, io: Output, format: "text" | "json" | "sarif"): ExitCodeValue;
