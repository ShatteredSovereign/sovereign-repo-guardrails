import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "../src/runner.js";
import { hasHighEntropySecret, shannonEntropy, validateEntropyThreshold } from "../src/secrets/entropy.js";
import { compileSafeRegex, loadRulesFile, parseRulesContent } from "../src/secrets/rules.js";
import { scanText } from "../src/secrets/scan.js";
import { parseRulesToml } from "../src/secrets/toml.js";
import { ExitCode } from "../src/types.js";
import { fakeSecrets } from "./helpers/secrets.js";

const fill = (n: number): string => "a1B2".repeat(Math.ceil(n / 4)).slice(0, n);

const dirs: string[] = [];

function makeDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "guardrails-rules-"));
  dirs.push(dir);
  return dir;
}

function capture(): { out: string[]; err: string[]; io: { out: (t: string) => void; err: (t: string) => void } } {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (t) => out.push(t), err: (t) => err.push(t) } };
}

afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

describe("expanded built-in provider-key shapes", () => {
  const samples: readonly [string, string][] = [
    ["AWS session key", "ASIA" + "A1B2C3D4E5F6G7H8"],
    ["Google OAuth2", "ya29." + fill(52)],
    ["Stripe webhook", "whsec_" + fill(34)],
    ["Slack app token", "xapp-1-A0123456789-1234567890-" + "a1b2c3d4".repeat(8)],
    ["Discord webhook", "https://discord.com/api/webhooks/123456789012345678/" + fill(64)],
    ["Telegram bot", "123456789:AA" + fill(33)],
    ["Linear API", "lin_api_" + fill(40)],
    ["Supabase PAT", "sbp_" + "a1b2c3d4e5".repeat(4)],
    ["Supabase secret", "sb_secret_" + fill(24)],
    ["Vercel token", "vercel_" + fill(26)],
    ["Cloudflare token", "cfut_" + fill(34)],
    ["Perplexity", "pplx-" + fill(42)],
    ["Groq", "gsk_" + fill(50)],
    ["Replicate", "r8_" + fill(37)],
    ["PlanetScale", "pscale_tkn_" + fill(34)],
    ["Postman", "PMAK-" + "a1b2c3d4e5f6a1b2c3d4e5f6" + "-" + "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5"],
    ["Doppler", "dp.pt." + fill(42)],
    ["Vault", "hvs." + fill(26)],
    ["Square", "sq0atp-" + fill(24)],
    ["Shopify", "shpat_" + "a1B2c3D4".repeat(4)],
    ["Brevo", "xkeysib-" + "a1b2c3d4".repeat(8) + "-" + fill(16)],
    ["GitLab runner", "glrt-" + fill(22)],
    ["DigitalOcean OAuth", "doo_v1_" + "a1b2c3d4".repeat(8)],
  ];

  for (const [label, sample] of samples) {
    it(`detects ${label}`, () => {
      const findings = scanText("config.ts", `const k = "${sample}";\n`);
      expect(findings).toEqual([{ file: "config.ts", line: 1, kind: "provider-key" }]);
    });
  }
});

