/**
 * Zero-dependency `tsconfig.json` reader for `baseUrl` and `paths` alias resolution.
 *
 * Handles JSONC (line/block comments and trailing commas) and relative `extends` chains
 * with cycle detection, depth limits, size bounds, and root containment.
 *
 * @packageDocumentation
 */
import { closeSync, existsSync, fstatSync, openSync, readSync, realpathSync } from "node:fs";
import path from "node:path";
import { assertJsonDepth } from "../jsonSafe.js";
import { isInsideRoot } from "../paths.js";
const MAX_EXTENDS_DEPTH = 10;
const MAX_TSCONFIG_BYTES = 1_000_000;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const JSON_WS = new Set([" ", "\t", "\n", "\r"]);
function skipDoubleQuoted(text, start) {
    let i = start + 1;
    while (i < text.length) {
        if (text[i] === "\\") {
            i += 2;
            continue;
        }
        if (text[i] === '"')
            return i + 1;
        i += 1;
    }
    throw new Error("Unterminated string literal in tsconfig.json.");
}
function skipLineComment(text, start) {
    let i = start + 2;
    while (i < text.length && text[i] !== "\n" && text[i] !== "\r")
        i += 1;
    return i;
}
function skipBlockComment(text, start) {
    const end = text.indexOf("*/", start + 2);
    if (end < 0)
        throw new Error("Unterminated block comment in tsconfig.json.");
    return end + 2;
}
function stepCommentStrip(text, i, out) {
    const ch = text[i];
    if (ch === '"') {
        const next = skipDoubleQuoted(text, i);
        out.push(text.slice(i, next));
        return next;
    }
    if (ch === "/" && text[i + 1] === "/")
        return skipLineComment(text, i);
    if (ch === "/" && text[i + 1] === "*")
        return skipBlockComment(text, i);
    out.push(ch);
    return i + 1;
}
/** Remove `//` and `/* ... * /` comments outside strings. */
function stripComments(text) {
    const out = [];
    let i = 0;
    while (i < text.length)
        i = stepCommentStrip(text, i, out);
    return out.join("");
}
function isTrailingComma(text, commaIndex) {
    let j = commaIndex + 1;
    while (j < text.length && JSON_WS.has(text[j]))
        j += 1;
    return text[j] === "}" || text[j] === "]";
}
/** Remove trailing commas before `}` or `]` outside strings. */
function stripTrailingCommas(text) {
    const out = [];
    let i = 0;
    while (i < text.length) {
        const ch = text[i];
        if (ch === '"') {
            const next = skipDoubleQuoted(text, i);
            out.push(text.slice(i, next));
            i = next;
            continue;
        }
        if (ch === "," && isTrailingComma(text, i)) {
            i += 1;
            continue;
        }
        out.push(ch);
        i += 1;
    }
    return out.join("");
}
/**
 * Parse a JSONC string (JSON with comments and trailing commas).
 *
 * @param text - Raw JSONC text.
 */
