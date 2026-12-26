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

/** Resolved `baseUrl` and `paths` mappings from a project's `tsconfig.json`. */
export interface TsconfigPaths {
  /** POSIX path relative to the repository root, if `compilerOptions.baseUrl` is configured. */
  readonly baseUrl?: string;
  /** Map of alias pattern to target paths (POSIX relative to the repository root). */
  readonly paths: ReadonlyMap<string, readonly string[]>;
}

const MAX_EXTENDS_DEPTH = 10;
const MAX_TSCONFIG_BYTES = 1_000_000;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const JSON_WS = new Set([" ", "\t", "\n", "\r"]);

function skipDoubleQuoted(text: string, start: number): number {
  let i = start + 1;
  while (i < text.length) {
    if (text[i] === "\\") { i += 2; continue; }
    if (text[i] === '"') return i + 1;
    i += 1;
  }
  throw new Error("Unterminated string literal in tsconfig.json.");
}

function skipLineComment(text: string, start: number): number {
  let i = start + 2;
  while (i < text.length && text[i] !== "\n" && text[i] !== "\r") i += 1;
  return i;
}

function skipBlockComment(text: string, start: number): number {
  const end = text.indexOf("*/", start + 2);
  if (end < 0) throw new Error("Unterminated block comment in tsconfig.json.");
  return end + 2;
}

function stepCommentStrip(text: string, i: number, out: string[]): number {
  const ch = text[i];
  if (ch === '"') { const next = skipDoubleQuoted(text, i); out.push(text.slice(i, next)); return next; }
  if (ch === "/" && text[i + 1] === "/") return skipLineComment(text, i);
  if (ch === "/" && text[i + 1] === "*") return skipBlockComment(text, i);
  out.push(ch as string);
  return i + 1;
}

/** Remove `//` and `/* ... * /` comments outside strings. */
function stripComments(text: string): string {
  const out: string[] = [];
  let i = 0;
  while (i < text.length) i = stepCommentStrip(text, i, out);
  return out.join("");
}

function isTrailingComma(text: string, commaIndex: number): boolean {
  let j = commaIndex + 1;
  while (j < text.length && JSON_WS.has(text[j] as string)) j += 1;
  return text[j] === "}" || text[j] === "]";
}

/** Remove trailing commas before `}` or `]` outside strings. */
function stripTrailingCommas(text: string): string {
  const out: string[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') { const next = skipDoubleQuoted(text, i); out.push(text.slice(i, next)); i = next; continue; }
    if (ch === "," && isTrailingComma(text, i)) { i += 1; continue; }
    out.push(ch as string);
    i += 1;
  }
  return out.join("");
}

/**
 * Parse a JSONC string (JSON with comments and trailing commas).
 *
 * @param text - Raw JSONC text.
 */