describe("custom rules (TOML and JSON) and ReDoS validation", () => {
  it("parses gitleaks-compatible TOML with keywords, path filters, and global/per-rule allowlists", () => {
    const toml = [
      "# Global allowlist",
      "[allowlist]",
      'paths = ["^fixtures/"]',
      'stopwords = ["benign-stopword"]',
      'regexes = ["ACME_TEST_[0-9]+"]',
      "",
      "[[rules]]",
      'id = "acme-token"',
      'description = "Acme internal\\tAPI\\n\\r\\\\\\"token\\""',
      "regex = '''ACME_[A-Z0-9]{16}'''",
      "keywords = [",
      '  "acme_",',
      "  'ACME_'",
      "]",
      "path = '^src/'",
      "[rules.allowlist]",
      "paths = ['^src/ignored\\.ts$']",
      'stopwords = ["rule-exempt"]',
      "",
      "[[rules]]",
      'id = "simple-rule"',
      "regex = 'CUSTOM_[0-9]{8}'",
      "keywords = []",
    ].join("\n");

    const ruleset = parseRulesContent(toml, "gitleaks.toml");
    expect(ruleset.rules).toHaveLength(2);

    // Matches in src/app.ts
    expect(scanText("src/app.ts", "const t = 'ACME_1A2B3C4D5E6F7G8H';", { ruleset })).toEqual([
      { file: "src/app.ts", line: 1, kind: "custom-rule", ruleId: "acme-token" },
    ]);
    // Blocked by rule path filter
    expect(scanText("lib/app.ts", "const t = 'ACME_1A2B3C4D5E6F7G8H';", { ruleset })).toEqual([]);
    // Blocked by global allowlist path
    expect(scanText("fixtures/a.ts", "CUSTOM_12345678", { ruleset })).toEqual([]);
    // Blocked by rule allowlist path
    expect(scanText("src/ignored.ts", "ACME_1A2B3C4D5E6F7G8H", { ruleset })).toEqual([]);
    // Blocked by global stopword
    expect(scanText("src/app.ts", "ACME_1A2B3C4D5E6F7G8H // benign-stopword", { ruleset })).toEqual([]);
    // Blocked by rule stopword
    expect(scanText("src/app.ts", "ACME_1A2B3C4D5E6F7G8H // rule-exempt", { ruleset })).toEqual([]);
    // Blocked by global allowlist regex
    expect(scanText("src/app.ts", "ACME_TEST_123456789012", { ruleset })).toEqual([]);
    // Keyword prefilter skips non-matching lines
    expect(scanText("src/app.ts", "nothing here", { ruleset })).toEqual([]);
    // Second rule with empty keywords
    expect(scanText("any.ts", "id = CUSTOM_12345678", { ruleset })).toEqual([
      { file: "any.ts", line: 1, kind: "custom-rule", ruleId: "simple-rule" },
    ]);
  });

  it("loads JSON rules (object and array forms) and works end-to-end via CLI text and SARIF", () => {
    const dir = makeDir();
    const rulesPath = path.join(dir, "rules.json");
    writeFileSync(
      rulesPath,
      JSON.stringify({
        rules: [{ id: "corp-key", regex: "CORP_[A-Z0-9]{12}" }],
        allowlist: { stopwords: ["example"] },
      }),
    );
    writeFileSync(path.join(dir, "app.ts"), 'const k = "CORP_AB12CD34EF56";\n');

    const arrayParsed = parseRulesContent(JSON.stringify([{ id: "bare", regex: "BARE_[0-9]{6}" }]));
    expect(arrayParsed.rules).toHaveLength(1);

    const textCap = capture();
    expect(run(["secrets", "--rules", rulesPath, "--root", dir], textCap.io)).toBe(ExitCode.Findings);
    expect(textCap.out.join("")).toContain("app.ts:1  custom-rule (corp-key)");

    const sarifCap = capture();
    expect(run(["secrets", "--rules", rulesPath, "--format", "sarif", "--root", dir], sarifCap.io)).toBe(ExitCode.Findings);
    expect(sarifCap.out.join("")).toContain('"customRuleId": "corp-key"');
  });

  it("rejects ReDoS-shaped and malformed regexes fail-closed", () => {
    // Assembled at runtime so static analyzers do not mistake hostile test inputs for live regexes.
    const unsafe = [
      ["(a", "+)", "+"].join(""),
      ["(a", "*)", "*"].join(""),
      ["([a-z]", "+)", "+$"].join(""),
      ["(a|a", "a)", "+"].join(""),
      ["((a{1,5}", "))", "+"].join(""),
      ["(foo)", "\\1"].join(""),
      "",
      "a".repeat(1001),
      "[unclosed",
    ];
    for (const pattern of unsafe) {
      expect(() => compileSafeRegex(pattern, "g", "test")).toThrow();
    }
    // Safe patterns with character classes, escapes, non-quantified groups, and literal braces compile cleanly.
    expect(compileSafeRegex("\\([a-z]+\\){foo}[a-z+]+(?:ab|cd)", "g", "safe")).toBeInstanceOf(RegExp);
  });

  it("rejects malformed TOML and JSON rule files fail-closed", () => {
    const badToml = [
      "[[rules]]\nid = 'unterminated",
      '[[rules]]\nid = "unterminated',
      '[[rules]]\nid = "bad\\xescape"',
      '[[rules]]\nid = "trailing\\',
      "[[rules]]\nkeywords = ['a']] ",
      "[[rules]]\nkeywords = ['a'",
      "[[rules]]\nkeywords = ['a' 'b']",
      "[[rules]]\nid = 123",
      "[[rules]]\nid = 'ok' trailing",
      'orphan = "val"',
      "[[rules]]\nnot-an-assignment",
      "[[rules]]\nbad key! = 'x'",
      "[[rules]]\n__proto__ = 'x'",
      "[rules.allowlist]\nstopwords = ['a']",
      "[unknown.section]\nid = 'a'",
    ];
    for (const doc of badToml) {
      expect(() => parseRulesToml(doc)).toThrow();
    }

    expect(() => parseRulesContent("   ")).toThrow(/empty/);
    expect(() => parseRulesContent("[allowlist]\nstopwords = ['a']", "empty.toml")).toThrow(/at least one/);
    expect(() => parseRulesContent("{bad json", "bad.json")).toThrow(/Invalid JSON/);
    expect(() => parseRulesContent("{}", "bad.json")).toThrow(/non-empty 'rules'/);
    expect(() => parseRulesContent('{"rules": [123]}', "bad.json")).toThrow(/must be an object/);
    expect(() => parseRulesContent('{"rules": [{"id": "", "regex": "abc"}]}', "bad.json")).toThrow(/missing a non-empty 'id'/);
    expect(() => parseRulesContent('{"rules": [{"id": "x"}]}', "bad.json")).toThrow(/missing 'regex'/);
    expect(() => parseRulesContent('{"rules": [{"id": "x", "regex": "a", "keywords": "not-array"}]}', "bad.json")).toThrow(/Expected string array/);
    expect(() => parseRulesContent('{"rules": [{"id": "x", "regex": "a", "description": 42}]}', "bad.json")).toThrow(/Expected string/);
    expect(() => loadRulesFile("/nonexistent/path/rules.toml")).toThrow();
  });
});

