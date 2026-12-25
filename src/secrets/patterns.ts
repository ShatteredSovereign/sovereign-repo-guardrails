/**
 * The shapes of secrets the scanner looks for.
 *
 * @packageDocumentation
 */

/** The category of a finding. The matched text is never reported. */
export type SecretKind =
  | "provider-key"
  | "bearer-token"
  | "private-key"
  | "env-assignment"
  | "custom-rule"
  | "high-entropy";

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
  "pplx-[A-Za-z0-9]{40,}", // Perplexity
  "gsk_[A-Za-z0-9]{48,}", // Groq
  "r8_[A-Za-z0-9]{37}", // Replicate
  "gh[pousr]_[A-Za-z0-9]{20,}", // GitHub personal, OAuth, user-to-server, server-to-server and refresh tokens
  "github_pat_[A-Za-z0-9_]{20,}", // GitHub fine-grained token
  "gl(?:pat|rt|dt|ft)-[A-Za-z0-9_-]{20,}", // GitLab personal, runner, deploy and feed tokens
  "AIza[0-9A-Za-z_-]{35}", // Google API key
  "ya29\\.[0-9A-Za-z_-]{50,}", // Google OAuth2 access token
  "(?:AKIA|ASIA)[0-9A-Z]{16}", // AWS access and temporary session key id
  "xox[baprs]-[A-Za-z0-9-]{10,}", // Slack bot, app, user, refresh and config tokens
  "xapp-[0-9]-[A-Z0-9]+-[0-9]+-[a-f0-9]{64}", // Slack app-level token
  "(?:sk|rk)_live_[A-Za-z0-9]{24,}", // Stripe live secret and restricted keys
  "whsec_[A-Za-z0-9]{32,}", // Stripe webhook signing secret
  "npm_[A-Za-z0-9]{36}", // npm access token
  "hf_[A-Za-z0-9]{34,}", // Hugging Face
  "SG\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]{43}", // SendGrid
  "pypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{50,}", // PyPI upload token
  "do[opr]_v1_[a-f0-9]{64}", // DigitalOcean personal, OAuth and refresh tokens
  "hooks\\.slack\\.com/services/T[A-Z0-9]{8,}/B[A-Z0-9]{8,}/[A-Za-z0-9]{20,}", // Slack incoming webhook
  "discord(?:app)?\\.com/api/webhooks/[0-9]{17,20}/[A-Za-z0-9_-]{60,}", // Discord webhook
  "[0-9]{8,10}:AA[A-Za-z0-9_-]{33}", // Telegram bot token
  "lin_api_[A-Za-z0-9]{40}", // Linear API key
  "sbp_[a-f0-9]{40}", // Supabase personal access token
  "sb_secret_[A-Za-z0-9_-]{20,}", // Supabase secret key
  "(?:vercel|vcp)_[A-Za-z0-9_-]{24,}", // Vercel access token
  "cf(?:ut|at)_[A-Za-z0-9_-]{32,}", // Cloudflare API token
  "pscale_(?:tkn|pw|oauth)_[A-Za-z0-9_-]{32,}", // PlanetScale token
  "PMAK-[a-f0-9]{24}-[a-f0-9]{34}", // Postman API key
  "dp\\.(?:pt|st|sa|scim|audit)\\.[A-Za-z0-9]{40,}", // Doppler token
  "hvs\\.[A-Za-z0-9_-]{24,}", // HashiCorp Vault service token
  "sq0(?:atp|csp)-[A-Za-z0-9_-]{22,}", // Square access token
  "shp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}", // Shopify access token
  "xkeysib-[a-f0-9]{64}-[A-Za-z0-9]{16}", // Brevo API key
];

/** One alternation of every provider shape. */
const PROVIDER_KEYS = PROVIDER_KEY_SHAPES.join("|");

