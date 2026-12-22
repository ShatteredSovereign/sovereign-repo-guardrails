/**
 * Builds the benchmark report from two results files written by run.mjs.
 *
 * Usage:
 *   node scripts/benchmark/report.mjs --before before.json --after results.json --work /tmp/guardrails-targets > report.md
 *
 * Every number in the report is computed here from those files. The target repositories
 * (--work) are read only to say why a finding disappeared between the two runs.
 *
 * @packageDocumentation
 */
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * Read one command-line option.
 *
 * @param {string} name - The option.
 * @returns {string} The value.
 */
function option(name) {
  const at = process.argv.indexOf(name);
  if (at === -1) throw new Error("missing " + name);
  return process.argv[at + 1];
}

const before = JSON.parse(readFileSync(option("--before"), "utf8"));
const after = JSON.parse(readFileSync(option("--after"), "utf8"));
const work = option("--work");

const DESCRIPTOR = new Set(["ALGORITHM", "COUNT", "DAYS", "DIR", "ENABLED", "ENDPOINT", "EXPIRE", "EXPIRES", "EXPIRY", "FIELD", "FILE", "HEADER", "HOST", "HOURS", "ID", "LENGTH", "LIMIT", "MINUTES", "MODE", "MS", "NAME", "PATH", "PORT", "PREFIX", "PROVIDER", "SECONDS", "SIZE", "SUFFIX", "TTL", "TYPE", "URI", "URL", "VERSION"]);

/**
 * Format a table.
 *
 * @param {string[]} head - Column titles.
 * @param {(string | number)[][]} rows - Rows.
 * @returns {string} Markdown.
 */
function table(head, rows) {
  const line = (cells) => "| " + cells.join(" | ") + " |";
  return [line(head), line(head.map(() => "---")), ...rows.map(line)].join("\n");
}

/**
 * Thousands separators.
 *
 * @param {number} value - A number.
 * @returns {string} Text.
 */
function num(value) {
  return value.toLocaleString("en-US");
}

const key = (repo, f) => repo + ":" + f.file + ":" + f.line + ":" + f.kind;
const countBy = (items, pick) => items.reduce((acc, item) => ({ ...acc, [pick(item)]: (acc[pick(item)] ?? 0) + 1 }), {});
const afterByRepo = new Map(after.results.map((r) => [r.repo, r]));

/**
 * Say why a finding that the old build reported is gone in the new one, by reading its source line.
 *
 * @param {string} repo - owner/name.
 * @param {{ file: string, line: number, kind: string }} f - The finding.
 * @returns {string} A cause.
 */
function cause(repo, f) {
  const text = readFileSync(path.join(work, repo.replace("/", "_"), f.file), "utf8").split(/\r?\n/)[f.line - 1] ?? "";
  if (f.kind === "env-assignment") {
    const name = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)/.exec(text)?.[1] ?? "";
    return DESCRIPTOR.has(name.slice(name.lastIndexOf("_") + 1).toUpperCase()) ? "dotenv name that describes a secret (`*_TYPE`, `*_MINUTES`, `*_ID`)" : "dotenv placeholder value";
  }
  return /([A-Za-z0-9])\1{9,}/i.test(text) ? "key shape filled with one repeated character" : "token written as lowercase words";
}

const removed = [];
for (const row of before.results) {
  const keep = new Set(afterByRepo.get(row.repo).secrets.findings.map((f) => key(row.repo, f)));
  for (const f of row.secrets.findings) if (!keep.has(key(row.repo, f))) removed.push({ repo: row.repo, f, why: cause(row.repo, f) });
}

const all = (run) => run.results.flatMap((r) => r.secrets.findings.map((f) => ({ repo: r.repo, ...f })));
const bAll = all(before);
const aAll = all(after);
const kinds = ["provider-key", "bearer-token", "env-assignment", "private-key"];
const files = after.results.reduce((sum, r) => sum + r.secrets.filesScanned, 0);
const secretsMs = after.results.reduce((sum, r) => sum + r.secrets.ms, 0);
const bProd = bAll.filter((f) => f.production).length;
const aProd = aAll.filter((f) => f.production).length;

const out = [];
const say = (...lines) => out.push(...lines, "");

say(
  "# sovereign-repo-guardrails on 15 popular public AI and TypeScript repositories",
  "Run on " + new Date(after.ranAt).toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "long", day: "numeric", year: "numeric" }) + " (America/Chicago) with Node " + after.node + ". Every number below is computed from the two results files next to this report (`before-results.json` and `results.json`) by `scripts/benchmark/report.mjs`. Nothing is estimated.",
);

