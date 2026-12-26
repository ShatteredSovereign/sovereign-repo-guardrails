/**
 * Custom secret rules: loads JSON or gitleaks-compatible TOML rule files,
 * validates regexes against syntax errors and catastrophic backtracking (ReDoS),
 * and evaluates rules + allowlists against scanned lines.
 *
 * @packageDocumentation
 */

import { readBoundedUtf8 } from "../boundedRead.js";
import { parseJsonSafe } from "../jsonSafe.js";
import { parseRulesToml } from "./toml.js";

/** Compiled allowlist for global or per-rule filtering. */
export interface CompiledAllowlist {
  /** File path patterns to ignore. */
  readonly paths: readonly RegExp[];
  /** Line/value patterns to ignore. */
  readonly regexes: readonly RegExp[];
  /** Lowercased substrings whose presence suppresses a match. */
  readonly stopwords: readonly string[];
}

/** A validated, compiled custom secret rule. */
export interface CompiledSecretRule {
  /** Stable identifier reported on findings. */
  readonly id: string;
  /** Optional human description. */
  readonly description?: string;
  /** Compiled global regex. */
  readonly regex: RegExp;
  /** Optional lowercased keywords for fast prefiltering. */
  readonly keywords: readonly string[];
  /** Optional path filter regex. */
  readonly path?: RegExp;
  /** Optional per-rule allowlist. */
  readonly allowlist?: CompiledAllowlist;
}

/** A compiled custom ruleset loaded from JSON or TOML. */
export interface CompiledRuleset {
  /** Rules evaluated on every scanned line. */
  readonly rules: readonly CompiledSecretRule[];
  /** Optional top-level allowlist applied to all custom rules. */
  readonly allowlist?: CompiledAllowlist;
}

const MAX_REGEX_LENGTH = 1000;
const MAX_RULES_BYTES = 2_000_000;
const BACKREFERENCE = /\\[1-9]/;
const QUANTIFIER_CHARS = new Set(["+", "*", "?"]);

/** True when `source[i]` starts a regex quantifier (`+`, `*`, `?`, or `{n,m}`). */
function quantifierEnd(source: string, index: number): number {
  const ch = source[index] ?? "";
  if (QUANTIFIER_CHARS.has(ch)) return index + 1;
  if (ch !== "{") return -1;
  const close = source.indexOf("}", index + 1);
  return close > index && /^\{\d+(?:,\d*)?\}$/.test(source.slice(index, close + 1)) ? close + 1 : -1;
}

/** Advance past a character class `[...]` starting at `start`. */
function skipCharClass(source: string, start: number): number {
  let i = start + 1;
  while (i < source.length) {
    if (source[i] === "\\") { i += 2; continue; }
    if (source[i] === "]") return i + 1;
    i += 1;
  }
  return source.length;
}

/**
 * Scan `source` for nested quantifiers: a parenthesised group that itself contains
 * a quantifier (or alternation) and is followed by a quantifier.
 */
interface GroupState {
  hasQuantifier: boolean;
  hasAlternation: boolean;
}

function closeRegexGroup(source: string, index: number, stack: GroupState[]): { nested: boolean; next: number } {
  const closed = stack.pop() as GroupState;
  const qEnd = quantifierEnd(source, index + 1);
  if (qEnd > 0 && (closed.hasQuantifier || closed.hasAlternation)) return { nested: true, next: qEnd };
  const parent = stack.at(-1);
  if (parent !== undefined && (closed.hasQuantifier || qEnd > 0)) parent.hasQuantifier = true;
  return { nested: false, next: qEnd > 0 ? qEnd : index + 1 };
}

function stepRegexScan(source: string, i: number, stack: GroupState[]): { nested: boolean; next: number } {
  const ch = source[i];
  if (ch === "\\") return { nested: false, next: i + 2 };
  if (ch === "[") return { nested: false, next: skipCharClass(source, i) };
  if (ch === "(") { stack.push({ hasQuantifier: false, hasAlternation: false }); return { nested: false, next: i + 1 }; }
  if (ch === ")") return stack.length > 0 ? closeRegexGroup(source, i, stack) : { nested: false, next: i + 1 };
  if (ch === "|") { const top = stack.at(-1); if (top) top.hasAlternation = true; return { nested: false, next: i + 1 }; }
  const qEnd = quantifierEnd(source, i);
  if (qEnd > 0) { const top = stack.at(-1); if (top) top.hasQuantifier = true; return { nested: false, next: qEnd }; }
  return { nested: false, next: i + 1 };
}

