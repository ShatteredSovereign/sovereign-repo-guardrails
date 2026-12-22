/**
 * Reproducible benchmark: runs sovereign-repo-guardrails against pinned public repositories.
 *
 * Usage:
 *   node scripts/benchmark/run.mjs --cli dist/bin.js --work /tmp/guardrails-targets --out results.json [--audit] [--tool-commit <sha>]
 *
 * Each target in targets.json is fetched at its exact commit (shallow), then the CLI's secrets,
 * ratchet and (where targets.json configures one) dead-exports commands run against it. Nothing
 * is written to the targets. Output is one JSON file; see report.mjs for the report.
 *
 * @packageDocumentation
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Paths that hold tests, fixtures, docs, examples or templates rather than shipped code. */
const NON_PRODUCTION =
  /(^|\/)(tests?|__tests__|__mocks__|__fixtures__|fixtures?|e2e|e2e_tests|spec|specs|testing|test-utils|_test-utils|testdata|docs?|documentation|examples?|templates?|playground|stories)(\/|$)|\.(test|spec|stories|e2e)\.[a-z]+$|\.mdx?$|(^|\/)\.env\.(example|sample|schema)$|(^|\/)pytest\.ini$|(^|\/)(conftest|test_[^/]*)\.py$|_test\.py$|(^|\/)openapi\.ya?ml$/i;

/** Directories that are not code under test when choosing ratchet sources. */
const NOT_SOURCE_DIR = /(^|\/)(node_modules|examples?|templates?|docs?|e2e|tests?|__tests__|fixtures?|ecosystem-tests)(\/|$)/i;

/**
 * Read one command-line option.
 *
 * @param {string} name - The option, such as --cli.
 * @param {string | undefined} fallback - Value when the option is absent.
 * @returns {string | undefined} The value.
 */
function option(name, fallback) {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
}

/**
 * Run a command and return its output, however it exits.
 *
 * @param {string} file - Program.
 * @param {string[]} args - Arguments.
 * @param {string} cwd - Working directory.
 * @returns {{ status: number, stdout: string, stderr: string, ms: number }} The outcome.
 */