say(
  "## Headline",
  "- Repositories: **" + after.results.length + "**, each pinned to the commit scanned (table below). " + num(files) + " git-tracked text files scanned by `secrets` in " + (secretsMs / 1000).toFixed(1) + " s in total.",
  "- **Before** (v" + before.version + " at " + before.toolCommit.slice(0, 7) + ", the build on `main` that day): **" + bAll.length + " secret findings**, " + bProd + " of them outside test, docs and example paths by my path filter.",
  "- **After** the fixes in this PR: **" + aAll.length + " findings**, " + aProd + " outside those paths. " + removed.length + " findings were false positives the scanner no longer reports; " + (bAll.length - removed.length) + " are unchanged.",
  "- I read the source line behind every finding that remains and behind the " + bProd + " that sat outside test and docs paths before the fix. I found **no live-looking production credential** in any of the 15 repositories. What is left is shape-valid fixtures: AWS's published example key, fake keys with a readable word in them, and sample defaults in `.env.example` files.",
  "- A secret scanner should be quiet when nothing is wrong. The old build raised " + bAll.length + " findings on repositories where a careful read found no real credential. That is the bug this run found, and it is fixed here with unit tests.",
);

say(
  "## Targets and secret findings",
  table(
    ["Repository", "Commit", "Files scanned", "Before", "After", "Before outside test/docs paths", "After outside test/docs paths"],
    before.results.map((b) => {
      const a = afterByRepo.get(b.repo);
      const bp = b.secrets.findings.filter((f) => f.production).length;
      const ap = a.secrets.findings.filter((f) => f.production).length;
      return ["[" + b.repo + "](https://github.com/" + b.repo + "/tree/" + b.sha + ")", "`" + b.sha.slice(0, 7) + "`", num(a.secrets.filesScanned), b.secrets.findings.length, a.secrets.findings.length, bp, ap];
    }),
  ),
  "Total: " + bAll.length + " before, " + aAll.length + " after.",
);

say(
  "## By kind",
  table(["Kind", "Before", "After"], kinds.map((k) => [k, bAll.filter((f) => f.kind === k).length, aAll.filter((f) => f.kind === k).length])),
);

const causes = countBy(removed, (r) => r.why);
say(
  "## Before and after: what the fixes remove",
  "I read the first run's findings and found " + Object.keys(causes).length + " false-positive classes. The fixes are in `src/secrets/patterns.ts`, with unit tests that also pin down what is still flagged.",
  table(["Why the finding is gone", "Findings removed"], Object.entries(causes).sort((x, y) => y[1] - x[1]).map(([why, c]) => [why, c])),
  "Examples, all read from the source at the pinned commits:",
  "- `Authorization: Bearer expired-access-token` in a test of modelcontextprotocol/typescript-sdk, and `Bearer synthetic-parent-key` in openai/openai-agents-js. Lowercase words are not a key.",
  "- `ghp_` followed by a run of x in google-gemini/gemini-cli `environmentSanitization.test.ts`. A run of one character is a placeholder.",
  "- `ACCESS_TOKEN_EXPIRE_MINUTES=60`, `KEY_PROVIDER_TYPE=local` and `GITLAB_ACCESS_TOKEN_TYPE=personal` in langgenius/dify and mastra-ai/mastra. The README says the rule is for names such as `*_KEY` and `*_TOKEN`, but the code matched the word anywhere in the name.",
  "What did not change on purpose: AWS's published example access key id (the one whose body ends in EXAMPLE) is still flagged, because this tool's own README demo shows it blocking a commit, and a real key can hide among fixtures that look like it. A `.env.example` value that looks real is still flagged, because committed templates are where real keys leak.",
);

const deadRows = after.results.filter((r) => r.deadExports).map((r) => [r.repo, r.deadExports.entries, r.deadExports.byCategory.unused ?? 0, r.deadExports.byCategory["tests-only"] ?? 0, r.deadExports.byCategory["own-file-only"] ?? 0, (r.deadExports.ms / 1000).toFixed(1) + " s"]);
say(
  "## Dead exports",
  "Run only where the public entry points are knowable from `package.json`. Packages that expose every file (a `\"./*\"` export, as openai-node and anthropic-sdk-typescript do) or that are used by sibling packages through their package names cannot be judged this way, so they are not included. The result is the same before and after; the fixes do not touch this command.",
  table(["Repository", "Entry files", "unused", "tests-only", "own-file-only", "Time"], deadRows),
);

