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
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
const GLOBAL_MARKERS = [
    [/(?:^|\/)\.pnpm-global\/|(?:^|\/)pnpm\/global\//, "global-pnpm"],
    [/(?:^|\/)yarn\/(?:data\/)?global\//, "global-yarn"],
    [/(?:^|\/)\.bun\/install\/global\//, "global-bun"],
];
function safeRealpath(p, realpath) {
    try {
        return realpath(p);
    }
    catch {
        return p;
    }
}
function normalizePath(p) {
    return p.replace(/\\/g, "/").toLowerCase();
}
function stripTrailingSlashes(value) {
    let end = value.length;
    while (end > 0 && value.charCodeAt(end - 1) === 47)
        end -= 1;
    return value.slice(0, end);
}
function modeFromGlobalPrefix(normalized, env) {
    const prefixes = [
        [env.npm_config_prefix, "global-npm"],
        [env.PNPM_HOME, "global-pnpm"],
        [env.BUN_INSTALL, "global-bun"],
    ];
    for (const [prefix, mode] of prefixes) {
        if (prefix === undefined || prefix === "")
            continue;
        const base = stripTrailingSlashes(normalizePath(prefix));
        const underPrefix = normalized.startsWith(base + "/") ? normalized.slice(base.length + 1) : "";
        if (/^(?:lib\/)?node_modules\//.test(underPrefix))
            return mode;
    }
    return null;
}
/** Classify a normalized binary path by well-known install directory markers. */
export function classifyInstallPath(normalized) {
    if (/(?:^|\/)_npx\//.test(normalized))
        return "npx";
    for (const [marker, mode] of GLOBAL_MARKERS) {
        if (marker.test(normalized))
            return mode;
    }
    return null;
}
const MAX_ANCESTOR_DEPTH = 64;
function nearestProjectRoot(startDir, exists, paths) {
    let dir = startDir;
    for (let depth = 0; depth < MAX_ANCESTOR_DEPTH; depth += 1) {
        if (exists(paths.join(dir, "package.json")))
            return dir;
        const parent = paths.dirname(dir);
        if (parent === dir)
            return null;
        dir = parent;
    }
    return null;
}
function modeFromNodeModules(realPath, exists, paths) {
    const parts = realPath.split(/[\\/]/);
    const idx = parts.indexOf("node_modules");
    if (idx <= 0)
        return "unknown";
    const container = parts.slice(0, idx).join("/") || "/";
    if (paths.basename(container) === "lib")
        return "global-npm";
    return exists(paths.join(container, "package.json")) ? "local" : "global-npm";
}
function modeFromLocation(d) {
    if (normalizePath(d.real).split("/").includes("node_modules"))
        return modeFromNodeModules(d.real, d.exists, d.paths);
    return nearestProjectRoot(d.paths.dirname(d.real), d.exists, d.paths) === null ? "unknown" : "local";
}
/** Pick path semantics from the path itself, so POSIX-style fixtures behave the same on Windows. */
function pathsForPath(p) {
    return p.includes("\\") || /^[a-zA-Z]:/.test(p) ? path.win32 : path.posix;
}
function pathsFor(platform) {
    return platform === "win32" ? path.win32 : path.posix;
}
/**
 * Detect how the running CLI was installed from its resolved script path.
 * Unknown layouts are treated conservatively by callers (never mutated).
 */
export function detectInstallMode(input) {
    if (!input.scriptPath)
        return "unknown";
    const realpath = input.realpath ?? ((p) => fs.realpathSync(p));
    const exists = input.exists ?? ((p) => fs.existsSync(p));
    const paths = pathsForPath(input.scriptPath);
    const real = safeRealpath(input.scriptPath, realpath);
    const normalized = normalizePath(real);
    return classifyInstallPath(normalized) ?? modeFromGlobalPrefix(normalized, input.env) ?? modeFromLocation({ real, env: input.env, exists, paths });
}
function projectRootFor(scriptPath, exists, paths) {
    const parts = scriptPath.split(/[\\/]/);
    const idx = parts.indexOf("node_modules");
    const root = idx > 0 ? parts.slice(0, idx).join("/") || "/" : paths.dirname(scriptPath.replace(/\\/g, "/"));
    return nearestProjectRoot(root, exists, paths) ?? root;
}
const LOCKFILE_MANAGERS = [
    [["pnpm-lock.yaml"], "pnpm"],
    [["yarn.lock"], "yarn"],
    [["bun.lock", "bun.lockb"], "bun"],
];
/** Pick the package manager that manages a project-local install, from lockfiles next to it. */
export function detectLocalPackageManager(scriptPath, exists = (p) => fs.existsSync(p), platform) {
    if (scriptPath === undefined)
        return "npm";
    const paths = platform !== undefined ? pathsFor(platform) : pathsForPath(scriptPath);
    const project = projectRootFor(scriptPath, exists, paths);
    for (const [lockfiles, manager] of LOCKFILE_MANAGERS) {
        if (lockfiles.some((f) => exists(paths.join(project, f))))
            return manager;
    }
    return "npm";
}
const GLOBAL_MANAGER = {
    "global-npm": "npm",
    "global-pnpm": "pnpm",
    "global-yarn": "yarn",
    "global-bun": "bun",
};
const GLOBAL_COMMAND = {
    npm: (pkg) => `npm install -g ${pkg}@latest`,
    pnpm: (pkg) => `pnpm add -g ${pkg}@latest`,
    yarn: (pkg) => `yarn global add ${pkg}@latest`,
    bun: (pkg) => `bun add -g ${pkg}@latest`,
};
const LOCAL_COMMAND = {
    npm: (pkg) => `npm install -D ${pkg}@latest`,
    pnpm: (pkg) => `pnpm add -D ${pkg}@latest`,
    yarn: (pkg) => `yarn add -D ${pkg}@latest`,
    bun: (pkg) => `bun add -d ${pkg}@latest`,
};
/** Return true only for global install modes, the only ones `update` may modify. */
export function isGlobalInstall(mode) {
    return GLOBAL_MANAGER[mode] !== undefined;
}
/** Choose the package manager and exact upgrade command for an install mode. */
export function upgradeCommandFor(mode, packageName, localManager) {
    const globalManager = GLOBAL_MANAGER[mode];
    if (globalManager !== undefined)
        return { packageManager: globalManager, command: GLOBAL_COMMAND[globalManager](packageName) };
    if (mode === "npx")
        return { packageManager: "npm", command: `npx ${packageName}@latest` };
    return { packageManager: localManager, command: LOCAL_COMMAND[localManager](packageName) };
}
/** Default package-manager process runner using `execFileSync` with `shell: false`. */
export const defaultCommandRunner = (file, args) => {
    try {
        const stdout = execFileSync(file, [...args], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
            timeout: 120_000,
            shell: false,
            windowsHide: true,
        });
        return { status: 0, stdout, stderr: "" };
    }
    catch (err) {
        const e = err;
        const out = typeof e.stdout === "string" ? e.stdout : "";
        const errText = typeof e.stderr === "string" ? e.stderr : String(e.message);
        return { status: e.status ?? 1, stdout: out, stderr: errText };
    }
};
/** Resolve how to spawn a package manager without a shell (Windows `.cmd` shims go through cmd.exe explicitly). */
export function spawnTarget(manager, args, platform = process.platform) {
    if (platform !== "win32")
        return { file: manager, args };
    return { file: "cmd.exe", args: ["/d", "/s", "/c", `${manager}.cmd`, ...args] };
}
/**
 * Upgrade a global install when explicitly requested and not a dry run.
 * Every other install mode only reports the command to run.
 */
export function applyUpdate(options) {
    const { packageManager, command } = upgradeCommandFor(options.installMode, options.packageName, options.localManager);
    const runner = options.runner ?? defaultCommandRunner;
    const base = { installMode: options.installMode, packageManager, upgradeCommand: command, dryRun: options.dryRun };
    if (options.dryRun || !isGlobalInstall(options.installMode))
        return { ...base, applied: false };
    const [, ...pmArgs] = command.split(" ");
    const target = spawnTarget(packageManager, pmArgs, options.platform);
    const res = runner(target.file, target.args);
    if (res.status === 0)
        return { ...base, applied: true };
    const detail = res.stderr.trim() || `exit code ${String(res.status)}`;
    return { ...base, applied: false, error: `${command} failed: ${detail}` };
}