export function parseJsonc(text) {
    const parsed = JSON.parse(stripTrailingCommas(stripComments(text)));
    assertJsonDepth(parsed, "tsconfig.json");
    return parsed;
}
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function resolveExtendsPath(configDir, extendsSpec, realRoot) {
    if (!extendsSpec.startsWith("."))
        return undefined;
    const raw = path.resolve(configDir, extendsSpec);
    const candidate = existsSync(raw) ? raw : existsSync(`${raw}.json`) ? `${raw}.json` : undefined;
    if (candidate === undefined)
        return undefined;
    const realCandidate = realpathSync.native(candidate);
    if (!isInsideRoot(realRoot, realCandidate)) {
        throw new Error(`tsconfig extends path is outside the root: ${extendsSpec}`);
    }
    return realCandidate;
}
function extractPathsMap(rawPaths) {
    if (!isRecord(rawPaths))
        return undefined;
    const map = new Map();
    for (const [key, value] of Object.entries(rawPaths)) {
        if (FORBIDDEN_KEYS.has(key))
            continue;
        if (Array.isArray(value) && value.every((item) => typeof item === "string"))
            map.set(key, value);
    }
    return map;
}
function readBoundedJsonc(filePath) {
    const fd = openSync(filePath, "r");
    let text;
    try {
        const size = fstatSync(fd).size;
        if (size > MAX_TSCONFIG_BYTES)
            throw new Error(`tsconfig file exceeds ${String(MAX_TSCONFIG_BYTES)} bytes: ${filePath}`);
        const buf = Buffer.alloc(size);
        const bytesRead = readSync(fd, buf, 0, size, 0);
        text = buf.subarray(0, bytesRead).toString("utf8");
    }
    finally {
        closeSync(fd);
    }
    const parsed = parseJsonc(text);
    if (!isRecord(parsed))
        throw new Error(`Invalid tsconfig file (expected JSON object): ${filePath}`);
    return parsed;
}
function readParentLayers(dir, extendsValue, state) {
    if (typeof extendsValue !== "string")
        return [];
    const parent = resolveExtendsPath(dir, extendsValue, state.realRoot);
    return parent !== undefined ? readLayerChain(parent, { ...state, depth: state.depth + 1 }) : [];
}
function readLayerChain(filePath, state) {
    if (state.depth > MAX_EXTENDS_DEPTH || state.visited.has(filePath))
        return [];
    state.visited.add(filePath);
    const parsed = readBoundedJsonc(filePath);
    const dir = path.dirname(filePath);
    const parentLayers = readParentLayers(dir, parsed["extends"], state);
    const opts = isRecord(parsed["compilerOptions"]) ? parsed["compilerOptions"] : undefined;
    const baseUrl = typeof opts?.["baseUrl"] === "string" ? opts["baseUrl"] : undefined;
    const paths = extractPathsMap(opts?.["paths"]);
    const current = {
        dir,
        ...(baseUrl !== undefined ? { baseUrl } : {}),
        ...(paths !== undefined ? { paths } : {}),
    };
    return [...parentLayers, current];
}
function toPosixRelative(root, absolutePath) {
    const rel = path.relative(root, absolutePath).replaceAll("\\", "/");
    return rel === "" ? "." : rel;
}
function addLayerPaths(layerPaths, anchor, realRoot, resolvedPaths) {
    for (const [pattern, targets] of layerPaths) {
        resolvedPaths.set(pattern, targets.map((t) => toPosixRelative(realRoot, path.resolve(anchor, t))));
    }
}
function applyLayer(layer, baseUrlAbs, realRoot, resolvedPaths) {
    const nextBase = layer.baseUrl !== undefined ? path.resolve(layer.dir, layer.baseUrl) : baseUrlAbs;
    if (layer.paths !== undefined)
        addLayerPaths(layer.paths, nextBase ?? layer.dir, realRoot, resolvedPaths);
    return nextBase;
}
function mergeLayers(layers, realRoot) {
    let baseUrlAbs;
    const resolvedPaths = new Map();
    for (const layer of layers)
        baseUrlAbs = applyLayer(layer, baseUrlAbs, realRoot, resolvedPaths);
    if (baseUrlAbs === undefined && resolvedPaths.size === 0)
        return undefined;
    return baseUrlAbs !== undefined ? { baseUrl: toPosixRelative(realRoot, baseUrlAbs), paths: resolvedPaths } : { paths: resolvedPaths };
}
/**
 * Load `baseUrl` and `paths` from `tsconfig.json` (and any relative `extends` chain) under `root`.
 * Returns `undefined` when `tsconfig.json` is absent or declares neither `baseUrl` nor `paths`.
 *
 * @param root - Project root directory.
 * @param configName - Config filename relative to `root` (default `"tsconfig.json"`).
 */
export function loadTsconfigPaths(root, configName = "tsconfig.json") {
    const configPath = path.join(root, configName);
    if (!existsSync(configPath))
        return undefined;
    const realRoot = realpathSync.native(root);
    const realConfig = realpathSync.native(configPath);
    if (!isInsideRoot(realRoot, realConfig)) {
        throw new Error(`tsconfig.json is outside the root: ${configPath}`);
    }
    return mergeLayers(readLayerChain(realConfig, { realRoot, visited: new Set(), depth: 0 }), realRoot);
}