const zod = after.results.find((r) => r.repo === "colinhacks/zod");
const zsf = zod.deadExports.items.filter((i) => i.file.endsWith("core/zsf.ts") && i.category === "unused").length;
say(
  "Checked by hand: in colinhacks/zod, " + zsf + " of the unused exports are interfaces in `packages/zod/src/v4/core/zsf.ts`. A search of the package for `zsf` and `ZSF` finds no import of that file, so the finding is correct: the file is not wired in. The `own-file-only` and `tests-only` rows are exports that something in the same file, or only a test file, uses, which is what those labels mean.",
);

const ratchetRows = after.results.filter((r) => r.ratchet?.totals).map((r) => [r.repo, r.ratchet.sourceDirs, ...["emptyCatch", "requireInFunction", "longFunction", "dangerousCall"].map((k) => num(r.ratchet.totals[k]))]);
say(
  "## Ratchet counts",
  "These are baselines, not verdicts: `ratchet` fails only when a count rises between runs. The source directories are every `src` folder that sits next to a `package.json` and holds TypeScript or JavaScript, outside examples, templates, docs and tests (`packageSources` in `run.mjs`). Repositories with no such folder are left out.",
  table(["Repository", "src dirs", "emptyCatch", "requireInFunction", "longFunction (>100 lines)", "dangerousCall"], ratchetRows),
);

const auditRows = after.results.filter((r) => r.audit).map((r) => [r.repo, r.audit.lockfiles, ...["critical", "high", "moderate", "low"].map((s) => r.audit.bySeverity[s] ?? 0), (r.audit.ms / 1000).toFixed(1) + " s"]);
say(
  "## Dependency audit (changes every day)",
  "Only repositories with a committed `package-lock.json` (pnpm and yarn lockfiles are not read by `audit`). The counts are advisories as npm reported them on the run date, summed over every lockfile in the repository, including example and ecosystem-test folders. Treat them as a snapshot, not a ranking.",
  table(["Repository", "Lockfiles", "critical", "high", "moderate", "low", "Time"], auditRows),
);

const slow = [...after.results].sort((x, y) => y.secrets.filesScanned - x.secrets.filesScanned)[0];
say(
  "## Speed",
  "The largest repository, " + slow.repo + ", is " + num(slow.secrets.filesScanned) + " scanned files and took " + (slow.secrets.ms / 1000).toFixed(1) + " s for `secrets` on this box. All 15 together took " + (secretsMs / 1000).toFixed(1) + " s. `ratchet` and `dead-exports` need the TypeScript compiler and take longer; their times are in `results.json`.",
);

say(
  "## Method",
  "- Scanned with `sovereign-repo-guardrails` " + after.version + " (after: commit " + after.toolCommit.slice(0, 7) + "; before: commit " + before.toolCommit.slice(0, 7) + "). Each target was fetched at the exact commit in the table with `git fetch --depth 1`.",
  "- `secrets` ran with `--json` on git-tracked files, the default. The tool never prints matched text, so this report contains file, line and kind only.",
  "- 'Outside test/docs paths' is my own path filter, the `NON_PRODUCTION` pattern in `run.mjs`. It is crude (it missed `.test-d.ts` and `_test.go` files, which is why " + bProd + " findings sat outside it before the fix), so I did not rely on it: I read each of those lines.",
  "- I did not test any matched value against a provider, and I do not claim a remaining value is dead. Sample defaults in `.env.example` files and one Google-shaped key in a copy of an OWASP guide (mastra-ai/mastra `WSTG-INFO-05.md`) are published text; I treated them as published examples and did not try them.",
  "- Static pattern matching misses secrets with no known shape and cannot tell a fixture from a credential. See the README's Limitations section.",
);

say(
  "## Reproduce",
  "```sh",
  "git clone https://github.com/ShatteredSovereign/sovereign-repo-guardrails && cd sovereign-repo-guardrails",
  "npm ci && npm run build",
  "node scripts/benchmark/run.mjs --cli dist/bin.js --audit --work /tmp/guardrails-targets --out results.json",
  "# the old build, for the before column",
  "git worktree add ../guardrails-before " + before.toolCommit.slice(0, 7) + " && (cd ../guardrails-before && npm ci && npm run build)",
  "node scripts/benchmark/run.mjs --cli ../guardrails-before/dist/bin.js --work /tmp/guardrails-targets --out before-results.json",
  "node scripts/benchmark/report.mjs --before before-results.json --after results.json --work /tmp/guardrails-targets > report.md",
  "```",
  "The first run clones each target to its pinned commit under `--work`. The dependency audit needs network access and its numbers will differ on a later day.",
);

process.stdout.write(out.join("\n").replace(/\n{3,}/g, "\n\n"));