function hasNestedQuantifier(source: string): boolean {
  const stack: GroupState[] = [];
  let i = 0;
  while (i < source.length) {
    const step = stepRegexScan(source, i, stack);
    if (step.nested) return true;
    i = step.next;
  }
  return false;
}

/**
 * Validate and compile a user-supplied regular expression, rejecting empty patterns,
 * oversized patterns, backreferences, nested quantifiers (ReDoS), and syntax errors.
 *
 * @param source - Regular expression source string.
 * @param flags - RegExp flags (e.g. `"g"` or `""`).
 * @param label - Context label included in error messages.
 */
export function compileSafeRegex(source: string, flags: string, label: string): RegExp {
  if (source.length === 0 || source.length > MAX_REGEX_LENGTH) {
    throw new Error(`Invalid regex for ${label}: length must be between 1 and ${String(MAX_REGEX_LENGTH)}.`);
  }
  if (BACKREFERENCE.test(source) || hasNestedQuantifier(source)) {
    throw new Error(`Unsafe regex rejected (potential ReDoS) for ${label}.`);
  }
  try {
    return new RegExp(source, flags);
  } catch (error) {
    throw new Error(`Invalid regex for ${label}: ${(error as Error).message}`, { cause: error });
  }
}

function asStringArray(value: unknown, label: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    throw new Error(`Expected string array for ${label}.`);
  }
  return value;
}

function asOptionalString(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new Error(`Expected string for ${label}.`);
  return value;
}

function compileAllowlist(raw: Record<string, unknown> | undefined, label: string): CompiledAllowlist | undefined {
  if (raw === undefined) return undefined;
  const paths = asStringArray(raw["paths"], `${label}.paths`).map((p, idx) => compileSafeRegex(p, "", `${label}.paths[${String(idx)}]`));
  const regexes = asStringArray(raw["regexes"], `${label}.regexes`).map((r, idx) => compileSafeRegex(r, "", `${label}.regexes[${String(idx)}]`));
  const stopwords = asStringArray(raw["stopwords"], `${label}.stopwords`).map((w) => w.toLowerCase());
  return { paths, regexes, stopwords };
}

