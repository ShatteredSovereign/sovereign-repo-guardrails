/**
 * Dead-export analysis: finds exports that nothing in the repository uses.
 *
 * @packageDocumentation
 */
import path from "node:path";
import { listFiles, toPosix } from "../files.js";
import { isUnder, readSourceFile, reconcileTrackedSourceFiles, requireSourceFiles, resolveSourceDirs } from "../sourceDirs.js";
import { loadTypeScript } from "../typescript.js";
import { extractFacts } from "./facts.js";
import { resolveSpecifier } from "./resolve.js";
import { loadTsconfigPaths } from "./tsconfig.js";
const DEFAULT_COMMAND_CALLS = ["registerCommand"];
const TEST_FILE = /(^|\/)(__tests__|tests?)\/|\.(test|spec)\.[cm]?[jt]sx?$/;
/** True for files that hold tests, by directory or file-name convention. */
export function isTestFile(file) {
    const normalized = file.replaceAll("\\", "/");
    return TEST_FILE.test(normalized);
}
/** Record that `target`'s export `name` is used by the kinds of file in `flags`. Returns true when that is new. */
function markUsed(uses, target, name, flags) {
    const byName = uses.get(target) ?? new Map();
    const current = byName.get(name) ?? { prod: false, test: false };
    const changed = (flags.prod && !current.prod) || (flags.test && !current.test);
    byName.set(name, { prod: current.prod || flags.prod, test: current.test || flags.test });
    uses.set(target, byName);
    return changed;
}
function collectFacts(ts, files, commandCalls, tsconfigPaths) {
    const known = new Set(files.map((file) => file.path));
    const facts = new Map();
    const uses = new Map();
    for (const file of files) {
        const fileFacts = extractFacts({ ts, filePath: file.path, text: file.text, resolve: (specifier) => resolveSpecifier(known, file.path, specifier, tsconfigPaths), commandCalls });
        facts.set(file.path, fileFacts);
        const fromTest = isTestFile(file.path);
        for (const { target, name } of fileFacts.references.filter((ref) => ref.target !== file.path)) {
            markUsed(uses, target, name, { prod: !fromTest, test: fromTest });
        }
    }
    return { facts, uses };
}
/** An entry-point barrel is a public API, so everything it re-exports counts as used. */
function markEntryReexports(facts, uses, entryPoints) {
    for (const [file, fileFacts] of facts) {
        if (!entryPoints.has(file))
            continue;
        const flags = { prod: !isTestFile(file), test: isTestFile(file) };
        for (const target of fileFacts.starReexports)
            markUsed(uses, target, "*", flags);
        for (const reexport of fileFacts.namedReexports)
            markUsed(uses, reexport.target, reexport.source, flags);
    }
}
/** Pass what is used of one barrel on to the files it re-exports. Returns true when that is new. */
function propagateStarUses(uses, target, used, shadowed) {
    let changed = false;
    for (const [name, flags] of used) {
        if (name !== "default" && !shadowed.has(name) && markUsed(uses, target, name, flags))
            changed = true;
    }
    return changed;
}
function passOnUses(file, fileFacts, uses) {
    const shadowed = new Set([
        ...fileFacts.exports.map((exported) => exported.name),
        ...fileFacts.namedReexports.map((reexport) => reexport.exposed),
    ]);
    const used = [...(uses.get(file) ?? [])];
    let changed = false;
    for (const target of fileFacts.starReexports) {
        if (propagateStarUses(uses, target, used, shadowed))
            changed = true;
    }
    for (const reexport of fileFacts.namedReexports) {
        const flags = combinedFlags(uses.get(file), reexport.exposed);
        if (flags !== undefined && markUsed(uses, reexport.target, reexport.source, flags))
            changed = true;
    }
    return changed;
}
/**
 * Follow re-export barrels, named (`export { a } from`, `export { a as b } from`) and `export *`.
 * A barrel does not use what it re-exports: a name is used
 * only when something imports it from the barrel, and that use passes on to the file
 * the name comes from (a name the barrel declares itself stays its own, and `default`
 * is never re-exported by `export *`). An entry-point barrel is a public API, so
 * everything it re-exports counts as used. Repeats until nothing changes, so chains and
 * cycles of barrels settle; each pass only adds flags, so it ends.
 */
