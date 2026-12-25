/**
 * Small, fail-closed parser for the gitleaks-compatible TOML rules subset.
 *
 * Supports `[[rules]]`, `[allowlist]`, and `[rules.allowlist]` tables with basic
 * strings, literal strings (single- and triple-quoted), comments, and single- or
 * multi-line string arrays. Any syntax outside this subset throws an explicit error.
 *
 * @packageDocumentation
 */

/** A parsed TOML key-value map using a null-prototype object. */
export type TomlTable = Record<string, string | readonly string[]>;

/** Top-level structure parsed from a gitleaks-compatible TOML file. */
export interface ParsedRulesToml {
  /** Optional global allowlist table (`[allowlist]`). */
  allowlist?: TomlTable;
  /** Rules declared in `[[rules]]` blocks, each with an optional nested allowlist. */
  rules: { table: TomlTable; allowlist?: TomlTable }[];
}

const SNIPPET_LEN = 24;
const VALID_KEY = /^[A-Za-z0-9_-]+$/;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const BASIC_ESCAPES: Readonly<Record<string, string>> = {
  n: "\n",
  r: "\r",
  t: "\t",
  '"': '"',
  "\\": "\\",
};

function createTable(): TomlTable {
  return Object.create(null) as TomlTable;
}

/** Advance past a single-quoted or triple-single-quoted literal string starting at `start`. */
function scanLiteralString(text: string, start: number): number {
  const close = text.startsWith("'''", start) ? "'''" : "'";
  const end = text.indexOf(close, start + close.length);
  if (end < 0) throw new Error("Unterminated literal string in TOML rules file.");
  return end + close.length;
}

/** Advance past a double-quoted basic string starting at `start`. */
function scanBasicString(text: string, start: number): number {
  let i = start + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") { i += 2; continue; }
    if (ch === '"') return i + 1;
    i += 1;
  }
  throw new Error("Unterminated basic string in TOML rules file.");
}

/** Strip a `#` comment outside string literals on a single line. */
function stripComment(line: string): string {
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === "'") { i = scanLiteralString(line, i); continue; }
    if (ch === '"') { i = scanBasicString(line, i); continue; }
    if (ch === "#") return line.slice(0, i);
    i += 1;
  }
  return line;
}

/** Count net unquoted `[` minus `]` brackets in `line`. */
function bracketDelta(line: string): number {
  let delta = 0;
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === "'") { i = scanLiteralString(line, i); continue; }
    if (ch === '"') { i = scanBasicString(line, i); continue; }
    if (ch === "[") delta += 1;
    else if (ch === "]") delta -= 1;
    i += 1;
  }
  return delta;
}

/** Collapse multi-line array assignments into single logical lines. */
function appendLogicalLine(state: { buffer: string; depth: number; out: string[] }, line: string): void {
  state.buffer = state.buffer === "" ? line : `${state.buffer} ${line}`;
  state.depth += bracketDelta(line);
  if (state.depth < 0) throw new Error(`Unmatched ']' in TOML rules file: ${line}`);
  if (state.depth === 0) { state.out.push(state.buffer); state.buffer = ""; }
}

function logicalLines(text: string): string[] {
  const state = { buffer: "", depth: 0, out: [] as string[] };
  for (const rawLine of text.split(/\r?\n/)) {
    const line = stripComment(rawLine).trim();
    if (line !== "") appendLogicalLine(state, line);
  }
  if (state.depth !== 0) throw new Error("Unterminated array in TOML rules file.");
  return state.out;
}

/** Decode escape sequences in a TOML basic string body. */
function unescapeBasic(body: string): string {
  const out: string[] = [];
  let i = 0;
  while (i < body.length) {
    if (body[i] !== "\\") { out.push(body[i] as string); i += 1; continue; }
    const next = body[i + 1] as string;
    const mapped = Object.hasOwn(BASIC_ESCAPES, next) ? BASIC_ESCAPES[next] : undefined;
    if (mapped === undefined) throw new Error(`Unsupported escape sequence \\${next} in TOML string.`);
    out.push(mapped);
    i += 2;
  }
  return out.join("");
}