function compileOneRule(raw: Record<string, unknown>, allowlistRaw: Record<string, unknown> | undefined, index: number): CompiledSecretRule {
  const id = asOptionalString(raw["id"], `rules[${String(index)}].id`);
  const regexSrc = asOptionalString(raw["regex"], `rules[${String(index)}].regex`);
  if (!id || id.trim() === "") throw new Error(`Rule at index ${String(index)} is missing a non-empty 'id'.`);
  if (!regexSrc) throw new Error(`Rule '${id}' is missing 'regex'.`);
  const description = asOptionalString(raw["description"], `rule '${id}'.description`);
  const pathSrc = asOptionalString(raw["path"], `rule '${id}'.path`);
  const keywords = asStringArray(raw["keywords"], `rule '${id}'.keywords`).map((k) => k.toLowerCase());
  const allowlist = compileAllowlist(allowlistRaw, `rule '${id}'.allowlist`);
  return {
    id,
    ...(description !== undefined ? { description } : {}),
    regex: compileSafeRegex(regexSrc, "g", `rule '${id}'.regex`),
    keywords,
    ...(pathSrc !== undefined ? { path: compileSafeRegex(pathSrc, "", `rule '${id}'.path`) } : {}),
    ...(allowlist !== undefined ? { allowlist } : {}),
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonValue(text: string): unknown {
  try {
    return parseJsonSafe(text, "JSON rules file");
  } catch (error) {
    throw new Error(`Invalid JSON rules file: ${(error as Error).message}`, { cause: error });
  }
}

function compileJsonRuleItem(item: unknown, idx: number): CompiledSecretRule {
  if (!isPlainObject(item)) throw new Error(`Rule at index ${String(idx)} must be an object.`);
  const nested = isPlainObject(item["allowlist"]) ? item["allowlist"] : undefined;
  return compileOneRule(item, nested, idx);
}

function parseJsonRules(text: string): CompiledRuleset {
  const parsed = parseJsonValue(text);
  const rawRules = Array.isArray(parsed) ? parsed : isPlainObject(parsed) ? parsed["rules"] : undefined;
  if (!Array.isArray(rawRules) || rawRules.length === 0) {
    throw new Error("JSON rules file must contain a non-empty 'rules' array.");
  }
  const rawAllowlist = isPlainObject(parsed) && isPlainObject(parsed["allowlist"]) ? parsed["allowlist"] : undefined;
  const allowlist = compileAllowlist(rawAllowlist, "allowlist");
  const rules = rawRules.map(compileJsonRuleItem);
  return allowlist ? { rules, allowlist } : { rules };
}

function parseTomlRules(text: string): CompiledRuleset {
  const parsed = parseRulesToml(text);
  if (parsed.rules.length === 0) throw new Error("TOML rules file must declare at least one [[rules]] block.");
  const allowlist = compileAllowlist(parsed.allowlist, "allowlist");
  const rules = parsed.rules.map((entry, idx) => compileOneRule(entry.table, entry.allowlist, idx));
  return allowlist ? { rules, allowlist } : { rules };
}

/**
 * Parse a rules document from UTF-8 text (JSON or gitleaks-compatible TOML).
 *
 * @param text - File contents.
 * @param filePath - Optional path hint (used to choose JSON vs TOML when ambiguous).
 */
export function parseRulesContent(text: string, filePath = ""): CompiledRuleset {
  const trimmed = text.trim();
  if (trimmed === "") throw new Error("Custom rules file is empty.");
  const lowerPath = filePath.toLowerCase();
  const isTomlSection = /^\[{1,2}[A-Za-z0-9_.-]+\]{1,2}/.test(trimmed);
  const isJson = lowerPath.endsWith(".json") || (!lowerPath.endsWith(".toml") && (trimmed.startsWith("{") || (trimmed.startsWith("[") && !isTomlSection)));
  return isJson ? parseJsonRules(trimmed) : parseTomlRules(trimmed);
}

/**
 * Load and validate a custom rules file from disk (JSON or gitleaks-compatible TOML).
 *
 * @param filePath - Path to the rules file.
 * @throws {Error} When the file cannot be read or contains invalid/unsafe rules.
 */
export function loadRulesFile(filePath: string): CompiledRuleset {
  try {
    return parseRulesContent(readBoundedUtf8(filePath, MAX_RULES_BYTES), filePath);
  } catch (error) {
    const message = (error as Error).message;
    if (message.startsWith("Not a regular file:")) {
      throw new Error(`Custom rules path is not a regular file: ${filePath}`, { cause: error });
    }
    if (message.startsWith("File exceeds ")) {
      throw new Error(`Custom rules file exceeds ${String(MAX_RULES_BYTES)} bytes: ${filePath}`, { cause: error });
    }
    throw error;
  }
}

function isPathAllowlisted(allowlist: CompiledAllowlist | undefined, file: string): boolean {
  return allowlist !== undefined && allowlist.paths.some((pattern) => pattern.test(file));
}

function isMatchAllowlisted(allowlist: CompiledAllowlist | undefined, matched: string, lowerLine: string): boolean {
  if (allowlist === undefined) return false;
  if (allowlist.stopwords.some((word) => lowerLine.includes(word))) return true;
  return allowlist.regexes.some((pattern) => pattern.test(matched));
}

interface LineContext {
  readonly file: string;
  readonly line: string;
  readonly lowerLine: string;
  readonly globalAllowlist?: CompiledAllowlist;
}

function hasUnallowlistedMatch(rule: CompiledSecretRule, ctx: LineContext): boolean {
  for (const match of ctx.line.matchAll(rule.regex)) {
    const allowGlobal = isMatchAllowlisted(ctx.globalAllowlist, match[0], ctx.lowerLine);
    const allowLocal = isMatchAllowlisted(rule.allowlist, match[0], ctx.lowerLine);
    if (!allowGlobal && !allowLocal) return true;
  }
  return false;
}

function ruleMatchesLine(rule: CompiledSecretRule, ctx: LineContext): boolean {
  if (rule.path !== undefined && !rule.path.test(ctx.file)) return false;
  if (isPathAllowlisted(rule.allowlist, ctx.file)) return false;
  if (rule.keywords.length > 0 && !rule.keywords.some((kw) => ctx.lowerLine.includes(kw))) return false;
  return hasUnallowlistedMatch(rule, ctx);
}

/**
 * Return the IDs of all custom rules in `ruleset` that match `line` in `file`.
 *
 * @param ruleset - Compiled ruleset.
 * @param file - POSIX path of the file being scanned.
 * @param line - One folded line of text.
 */
export function matchCustomRules(ruleset: CompiledRuleset, file: string, line: string): string[] {
  if (isPathAllowlisted(ruleset.allowlist, file)) return [];
  const ctx: LineContext = { file, line, lowerLine: line.toLowerCase(), ...(ruleset.allowlist ? { globalAllowlist: ruleset.allowlist } : {}) };
  const matched: string[] = [];
  for (const rule of ruleset.rules) {
    if (ruleMatchesLine(rule, ctx)) matched.push(rule.id);
  }
  return matched;
}