function followReexports(facts, uses, entryPoints) {
    markEntryReexports(facts, uses, entryPoints);
    let changed = true;
    while (changed) {
        changed = false;
        for (const [file, fileFacts] of facts)
            if (passOnUses(file, fileFacts, uses))
                changed = true;
    }
}
/** How `name` (or anything, through `*`) is used in the given file's use map; `undefined` when it is not used. */
function combinedFlags(byName, name) {
    const exact = byName?.get(name);
    const all = byName?.get("*");
    if (exact === undefined && all === undefined)
        return undefined;
    return { prod: exact?.prod === true || all?.prod === true, test: exact?.test === true || all?.test === true };
}
/** Names registered as editor commands, with the production files that register them. */
function commandRegistrations(facts) {
    const registered = new Map();
    for (const [file, fileFacts] of facts) {
        if (isTestFile(file))
            continue;
        for (const name of fileFacts.commandNames)
            registered.set(name, (registered.get(name) ?? new Set()).add(file));
    }
    return registered;
}
function categorise({ exported, declaring, facts, byName, registeredBy }) {
    const flagged = [byName?.get(exported.name), byName?.get("*")];
    if (flagged.some((flags) => flags?.prod))
        return null;
    if ([...(registeredBy ?? [])].some((file) => file !== declaring))
        return "command-only";
    if (flagged.some((flags) => flags?.test))
        return "tests-only";
    return (facts.ownUses.get(exported.local) ?? 0) > 0 ? "own-file-only" : "unused";
}
function collectDeadForFile(file, fileFacts, byName, registrations) {
    const out = [];
    for (const exported of fileFacts.exports) {
        const category = categorise({ exported, declaring: file, facts: fileFacts, byName, registeredBy: registrations.get(exported.name) });
        if (category !== null)
            out.push({ file, name: exported.name, line: exported.line, category });
    }
    return out;
}
/**
 * Find exports that are never used by production code in another file.
 *
 * A re-export is never a use by itself, whether it names its exports (`export { a } from`,
 * `export { a as b } from`) or re-exports everything (`export * from`): each name is followed
 * through barrels, chains and cycles to a file that really imports it, and a name nobody
 * imports stays reported. Mark a barrel or `package.json` entry file as an entry point to
 * exempt its own exports and count everything it re-exports as used.
 *
 * @param ts - The TypeScript compiler API.
 * @param files - Every file to analyse. References are read from all of them.
 * @param options - Which files are examined and which are entry points.
 * @returns Dead exports in file and line order.
 */
export function analyzeExports(ts, files, options) {
    const entryPoints = options.entryPoints ?? new Set();
    const { facts, uses } = collectFacts(ts, files, new Set(options.commandCalls ?? DEFAULT_COMMAND_CALLS), options.tsconfigPaths);
    followReexports(facts, uses, entryPoints);
    const registrations = commandRegistrations(facts);
    const examined = files.filter((file) => options.isSource(file.path) && !isTestFile(file.path) && !entryPoints.has(file.path));
    const dead = [];
    for (const file of examined) {
        const fileFacts = facts.get(file.path);
        dead.push(...collectDeadForFile(file.path, fileFacts, uses.get(file.path), registrations));
    }
    return dead.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}
const ANALYSED_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
/**
 * Analyse a project on disk. Every TypeScript and JavaScript file under `root`
 * (outside `node_modules` and build output) supplies references; exports are
 * examined only in `srcDirs`.
 *
 * @param root - The project root.
 * @param options - Source directories and entry points.
 * @throws {Error} When TypeScript is not installed (see {@link loadTypeScript}), or a source
 *   directory is missing, outside the root or empty (see {@link resolveSourceDirs}).
 */
export function findDeadExports(root, options = {}) {
    const ts = loadTypeScript([root]);
    const srcDirs = resolveSourceDirs(root, options.srcDirs, ["src"]);
    const files = listFiles(root, root, { extensions: ANALYSED_EXTENSIONS }).filter((file) => !file.endsWith(".d.ts"));
    reconcileTrackedSourceFiles(root, files, srcDirs, ANALYSED_EXTENSIONS);
    const inputs = files.map((file) => ({ path: file, text: readSourceFile(root, file) }));
    for (const dir of srcDirs)
        requireSourceFiles(dir, inputs.filter((input) => isUnder(dir, input.path)).length);
    const tsconfigPaths = loadTsconfigPaths(root);
    return analyzeExports(ts, inputs, {
        isSource: (file) => srcDirs.some((dir) => isUnder(dir, file)),
        entryPoints: new Set((options.entryPoints ?? []).map((entry) => toPosix(path.normalize(entry)))),
        ...(options.commandCalls ? { commandCalls: options.commandCalls } : {}),
        ...(tsconfigPaths !== undefined ? { tsconfigPaths } : {}),
    });
}