/** Parse one TOML string token starting at `start`, returning the decoded value and next index. */
function parseStringAt(text: string, start: number): { value: string; next: number } {
  if (text.startsWith("'''", start)) {
    const next = scanLiteralString(text, start);
    return { value: text.slice(start + 3, next - 3), next };
  }
  if (text[start] === "'") {
    const next = scanLiteralString(text, start);
    return { value: text.slice(start + 1, next - 1), next };
  }
  if (text[start] === '"') {
    const next = scanBasicString(text, start);
    return { value: unescapeBasic(text.slice(start + 1, next - 1)), next };
  }
  throw new Error(`Expected string value in TOML rules file near: ${text.slice(start, start + SNIPPET_LEN)}`);
}

function skipWs(text: string, start: number, allowComma: boolean): number {
  let i = start;
  while (i < text.length && (text[i] === " " || text[i] === "\t" || (allowComma && text[i] === ","))) i += 1;
  return i;
}

/** Parse a TOML array of strings: `["a", 'b']`. */
function parseStringArray(raw: string): string[] {
  const inner = raw.slice(1, -1).trim();
  if (inner === "") return [];
  const items: string[] = [];
  let i = 0;
  while (i < inner.length) {
    i = skipWs(inner, i, true);
    if (i >= inner.length) break;
    const parsed = parseStringAt(inner, i);
    items.push(parsed.value);
    i = skipWs(inner, parsed.next, false);
    if (i < inner.length && inner[i] !== ",") {
      throw new Error(`Expected ',' in TOML array near: ${inner.slice(i, i + SNIPPET_LEN)}`);
    }
  }
  return items;
}

function parseValue(raw: string): string | string[] {
  if (raw.startsWith("[") && raw.endsWith("]")) return parseStringArray(raw);
  const parsed = parseStringAt(raw, 0);
  if (parsed.next !== raw.length) throw new Error(`Unexpected trailing characters in TOML value: ${raw}`);
  return parsed.value;
}

function assignKeyValue(target: TomlTable | undefined, line: string): void {
  if (target === undefined) throw new Error(`Key assignment outside any table in TOML rules file: ${line}`);
  const eq = line.indexOf("=");
  if (eq <= 0) throw new Error(`Invalid TOML line (expected key = value): ${line}`);
  const key = line.slice(0, eq).trim();
  if (!VALID_KEY.test(key)) throw new Error(`Invalid TOML key: ${key}`);
  if (FORBIDDEN_KEYS.has(key)) throw new Error(`Forbidden TOML key: ${key}`);
  target[key] = parseValue(line.slice(eq + 1).trim());
}

function switchSection(result: ParsedRulesToml, header: string): TomlTable {
  if (header === "[[rules]]") {
    const entry = { table: createTable() };
    result.rules.push(entry);
    return entry.table;
  }
  if (header === "[allowlist]") {
    result.allowlist ??= createTable();
    return result.allowlist;
  }
  if (header === "[rules.allowlist]") {
    const current = result.rules.at(-1);
    if (current === undefined) throw new Error("[rules.allowlist] must follow a [[rules]] table.");
    current.allowlist ??= createTable();
    return current.allowlist;
  }
  throw new Error(`Unsupported TOML section header: ${header}`);
}

/**
 * Parse a gitleaks-compatible TOML rules document.
 *
 * @param text - UTF-8 contents of the TOML file.
 * @throws {Error} On malformed syntax or unsupported sections/values.
 */
export function parseRulesToml(text: string): ParsedRulesToml {
  const result: ParsedRulesToml = { rules: [] };
  let active: TomlTable | undefined;
  for (const line of logicalLines(text)) {
    if (line.startsWith("[")) active = switchSection(result, line);
    else assignKeyValue(active, line);
  }
  return result;
}