describe("opt-in Shannon entropy detection", () => {
  it("computes entropy accurately and validates thresholds", () => {
    expect(shannonEntropy("")).toBe(0);
    expect(shannonEntropy("aaaaaaaaaa")).toBe(0);
    expect(shannonEntropy("aB3$kL9mP2qR7vW4xZ8yN1cF")).toBeGreaterThan(4.5);
    expect(validateEntropyThreshold(4.5)).toBe(4.5);
    for (const bad of [0, -1, 8.1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => validateEntropyThreshold(bad)).toThrow(/Invalid entropy threshold/);
    }
  });

  it("is off by default, catches high-entropy secrets when enabled, and allowlists benign artifacts", () => {
    const highEntropy = "aB9kL2mP7qR4vW8xZ3yN6cF1dH5jT0uE";
    const line = `const secret = "${highEntropy}";`;

    // Off by default
    expect(scanText("app.ts", line)).toEqual([]);
    // On with --entropy
    expect(scanText("app.ts", line, { entropy: true })).toEqual([{ file: "app.ts", line: 1, kind: "high-entropy" }]);
    // Unquoted assignment RHS
    expect(scanText("app.conf", `secret=${highEntropy}`, { entropy: true })).toEqual([
      { file: "app.conf", line: 1, kind: "high-entropy" },
    ]);

    // Allowlisted benign high-entropy strings
    const benign = [
      'const id = "550e8400-e29b-41d4-a716-446655440000";', // UUID
      'const sha1 = "2fd4e1c67a2d28fced849ee1bb76e7391b93eb12";', // 40-char hex SHA-1
      'const sha256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";', // 64-char hex
      'const sri = "sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=";', // SRI digest
      'const lowClasses = "abcdefghijklmnopqrstuvwxyz";', // < 3 character classes
      'const placeholder = "placeholder_aB9kL2mP7qR4vW8xZ3yN";', // placeholder prefix
      'const short = "aB9kL2mP";', // too short
    ];
    for (const sample of benign) {
      expect(hasHighEntropySecret(sample)).toBe(false);
    }

    // Does not duplicate when provider-key already matched
    const ghp = fakeSecrets.githubToken();
    expect(scanText("app.ts", `const k = "${ghp}";`, { entropy: true })).toEqual([
      { file: "app.ts", line: 1, kind: "provider-key" },
    ]);

    // CLI integration
    const dir = makeDir();
    writeFileSync(path.join(dir, "app.ts"), line + "\n");
    const cap = capture();
    expect(run(["secrets", "--entropy", "--entropy-threshold", "4.2", "--root", dir], cap.io)).toBe(ExitCode.Findings);
    expect(cap.out.join("")).toContain("app.ts:1  high-entropy");

    const bad = capture();
    expect(run(["secrets", "--entropy", "--entropy-threshold", "99", "--root", dir], bad.io)).toBe(ExitCode.Failure);
    expect(bad.err.join("")).toMatch(/Invalid entropy threshold/);
  });
});