export function parseJsonc(text: string): unknown {
  const parsed = JSON.parse(stripTrailingCommas(stripComments(text))) as unknown;
  assertJsonDepth(parsed, "tsconfig.json");
  return parsed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resolveExtendsPath(configDir: string, extendsSpec: string, realRoot: string): string | undefined {
  if (!extendsSpec.startsWith(".")) return undefined;
  const raw = path.resolve(configDir, extendsSpec);
  const candidate = existsSync(raw) ? raw : existsSync(`${raw}.json`) ? `${raw}.json` : undefined;
  if (candidate === undefined) return undefined;
  const realCandidate = realpathSync.native(candidate);
  if (!isInsideRoot(realRoot, realCandidate)) {
    throw new Error(`tsconfig extends path is outside the root: ${extendsSpec}`);
  }
  return realCandidate;
}

interface RawTsconfigLayer {
  readonly dir: string;
  readonly baseUrl?: string;
  readonly paths?: ReadonlyMap<string, readonly string[]>;
}

interface ChainState {
  readonly realRoot: string;
  readonly visited: Set<string>;
  readonly depth: number;
}

function extractPathsMap(rawPaths: unknown): Map<string, readonly string[]> | undefined {
  if (!isRecord(rawPaths)) return undefined;
  const map = new Map<string, readonly string[]>();
  for (const [key, value] of Object.entries(rawPaths)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    if (Array.isArray(value) && value.every((item) => typeof item === "string")) map.set(key, value);
  }
  return map;
}

function readBoundedJsonc(filePath: string): Record<string, unknown> {
  const fd = openSync(filePath, "r");
  let text: string;
  try {
    const size = fstatSync(fd).size;
    if (size > MAX_TSCONFIG_BYTES) throw new Error(`tsconfig file exceeds ${String(MAX_TSCONFIG_BYTES)} bytes: ${filePath}`);
    const buf = Buffer.alloc(size);
    const bytesRead = readSync(fd, buf, 0, size, 0);
    text = buf.subarray(0, bytesRead).toString("utf8");
  } finally {
    closeSync(fd);
  }
  const parsed = parseJsonc(text);
  if (!isRecord(parsed)) throw new Error(`Invalid tsconfig file (expected JSON object): ${filePath}`);
  return parsed;
}

function readParentLayers(dir: string, extendsValue: unknown, state: ChainState): RawTsconfigLayer[] {
  if (typeof extendsValue !== "string") return [];
  const parent = resolveExtendsPath(dir, extendsValue, state.realRoot);
  return parent !== undefined ? readLayerChain(parent, { ...state, depth: state.depth + 1 }) : [];
}

function readLayerChain(filePath: string, state: ChainState): RawTsconfigLayer[] {
  if (state.depth > MAX_EXTENDS_DEPTH || state.visited.has(filePath)) return [];
  state.visited.add(filePath);
  const parsed = readBoundedJsonc(filePath);
  const dir = path.dirname(filePath);
  const parentLayers = readParentLayers(dir, parsed["extends"], state);
  const opts = isRecord(parsed["compilerOptions"]) ? parsed["compilerOptions"] : undefined;
  const baseUrl = typeof opts?.["baseUrl"] === "string" ? opts["baseUrl"] : undefined;
  const paths = extractPathsMap(opts?.["paths"]);
  const current: RawTsconfigLayer = {
    dir,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
    ...(paths !== undefined ? { paths } : {}),
  };
  return [...parentLayers, current];
}

function toPosixRelative(root: string, absolutePath: string): string {
  const rel = path.relative(root, absolutePath).replaceAll("\\", "/");
  return rel === "" ? "." : rel;
}

function addLayerPaths(
  layerPaths: ReadonlyMap<string, readonly string[]>,
  anchor: string,
  realRoot: string,
  resolvedPaths: Map<string, readonly string[]>,
): void {
  for (const [pattern, targets] of layerPaths) {
    resolvedPaths.set(pattern, targets.map((t) => toPosixRelative(realRoot, path.resolve(anchor, t))));
  }
}

function applyLayer(
  layer: RawTsconfigLayer,
  baseUrlAbs: string | undefined,
  realRoot: string,
  resolvedPaths: Map<string, readonly string[]>,
): string | undefined {
  const nextBase = layer.baseUrl !== undefined ? path.resolve(layer.dir, layer.baseUrl) : baseUrlAbs;
  if (layer.paths !== undefined) addLayerPaths(layer.paths, nextBase ?? layer.dir, realRoot, resolvedPaths);
  return nextBase;
}

function mergeLayers(layers: readonly RawTsconfigLayer[], realRoot: string): TsconfigPaths | undefined {
  let baseUrlAbs: string | undefined;
  const resolvedPaths = new Map<string, readonly string[]>();
  for (const layer of layers) baseUrlAbs = applyLayer(layer, baseUrlAbs, realRoot, resolvedPaths);
  if (baseUrlAbs === undefined && resolvedPaths.size === 0) return undefined;
  return baseUrlAbs !== undefined ? { baseUrl: toPosixRelative(realRoot, baseUrlAbs), paths: resolvedPaths } : { paths: resolvedPaths };
}

/**
 * Load `baseUrl` and `paths` from `tsconfig.json` (and any relative `extends` chain) under `root`.
 * Returns `undefined` when `tsconfig.json` is absent or declares neither `baseUrl` nor `paths`.
 *
 * @param root - Project root directory.
 * @param configName - Config filename relative to `root` (default `"tsconfig.json"`).
 */
export function loadTsconfigPaths(root: string, configName = "tsconfig.json"): TsconfigPaths | undefined {
  const configPath = path.join(root, configName);
  if (!existsSync(configPath)) return undefined;
  const realRoot = realpathSync.native(root);
  const realConfig = realpathSync.native(configPath);
  if (!isInsideRoot(realRoot, realConfig)) {
    throw new Error(`tsconfig.json is outside the root: ${configPath}`);
  }
  return mergeLayers(readLayerChain(realConfig, { realRoot, visited: new Set<string>(), depth: 0 }), realRoot);
}
