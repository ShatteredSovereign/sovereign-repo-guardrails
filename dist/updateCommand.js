/**
 * CLI handlers for `check-update`, `check-update --apply`, and `update`.
 *
 * @packageDocumentation
 */
import { CHECK_UPDATE_FAILED, CHECK_UPDATE_OK, CHECK_UPDATE_USAGE, checkForUpdate, formatCheckUpdate, } from "./checkUpdate.js";
import { applyUpdate, detectInstallMode, detectLocalPackageManager, } from "./selfUpdate.js";
const ALLOWED_FLAGS = new Set(["--json", "--apply", "--dry-run", "--quiet", "-h", "--help"]);
function parseUpdateFlags(command, args) {
    const flags = new Set(args);
    const base = { help: flags.has("-h") || flags.has("--help"), json: flags.has("--json"), dryRun: flags.has("--dry-run") };
    if (base.help)
        return { ...base, apply: false };
    const unknown = args.find((a) => !ALLOWED_FLAGS.has(a));
    if (unknown !== undefined)
        return { ...base, apply: false, error: `Unknown option for ${command}: ${unknown}` };
    if (command === "check-update" && base.dryRun && !flags.has("--apply")) {
        return { ...base, apply: false, error: "--dry-run requires --apply (or use the update command)" };
    }
    return { ...base, apply: command === "update" || flags.has("--apply") };
}
function updateUsage(command, pkgName) {
    return (`Usage: ${command} check-update [--apply] [--dry-run] [--json]\n` +
        `       ${command} update [--dry-run] [--json]\n\n` +
        `Asks the npm registry once whether a newer version of ${pkgName} is published.\n` +
        `This is manual only: nothing checks for updates in the background or at startup.\n` +
        `Global installs are upgraded only when you pass --apply or run update; local and npx installs are never modified.\n\n` +
        `  --apply       Upgrade a global install in place (or print the exact command for local/npx installs).\n` +
        `  --dry-run     Show the upgrade command that would run without modifying anything.\n` +
        `  --json        Print machine-readable JSON.\n` +
        `  -h, --help    Show this help.\n`);
}
function detectMode(options) {
    const scriptPath = options.scriptPath ?? process.argv[1];
    return { mode: detectInstallMode({ scriptPath, env: options.env ?? {} }), scriptPath };
}
function describeOutcome(result, outcome) {
    const head = `Update available: ${result.currentVersion} -> ${String(result.latestVersion)} (install: ${outcome.installMode})`;
    if (outcome.applied)
        return `${head}\nUpdated with: ${outcome.upgradeCommand}\n`;
    if (outcome.dryRun)
        return `${head}\nDry run: would run: ${outcome.upgradeCommand}\n`;
    return `${head}\nThis install is not modified automatically. To upgrade, run:\n  ${outcome.upgradeCommand}\n`;
}
function finishApply(result, flags, ctx) {
    const { pkg, io, options } = ctx;
    const { mode, scriptPath } = detectMode(options);
    const outcome = applyUpdate({
        packageName: pkg.name,
        installMode: mode,
        localManager: detectLocalPackageManager(scriptPath),
        dryRun: flags.dryRun,
        ...(options.commandRunner !== undefined ? { runner: options.commandRunner } : {}),
    });
    if (flags.json) {
        io.out(JSON.stringify({ ...result, update: outcome }, null, 2) + "\n");
        return outcome.error === undefined ? CHECK_UPDATE_OK : 1;
    }
    if (outcome.error !== undefined) {
        io.err(`Update failed: ${outcome.error}\nRun manually: ${outcome.upgradeCommand}\n`);
        return 1;
    }
    io.out(describeOutcome(result, outcome));
    return CHECK_UPDATE_OK;
}
function reportNoChange(result, flags, io) {
    if (flags.json) {
        io.out(JSON.stringify(result, null, 2) + "\n");
    }
    else {
        const formatted = formatCheckUpdate(result);
        (formatted.isError ? io.err : io.out)(formatted.text);
    }
    return result.status === "error" ? CHECK_UPDATE_FAILED : CHECK_UPDATE_OK;
}
/**
 * Handle `check-update [--apply] [--dry-run] [--json]` and `update [--dry-run] [--json]`.
 * Queries npm only because the user explicitly ran one of these commands.
 */
export async function handleUpdateCommand(command, args, ctx) {
    const { pkg, io } = ctx;
    const options = ctx.options ?? {};
    const flags = parseUpdateFlags(command, args);
    if (flags.help) {
        io.out(updateUsage(options.command ?? pkg.name, pkg.name));
        return CHECK_UPDATE_OK;
    }
    if (flags.error !== undefined) {
        io.err(flags.error + "\n");
        return CHECK_UPDATE_USAGE;
    }
    const result = await checkForUpdate(pkg, options);
    const canApply = flags.apply && result.status === "update-available" && result.updateAvailable;
    return canApply ? finishApply(result, flags, { pkg, io, options }) : reportNoChange(result, flags, io);
}