function run(file, args, cwd) {
  const started = performance.now();
  const out = spawnSync(file, args, { cwd, encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
  return { status: out.status ?? -1, stdout: out.stdout, stderr: out.stderr, ms: Math.round(performance.now() - started) };
}

/**
 * Make sure the target is checked out at its pinned commit.
 *
 * @param {string} dir - Where the clone lives.
 * @param {{ repo: string, sha: string }} target - The repository and commit.
 */
function checkout(dir, target) {
  if (!existsSync(path.join(dir, ".git"))) {
    mkdirSync(dir, { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: dir });
    execFileSync("git", ["remote", "add", "origin", "https://github.com/" + target.repo], { cwd: dir });
  }
  const head = run("git", ["rev-parse", "HEAD"], dir).stdout.trim();
  if (head !== target.sha) {
    execFileSync("git", ["fetch", "-q", "--depth", "1", "origin", target.sha], { cwd: dir });
    execFileSync("git", ["checkout", "-q", "--force", target.sha], { cwd: dir });
  }
}

/**
 * Directories named src that sit beside a package.json and hold TypeScript or JavaScript.
 *
 * @param {string} dir - Repository root.
 * @returns {string[]} Relative directories.
 */
function packageSources(dir) {
  const files = run("git", ["ls-files"], dir).stdout.split("\n");
  const sources = new Set();
  for (const file of files) {
    const hit = /^(.*?\/?)src\/[^/]+\.(?:ts|tsx|js|mjs)$/.exec(file);
    if (!hit) continue;
    const root = hit[1].replace(/\/$/, "");
    const pkg = root === "" ? "package.json" : root + "/package.json";
    if (files.includes(pkg) && !NOT_SOURCE_DIR.test(root + "/src")) sources.add(root === "" ? "src" : root + "/src");
  }
  return [...sources].sort();
}

/**
 * Expand an entry that ends in a star-dot-extension glob.
 *
 * @param {string} dir - Repository root.
 * @param {string} entry - A path, or a directory plus *.ext.
 * @returns {string[]} Paths.
 */
function expandEntry(dir, entry) {
  if (!entry.includes("*")) return [entry];
  const folder = path.dirname(entry);
  const ext = path.extname(entry);
  return readdirSync(path.join(dir, folder)).filter((f) => f.endsWith(ext)).map((f) => folder + "/" + f);
}

/**
 * Parse JSON output and fail loudly if a command did not produce it.
 *
 * @param {{ stdout: string, status: number, stderr: string }} out - A command outcome.
 * @param {string} what - What ran, for the error.
 * @returns {any} The parsed value.
 */
function json(out, what) {
  try {
    return JSON.parse(out.stdout.slice(0, out.stdout.lastIndexOf(out.stdout.trimStart().startsWith("[") ? "]" : "}") + 1));
  } catch {
    throw new Error(what + " did not return JSON (exit " + out.status + "): " + out.stderr.slice(0, 300));
  }
}

const cli = path.resolve(option("--cli", "dist/bin.js"));
const work = path.resolve(option("--work", "/tmp/guardrails-targets"));
const outFile = path.resolve(option("--out", "results.json"));
const withAudit = process.argv.includes("--audit");
const targets = JSON.parse(readFileSync(path.join(here, "targets.json"), "utf8")).targets;
const version = JSON.parse(readFileSync(path.join(here, "../../package.json"), "utf8")).version;
const scratch = mkdtempSync(path.join(tmpdir(), "guardrails-bench-"));
const results = [];

for (const target of targets) {
  const dir = path.join(work, target.repo.replace("/", "_"));
  checkout(dir, target);
  const row = { repo: target.repo, sha: target.sha };

  const secrets = run("node", [cli, "secrets", "--json", "--root", dir], dir);
  const scan = json(secrets, "secrets on " + target.repo);
  row.secrets = {
    exit: secrets.status,
    ms: secrets.ms,
    filesScanned: scan.filesScanned,
    filesSkipped: scan.filesSkipped,
    findings: scan.findings.map((f) => ({ ...f, production: !NON_PRODUCTION.test(f.file) })),
  };

  const sources = packageSources(dir);
  if (sources.length > 0) {
    const baseline = path.join(scratch, target.repo.replace("/", "_") + ".json");
    const ratchet = run("node", [cli, "ratchet", "--json", "--update", "--baseline", baseline, "--root", dir, ...sources.flatMap((s) => ["--src", s])], dir);
    row.ratchet = ratchet.status === 0 ? { ms: ratchet.ms, sourceDirs: sources.length, totals: json(ratchet, "ratchet").totals } : { exit: ratchet.status, error: ratchet.stderr.slice(0, 200) };
  }

  if (target.deadExports) {
    const entries = target.deadExports.entry.flatMap((e) => expandEntry(dir, e));
    const args = ["dead-exports", "--json", "--root", dir, ...target.deadExports.src.flatMap((s) => ["--src", s]), ...entries.flatMap((e) => ["--entry", e])];
    const dead = run("node", [cli, ...args], dir);
    const list = json(dead, "dead-exports on " + target.repo);
    const byCategory = {};
    for (const item of list) byCategory[item.category] = (byCategory[item.category] ?? 0) + 1;
    row.deadExports = { ms: dead.ms, entries: entries.length, byCategory, items: list };
  }

  if (withAudit) {
    const hasLock = run("git", ["ls-files", "--", "package-lock.json", "**/package-lock.json"], dir).stdout.trim() !== "";
    if (hasLock) {
      const audit = run("node", [cli, "audit", "--json", "--root", dir, "--fail-on", "none"], dir);
      const dirs = json(audit, "audit on " + target.repo);
      const bySeverity = {};
      for (const d of dirs) for (const a of d.advisories ?? []) bySeverity[a.severity] = (bySeverity[a.severity] ?? 0) + 1;
      row.audit = { ms: audit.ms, lockfiles: dirs.length, failedToRun: dirs.filter((d) => d.status !== "ok").length, bySeverity };
    }
  }
  results.push(row);
  process.stderr.write(target.repo + " done\n");
}

rmSync(scratch, { recursive: true, force: true });
const node = process.version;
const toolRoot = path.join(here, "../..");
const toolCommit = option("--tool-commit", run("git", ["rev-parse", "HEAD"], toolRoot).stdout.trim());
const toolDirty = option("--tool-commit") === undefined && run("git", ["status", "--porcelain", "--", "src"], toolRoot).stdout.trim() !== "";
writeFileSync(outFile, JSON.stringify({ tool: "sovereign-repo-guardrails", version, toolCommit, toolDirty, node, cli: path.basename(path.dirname(cli)) + "/" + path.basename(cli), ranAt: new Date().toISOString(), results }, null, 2) + "\n");