/** Patterns applied to every scanned line. A private key spans lines, so it is detected separately (see `privateKey.ts`). */
export const LINE_PATTERNS: readonly SecretPattern[] = [
  { kind: "provider-key", pattern: new RegExp(`(?<![A-Za-z0-9])(?:${PROVIDER_KEYS})`, "g") },
  // The secret half of an AWS key pair has no prefix, so it is recognised by its name and 40-character value.
  { kind: "provider-key", pattern: /aws_?secret_?(?:access_?)?key["']?[ \t]*[:=][ \t]*["']?[A-Za-z0-9/+=]{40}(?![A-Za-z0-9/+=])/gi },
  // HTTP auth schemes are case-insensitive (RFC 9110), and `bearer …` is common in curl examples.
  { kind: "bearer-token", pattern: /(?<![A-Za-z0-9])bearer\s+[A-Za-z0-9\-._~+/]{20,}={0,2}/gi },
];

/** Names that mark an environment variable as sensitive. */
const SENSITIVE_NAME = /(KEY|SECRET|TOKEN|PASSWORD|PRIVATE)/i;

/**
 * Last words of a name that say the variable describes a secret instead of holding one:
 * ACCESS_TOKEN_EXPIRE_MINUTES, KEY_PROVIDER_TYPE, PRIVATE_KEY_PATH, ENCRYPTION_KEY_ID.
 */
const DESCRIPTOR_WORD = new Set([
  "ALGORITHM", "COUNT", "DAYS", "DIR", "ENABLED", "ENDPOINT", "EXPIRE", "EXPIRES", "EXPIRY", "FIELD", "FILE", "HEADER",
  "HOST", "HOURS", "ID", "LENGTH", "LIMIT", "MINUTES", "MODE", "MS", "NAME", "PATH", "PORT", "PREFIX", "PROVIDER",
  "SECONDS", "SIZE", "SUFFIX", "TTL", "TYPE", "URI", "URL", "VERSION",
]);

/** Values that are obviously not real secrets. */
const PLACEHOLDER_VALUE = /^(\$\{|<|your[-_]|add[-_]|insert[-_]|enter[-_]|changeme|placeholder|example|replace|todo|xxx+|redacted)/i;

/** Placeholder fill anywhere in a value: an ellipsis, a run of x, or a run of asterisks. */
const PLACEHOLDER_FILL = /\.{3}|x{6,}|\*{3,}/i;

/** A value that is only the word for what it should be, such as AUTH_SECRET=secret. */
const PLACEHOLDER_WORD = /^(secret|password|token|key|none|null|undefined|dummy|fake)$/i;

/** Ten or more of the same letter or digit in a row, which no random key has. */
const REPEATED_RUN = /([A-Za-z0-9])\1{9,}/i;

/** Lowercase words joined by '-', '_' or '.', optionally ending in a small number: xoxb-test-token, synthetic-key-2. */
const LOWERCASE_WORDS = /^[a-z]+(?:[-_.][a-z]+)+(?:[-_.]\d{1,2})?$/;

/** An upper-case constant name used as a value: SECRET_SENTINEL_HEADER_TOKEN. */
const CONSTANT_NAME = /^[A-Z]+(?:_[A-Z]+)+$/;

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
 * True when a raw value looks like an obvious placeholder, empty string, or repeated fill.
 *
 * @param value - The raw or unquoted value.
 */
export function isPlaceholderValue(value: string): boolean {
  const unquoted = value.trim().replace(/^['"]|['"]$/g, "");
  return (
    unquoted === "" ||
    /^https?:\/\//i.test(unquoted) ||
    PLACEHOLDER_VALUE.test(unquoted) ||
    PLACEHOLDER_FILL.test(unquoted) ||
    PLACEHOLDER_WORD.test(unquoted) ||
    REPEATED_RUN.test(unquoted)
  );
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
  if (DESCRIPTOR_WORD.has(name.slice(name.lastIndexOf("_") + 1).toUpperCase())) return true;
  return PLACEHOLDER_VALUE.test(unquoted) || PLACEHOLDER_FILL.test(unquoted) || PLACEHOLDER_WORD.test(unquoted);
}

/** `value` without its trailing `=` characters, by a scan from the end that is linear in the length. */
function trimTrailingEquals(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 0x3d) end -= 1;
  return value.slice(0, end);
}

/**
 * True when text that a credential pattern matched is a stand-in, not a key: a run of ten identical
 * characters (ghp_xxxxxxxx...), or a value made only of lowercase words (xoxb-test-token,
 * Bearer synthetic-key), or, for a bearer value, only of an upper-case constant name. Random keys
 * have digits and mixed case, so none of these shapes is one.
 *
 * @param kind - The pattern's kind.
 * @param matched - The text it matched.
 */
function isPlaceholderCredential(kind: SecretKind, matched: string): boolean {
  if (REPEATED_RUN.test(matched)) return true;
  const value = kind === "bearer-token" ? trimTrailingEquals(matched.replace(/^bearer\s+/i, "")) : matched;
  return LOWERCASE_WORDS.test(value) || (kind === "bearer-token" && CONSTANT_NAME.test(value));
}

/**
 * True when text holds at least one match of pattern that is not a placeholder.
 *
 * @param kind - The pattern's kind.
 * @param pattern - A global pattern.
 * @param text - One line.
 */
export function hasCredential(kind: SecretKind, pattern: RegExp, text: string): boolean {
  for (const match of text.matchAll(pattern)) {
    if (!isPlaceholderCredential(kind, match[0])) return true;
  }
  return false;
}
