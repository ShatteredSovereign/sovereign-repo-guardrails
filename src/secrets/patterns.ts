/**
 * The shapes of secrets the scanner looks for.
 *
 * @packageDocumentation
 */

/** The category of a finding. The matched text is never reported. */
export type SecretKind = "provider-key" | "bearer-token" | "private-key" | "env-assignment";

/** A pattern and the kind of secret it indicates. */
interface SecretPattern {
  /** The category reported for a match. */
  kind: SecretKind;
  /** A global pattern. */
  pattern: RegExp;
}

/** Key shapes with a fixed prefix, each preceded by a non-alphanumeric character so a longer word never matches. */
export const PROVIDER_KEY_SHAPES: readonly string[] = [
  "sk-ant-[A-Za-z0-9_-]{24,}", // Anthropic
  "sk-proj-[A-Za-z0-9_-]{24,}", // OpenAI project keys
  "sk-(?:svcacct|admin)-[A-Za-z0-9_-]{24,}", // OpenAI service-account and admin keys
  "sk-[A-Za-z0-9]{32,}", // OpenAI legacy keys
  "xai-[A-Za-z0-9]{24,}", // xAI
  "gh[pousr]_[A-Za-z0-9]{20,}", // GitHub personal, OAuth, user-to-server, server-to-server and refresh tokens
  "github_pat_[A-Za-z0-9_]{20,}", // GitHub fine-grained token
  "glpat-[A-Za-z0-9_-]{20,}", // GitLab personal access token
  "AIza[0-9A-Za-z_-]{35}", // Google API key
  "AKIA[0-9A-Z]{16}", // AWS access key id
  "xox[baprs]-[A-Za-z0-9-]{10,}", // Slack
  "(?:sk|rk)_live_[A-Za-z0-9]{24,}", // Stripe live secret and restricted keys
  "npm_[A-Za-z0-9]{36}", // npm access token
  "hf_[A-Za-z0-9]{34,}", // Hugging Face
  "SG\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]{43}", // SendGrid
  "pypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{50,}", // PyPI upload token
  "dop_v1_[a-f0-9]{64}", // DigitalOcean
  "hooks\\.slack\\.com/services/T[A-Z0-9]{8,}/B[A-Z0-9]{8,}/[A-Za-z0-9]{20,}", // Slack incoming webhook
];

/** One alternation of every provider shape. */
const PROVIDER_KEYS = PROVIDER_KEY_SHAPES.join("|");

/** Patterns applied to every scanned line. */
export const LINE_PATTERNS: readonly SecretPattern[] = [
  { kind: "provider-key", pattern: new RegExp(`(?<![A-Za-z0-9])(?:${PROVIDER_KEYS})`, "g") },
  // The secret half of an AWS key pair has no prefix, so it is recognised by its name and 40-character value.
  { kind: "provider-key", pattern: /aws_?secret_?(?:access_?)?key["']?[ \t]*[:=][ \t]*["']?[A-Za-z0-9/+=]{40}(?![A-Za-z0-9/+=])/gi },
  // HTTP auth schemes are case-insensitive (RFC 9110), and `bearer …` is common in curl examples.
  { kind: "bearer-token", pattern: /(?<![A-Za-z0-9])bearer\s+[A-Za-z0-9\-._~+/]{20,}={0,2}/gi },
  {
    kind: "private-key",
    pattern: /-----BEGIN (?:(?:RSA |OPENSSH |EC |DSA |ENCRYPTED )?PRIVATE KEY|PGP PRIVATE KEY BLOCK)-----/g,
  },
];

/** Names that mark an environment variable as sensitive. */
const SENSITIVE_NAME = /(KEY|SECRET|TOKEN|PASSWORD|PRIVATE)/i;

/** Values that are obviously not real secrets. */
const PLACEHOLDER_VALUE = /^(\$\{|<|your[-_]|changeme|placeholder|example|replace|todo|xxx+|redacted)/i;

/**
 * True when `file` is a dotenv file: `.env` or `.env.*`.
 *
 * The check ignores case and accepts both path separators, because the same
 * file is `.env` and `.ENV` on Windows and (by default) macOS, and Windows
 * paths use backslashes. Windows also drops trailing dots and spaces from a
 * name, so `.env.` and `.env ` are the same file as `.env`.
 */
export function isEnvFile(file: string): boolean {
  const base = file.slice(Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")) + 1);
  let end = base.length;
  while (end > 0 && (base[end - 1] === "." || base[end - 1] === " ")) end -= 1; // A loop, not a regex: no backtracking.
  const name = base.slice(0, end).toLowerCase();
  return name === ".env" || name.startsWith(".env.");
}

/**
 * True when an assignment in a dotenv file does not hold a real secret: the name
 * is not sensitive, or the value is empty, a URL or a recognisable placeholder.
 *
 * @param name - The variable name.
 * @param value - The raw value as written, possibly quoted.
 */
export function isPlaceholder(name: string, value: string): boolean {
  const unquoted = value.trim().replace(/^['"]|['"]$/g, "");
  if (unquoted === "") return true;
  if (/^https?:\/\//i.test(unquoted)) return true;
  if (!SENSITIVE_NAME.test(name)) return true;
  return PLACEHOLDER_VALUE.test(unquoted);
}