describe("additional rules, TOML, and entropy edge cases", () => {
  it("handles escaped char classes, non-quantified nested groups, top-level alternation, trailing TOML commas, nested JSON allowlists, and oversized rule files", () => {
    // Escaped char class + non-quantified nested group + top-level alternation + unmatched ) rejected by RegExp
    expect(compileSafeRegex("[a\\]b]+|(a(b)+)", "g", "ok")).toBeInstanceOf(RegExp);
    expect(() => compileSafeRegex("abc)", "g", "unmatched")).toThrow(/Invalid regex/);

    // TOML without global allowlist and with trailing comma in array
    const simpleToml = parseRulesContent("[[rules]]\nid = 'r1'\nregex = 'TOK_[0-9]{4}'\nkeywords = ['tok_',]\n", "r.toml");
    expect(scanText("a.ts", "TOK_1234", { ruleset: simpleToml })).toEqual([
      { file: "a.ts", line: 1, kind: "custom-rule", ruleId: "r1" },
    ]);

    // JSON with per-rule allowlist, and non-object JSON root
    const jsonNested = parseRulesContent(
      JSON.stringify({ rules: [{ id: "r2", regex: "AAA_[0-9]{4}", allowlist: { stopwords: ["skip"] } }] }),
      "r.json",
    );
    expect(scanText("a.ts", "AAA_1234 skip", { ruleset: jsonNested })).toEqual([]);
    expect(() => parseRulesContent("123", "num.json")).toThrow(/non-empty 'rules'/);

    // Oversized rules file (> 2 MB) fails closed
    const dir = makeDir();
    const huge = path.join(dir, "huge.toml");
    writeFileSync(huge, "a".repeat(2_000_005));
    expect(() => loadRulesFile(huge)).toThrow(/exceeds/);

    // Entropy with uppercase+digits+symbols (no lowercase) and SARIF --entropy flag
    const upperSym = "A9K2M7Q4V8X3Y6C1D5J0+U2/E8=W4";
    expect(hasHighEntropySecret(`const t = "${upperSym}";`)).toBe(true);
    writeFileSync(path.join(dir, "e.ts"), `const t = "${upperSym}";\n`);
    const sarifCap = capture();
    expect(run(["secrets", "--entropy", "--format", "sarif", "--root", dir], sarifCap.io)).toBe(ExitCode.Findings);
    expect(sarifCap.out.join("")).toContain("--entropy");
  });
});
