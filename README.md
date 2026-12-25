# sovereign-repo-guardrails

[![npm](https://img.shields.io/npm/v/sovereign-repo-guardrails.svg)](https://www.npmjs.com/package/sovereign-repo-guardrails)
[![CI](https://github.com/ShatteredSovereign/sovereign-repo-guardrails/actions/workflows/ci.yml/badge.svg)](https://github.com/ShatteredSovereign/sovereign-repo-guardrails/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/npm/l/sovereign-repo-guardrails.svg)](LICENSE)

A secret scanner, unused export finder, npm audit summary and code-smell ratchet for JavaScript and TypeScript repositories, with SARIF output for CI and pre-commit hooks. One command-line tool, four checks, no runtime dependencies:

| Command | What it does |
| --- | --- |
| `secrets` | Finds text shaped like credentials in git-tracked files and untracked files that are not gitignored. It reports file, line and kind, never the matched text. |
| `dead-exports` | Lists exports that no production code uses. |
| `audit` | Runs `npm audit` for every `package-lock.json` in the repository and summarises the result. |
| `ratchet` | Counts code smells and fails when a count goes up. The counts may fall; they may not rise. |

Every command exits `0` when it passes, `1` when it found a problem and `2` when it could not run (including a `--root` that does not exist), so each fits in a CI step.

![Terminal recording of sovereign-repo-guardrails secrets on openai/openai-node: v0.2.1 reports 58 findings, all test fixtures; this build reports 8 on the same commit. A closing card summarises the 15-repository benchmark.](https://raw.githubusercontent.com/ShatteredSovereign/sovereign-repo-guardrails/main/docs/demo.gif)

*Real output, recorded by [`scripts/benchmark/render-gif.py`](scripts/benchmark/render-gif.py) from the benchmark below. Each command's output is trimmed to its first lines and the summary line.*

## Tested on 15 public repositories

I ran `secrets`, `ratchet` and, where the public API is knowable, `dead-exports` against 15 popular AI-agent and TypeScript repositories at pinned commits, then read the source line behind the findings. The first run reported **347 secret findings and no real credential**, which is the wrong behaviour for a scanner you put in CI. This change fixes the false-positive classes behind that, with unit tests. The same run now reports **124**, and every one of those is a shape-valid fixture or a published example.

- Report, tables and method: [docs/benchmarks/2026-12-21-repo-scan/report.md](docs/benchmarks/2026-12-21-repo-scan/report.md)
- Reproduce it: [scripts/benchmark/](scripts/benchmark/) (`run.mjs`, `report.mjs`, `render-gif.py` and the pinned `targets.json`)

The hook demo that used to be here is [docs/hook-demo.gif](docs/hook-demo.gif): a git pre-commit hook running `secrets --staged` blocks a commit that stages a fake AWS example key, then `ratchet` fails on a new empty `catch`.

## Quickstart

Requires Node 22.12 or newer.

```sh
# 1. Install
npm install --save-dev sovereign-repo-guardrails

# 2. Scan what is staged, once, by hand
npx sovereign-repo-guardrails secrets --staged

# 3. Block commits that contain a secret (plain git hook)
printf '#!/bin/sh\nexec npx --no-install sovereign-repo-guardrails secrets --staged\n' > .git/hooks/pre-commit
chmod +x .git/hooks/pre-commit
```

`secrets --staged` exits `1` on a finding, which makes git abort the commit. A fresh clone has no hook, and `git commit --no-verify` skips it, so also run `npx sovereign-repo-guardrails secrets` in CI. Snippets for husky, lefthook and pre-commit are [below](#stop-a-secret-before-it-is-committed). On npm 11 you may see an `install-scripts` warning about the package's `prepare` (build) step; the install still completes.

## Install

From npm:

```sh
npm install --save-dev sovereign-repo-guardrails
npx sovereign-repo-guardrails help
```

Requires Node 22.12 or newer (Node 18 and 20 are past upstream end-of-life). Working on the repository itself needs 22.22.2 or newer (or 24.15+ on Node 24); see [CONTRIBUTING.md](CONTRIBUTING.md). ESM only. `dead-exports` and `ratchet` need the TypeScript compiler API, which TypeScript 5 and 6 provide and TypeScript 7 (the native compiler, now `latest` on npm) does not. Install a supported version in your project:

```sh
npm install --save-dev typescript@6
```

It is an optional peer dependency (`>=5 <7`), and your project's copy is used first; a copy without the compiler API is passed over, and the command explains what to install if no usable copy is found. `secrets` and `audit` need nothing else.

## Commands

All commands accept `--root <dir>` (default: the current directory) and `--json`.

### `secrets`

```sh
sovereign-repo-guardrails secrets                      # tracked files, plus untracked files that are not gitignored
sovereign-repo-guardrails secrets --all                # every file under the root, tracked or not
sovereign-repo-guardrails secrets --staged             # what is staged for the next commit (for a pre-commit hook)
sovereign-repo-guardrails secrets --base origin/main   # only added/modified lines in origin/main...HEAD (PR diff scan)
sovereign-repo-guardrails secrets --history            # git commit history (bounded by --max-commits, default 500)
sovereign-repo-guardrails secrets --rules rules.toml   # add custom rules from JSON or gitleaks-compatible TOML
sovereign-repo-guardrails secrets --entropy            # opt-in Shannon entropy check (default threshold 4.5 bits/char)
```

```text
src/config.ts:12  provider-key
.env:3  env-assignment
2 findings in 214 files scanned (0 skipped).
```

Kinds: `provider-key` (38 built-in prefix shapes covering Anthropic, OpenAI, xAI, Perplexity, Groq, Replicate, GitHub, GitLab, Google API & OAuth2, AWS `AKIA`/`ASIA` & `aws_secret_access_key = …`, Slack tokens/app/webhooks, Stripe live/restricted/webhook, npm, Hugging Face, SendGrid, PyPI, DigitalOcean, Discord webhooks, Telegram bot tokens, Linear, Supabase, Vercel, Cloudflare, PlanetScale, Postman, Doppler, HashiCorp Vault, Square, Shopify and Brevo), `bearer-token` (a `Bearer` credential, the scheme in any letter case), `private-key` (a PEM or PGP private key: the `-----BEGIN … PRIVATE KEY-----` header followed by key material, see below), `env-assignment`, `custom-rule` (when `--rules <file>` is supplied), and `high-entropy` (when `--entropy` is enabled).

**Git diff-range and history scanning:** `--base <ref>` scans only added/modified hunks in `<ref>...HEAD` (validating `<ref>` against option injection and shell metacharacters and invoking `git` directly with `shell: false`). `--history` walks up to `--max-commits <n>` commits (default `500`, including the root commit) and attaches the commit SHA to each finding; if older commits remain beyond the cap, the scan explicitly reports `historyTruncated: true` and prints a truncation notice rather than silently dropping history. Scan modes (`--all`, `--staged`, `--base`, `--history`) are mutually exclusive.

**Custom rules (`--rules <file>`) and opt-in entropy (`--entropy`):** `--rules` loads either JSON or a gitleaks-compatible TOML subset (`[[rules]]` with `id`, `description`, `regex`, optional `keywords`, `path`, and global/per-rule `[allowlist]` with `paths`, `regexes`, and `stopwords`). Every regex is statically checked against nested quantifiers and backreferences (ReDoS), and malformed or oversized (> 2 MB) rule files fail closed with exit code 2. `--entropy` is off by default; when enabled (with optional `--entropy-threshold <n>`, default `4.5`), it inspects quoted and assigned tokens of 20–256 characters with at least 3 character classes while allowlisting UUIDs, standard hex hashes (MD5/SHA-1/SHA-256/SHA-512), SRI digests, URLs and placeholders.

Original `env-assignment` details: (a sensitive-looking name such as `*_KEY`, `*_SECRET`, `*_TOKEN` or `*_PASSWORD` set to a real-looking value in a `.env` or `.env.*` file (any letter case, so `.ENV` counts too); empty values, URLs and obvious placeholders are ignored). A name whose last word says it describes a secret instead of holding one (`*_TYPE`, `*_ID`, `*_PATH`, `*_URL`, `*_MINUTES` and similar) is not sensitive, and neither is a value such as `your-…`, `add_…`, `secret`, a run of `x` or an ellipsis. A `provider-key` or `bearer-token` match that is a run of one character, or only lowercase words (`xoxb-test-token`, `Bearer expired-access-token`), is a placeholder and is not reported; real keys have digits and mixed case.

The output never contains the matched text, so it is safe to paste into a log or an issue. **Private keys are blocks, not headers.** The header on its own (in documentation, a write-up about scanners, or this file) is not reported. A key is reported, on its header line, when key material follows: at least 64 base64 characters between the header and its matching `END` marker (blank lines, and RFC 1421 / PGP armor header lines such as `Proc-Type:` or `Version:`, are allowed), or, when the `END` marker is missing because a log cut the block off, at least 200 base64 characters straight after the header. Line breaks written as `\n` or `\r\n` inside one line (a JSON log message) are read as line breaks. The check looks at most 16 KB past a header and never past the next header, so its cost stays linear.

**Waivers.** Two comment forms mark a line as allowed, and both are accepted:

- `guardrails:allow` anywhere on the line. No reason is required.
- `secret-scan: allow <reason>` on the line, or alone in a comment line (`//`, `#`, `/*`, `*`) directly above it. The reason is required: a bare `secret-scan: allow` waives nothing, and a trailing marker on a code line never waives the line after it.

A waiver covers one line (a private key, on its header line) and nothing else; there is no file-level allowlist. Use them for test fixtures. Whether a file is text is decided by its contents (no NUL byte in the first 8 KB), never by its name, so a source map or a secret saved as `.png` is scanned. UTF-16 files with a byte-order mark, as PowerShell writes them, are read, and a UTF-8 byte-order mark is ignored. Binary files, files over 5 MB, unreadable files and symbolic links are skipped and counted, with the reason: `(3 skipped: 2 binary, 1 symlink)`; `--json` has `skippedByReason`.

**Symbolic links are never followed**, with or without `--all`. Git stores a link as its target path, not the target's contents, so nothing is pushed through it, and following links would let a scan read files outside the repository, hang on a named pipe or loop. A link's target is scanned in its own right when it is a file inside the repository. Named pipes and sockets are skipped without being opened.

### Stop a secret before it is committed

`secrets --staged` scans the files staged in git's index, as they will be committed, not the working tree. That matters because the two differ after a partial `git add` or an edit made after staging: a hook that reads the working tree can pass a commit that still contains the secret. It looks only at files being added or changed (not deletions, and not files already committed), so it stays fast however large the repository is, and it exits 1 on a finding, which makes git abort the commit. It needs a git work tree (outside one it exits 2 rather than passing) and cannot be combined with `--all`. Symbolic links and submodules are skipped and counted, as in any other scan.

Each snippet below was run against the real tool (husky 9.1, lefthook 2.3, pre-commit 4.7, git 2.47) with `sovereign-repo-guardrails` installed as a dev dependency, and each blocked a commit that staged a key and allowed a clean one.

A plain git hook, saved as `.git/hooks/pre-commit` and made executable:

```sh
#!/bin/sh
exec npx --no-install sovereign-repo-guardrails secrets --staged
```

[husky](https://typicode.github.io/husky/), in `.husky/pre-commit`:

```sh
npx --no-install sovereign-repo-guardrails secrets --staged
```

[lefthook](https://lefthook.dev/), in `lefthook.yml`:

```yaml
pre-commit:
  commands:
    secrets:
      run: npx --no-install sovereign-repo-guardrails secrets --staged
```

[pre-commit](https://pre-commit.com/), in `.pre-commit-config.yaml` (a local hook that takes no file names, because it asks git itself what is staged):

```yaml
repos:
  - repo: local
    hooks:
      - id: sovereign-repo-guardrails-secrets
        name: sovereign-repo-guardrails secrets
        language: system
        entry: npx --no-install sovereign-repo-guardrails secrets --staged
        pass_filenames: false
        always_run: true
```

[pre-commit](https://pre-commit.com/) can also install the hook from this repository, so you do not write the local hook yourself. In `.pre-commit-config.yaml`:

```yaml
repos:
  - repo: https://github.com/ShatteredSovereign/sovereign-repo-guardrails
    rev: v0.5.0
    hooks:
      - id: sovereign-repo-guardrails-secrets
```

That is the `secrets --staged` hook. Add `- id: sovereign-repo-guardrails-ratchet` to also run `ratchet`; it needs TypeScript 5 or 6 installed in the project, as `ratchet` always does. `v0.3.0` is the first release that contains `.pre-commit-hooks.yaml`; `v0.2.2` predates it. pre-commit installs the hook from the git repository without development dependencies, so it cannot compile the TypeScript; `dist/` is committed for that. Then run `pre-commit install`.

A hook is a convenience, not a gate. `git commit --no-verify` skips it, a fresh clone has no hook until the tool installs it (husky and pre-commit do this on `npm install` / `pre-commit install`; a plain hook is never cloned), and only a commit's files are checked, not its message. To enforce the check, run `sovereign-repo-guardrails secrets` in CI as well, as this repository does.

### SARIF output and GitHub code scanning

`secrets` and `ratchet` can print [SARIF 2.1.0](https://docs.oasis-open.org/sarif/sarif/v2.1.0/sarif-v2.1.0.html) instead of text, for GitHub code scanning and other SARIF viewers:

```sh
sovereign-repo-guardrails secrets --format sarif > secrets.sarif
sovereign-repo-guardrails ratchet --format sarif > ratchet.sarif
```

`--format json` is the same as `--json`, and `--format text` is the default. `--format sarif` on `dead-exports` or `audit` is a usage error (exit 2). Exit codes do not change: `1` when there are findings, so redirect to a file and check the exit code separately if you need both.

- `secrets` writes one result per finding, on the file and line, with the kind as the rule (`secrets/provider-key`, `secrets/bearer-token`, `secrets/private-key`, `secrets/env-assignment`, `secrets/custom-rule`, `secrets/high-entropy`, with `commit` and `customRuleId` in result properties when applicable). A result holds the file, line and kind only, **never the matched text**, and no snippet. File paths are percent-encoded and relative to the root; a path that would leave the root is reported as a logical location instead.
- `ratchet` writes one warning per regression, placed on the baseline file, with the baseline and current counts. The ratchet counts smells per file but keeps no line numbers, so a result cannot point at the new smell.
- `--sarif-root <dir>` makes locations relative to another folder, for example the repository root when `--root` is a sub-folder. The GitHub Action sets it for you.

### GitHub Action

```yaml
permissions:
  contents: read
  security-events: write   # only needed to upload SARIF to code scanning

steps:
  - uses: actions/checkout@v7
  - uses: ShatteredSovereign/sovereign-repo-guardrails@v0.5.0
```

The action runs `secrets` by default, writes `sovereign-repo-guardrails.sarif`, uploads it to GitHub code scanning and fails the job on findings. Inputs: `command` (`secrets` or `ratchet`), `args` (extra arguments such as `--staged`, separated by spaces), `path` (default `.`), `sarif-file`, `upload-sarif` (default `"true"`), `category`, `fail-on-findings` (default `"true"`) and `package` (the npm spec or tarball to run; default `sovereign-repo-guardrails@latest`, which must be 0.3.0 or newer for SARIF). Outputs: `exit-code` and `sarif-file`.

Uploading needs `security-events: write`, and code scanning must be available for the repository. Set `upload-sarif: "false"` on pull requests from forks, which cannot get that permission, and where code scanning is not available; the check still runs, writes the SARIF file and fails on findings. `v0.3.0` is the first release that contains `action.yml`.

### `dead-exports`

```sh
sovereign-repo-guardrails dead-exports --entry src/index.ts
sovereign-repo-guardrails dead-exports --src src --src packages/core/src --entry src/index.ts --fail
```

Examines the exports of files under each `--src` directory (default `src`; `.` means the whole root) and reports those that no production code in a *different* file uses:

- `unused`: nothing uses it.
- `tests-only`: only test files use it.
- `own-file-only`: only its own file uses it, so the `export` keyword is unnecessary.
- `command-only`: nothing imports it, but its name is the first string argument of a command-registering call in another production file, such as `registerCommand("runScan", …)` or `vscode.commands.registerCommand("runScan", …)`. It is **neither dead nor counted as used**: a human should confirm the command is real and wired up (for example in the extension manifest). The CLI lists these in their own "Command-only, for review" section after the dead exports, and they never fail `--fail`. `--command-call <name>` (repeatable) replaces the default call name `registerCommand`; `--no-command-calls` (library: `commandCalls: []`) turns the category off. A handler that is imported and passed to the call (`registerCommand("id", handler)`) is an ordinary import and counts as used.

References are read from every `.ts`, `.tsx`, `.js`, `.jsx`, `.mts`, `.cts`, `.mjs` and `.cjs` file under the root, outside `node_modules` and build output. It understands named, default and namespace imports, `import x = require()`, `export … from` and `export *`, `require`, dynamic `import()`, CommonJS `module.exports = ...` and `exports.foo = ...` declarations, and `tsconfig.json` `compilerOptions.baseUrl` + `paths` aliases (including JSONC comments, trailing commas, and relative `extends` chains with cycle/containment guards). Names are resolved through lexical scopes: a parameter, variable, class, type parameter or other local that shadows an import is not a use of it, an import counts only where its name is read, and a namespace (`import * as ns`, `const ns = require(…)`, an alias of one) is credited with just the exports read through it (`ns.a`, `ns["a"]`, `ns.A` in a type, `const { a } = ns`). A rest element, a computed key, or passing the namespace on credits every export. `import("./x").then((m) => …)` treats `m` as the module (a plain name is an alias, an object pattern takes its keys; any other callback takes everything). Members of an exported `namespace` are not exports of the file; the namespace is. A function that returns a module (`function load() { return require("./x"); }`) makes each `load()` call in the same file stand for it, and `typeof import("./x")` as a cast, a return type or a variable's type labels a value rather than using every export. What stays conservative: a module held in an object property or passed to a function, an exported loader, and a bare `require("./x");` statement all credit every export. Test files are recognised by directory (`test/`, `tests/`, `__tests__/`) or name (`.test.`, `.spec.`).

`--entry` marks a file as public API: its own exports are never reported, and everything it re-exports counts as used. A re-export is **never a use by itself**, whether it names its exports (`export { a } from`, `export { a as b } from`) or re-exports everything (`export * from`): each name is followed through barrels, chains and cycles to a file that really imports it, and a name nobody imports stays reported. `export * as ns from` still counts everything in the module as used, because the namespace is one value. List package entry points as entries. `--fail` exits 1 when anything is `unused`; the other categories never fail the command.

### `audit`

```sh
sovereign-repo-guardrails audit                       # fail on high or critical
sovereign-repo-guardrails audit --fail-on moderate --production
```

Finds every `package-lock.json` outside `node_modules`, runs `npm audit --json` in its directory and prints each vulnerable package with its severity, whether you depend on it directly, and whether the fix is `compatible`, `breaking` (a semver-major upgrade) or `none`. `--fail-on` takes `info`, `low`, `moderate`, `high` (default), `critical` or `none`. If an audit cannot run (for example, no network), the command exits 2 rather than reporting a clean result.

### `ratchet`

```sh
sovereign-repo-guardrails ratchet --update     # write .guardrails-baseline.json
sovereign-repo-guardrails ratchet              # in CI: fail if any count rose
```

| Rule | Counts |
| --- | --- |
| `emptyCatch` | `catch` blocks with no statements (a comment does not make one non-empty). |
| `requireInFunction` | `require(...)` calls inside a function rather than at module level. |
| `longFunction` | Functions, methods and arrows longer than `--max-function-lines` (default 100), in every measured file or, with `--long-function-dir`, only under those directories. |
| `dangerousCall` | `eval`, `new Function`, `child_process` launches (`exec`, `execSync`, `execFile`, `execFileSync`, `spawn`, `spawnSync`), and page-injection sinks written inside template literals: `innerHTML =`, `insertAdjacentHTML(`, `eval(` and `new Function(` in the text of a template. |

The baseline is a small JSON file you commit. `--update` writes it when no count regressed (or when none exists yet) and never loosens it: a regression always fails, even with `--update`. Use `--src` (repeatable; `.` means the whole root) to choose the directories measured and `--baseline <file>` to choose the file.

`--long-function-dir <dir>` (repeatable) counts long functions only under the given directories, for a project whose long-function rule applies to one part of the code. It sets only where `longFunction` is counted: every other rule is still counted in every measured file, and the default (no option) is unchanged. A directory that does not exist or holds no measured file is an error, like a bad `--src`.

A `--src` directory that does not exist, lies outside the root, or holds no TypeScript or JavaScript file is an error (exit `2`), never a pass: a typo must not make a check look at nothing. That includes the default `src` in a project that has none.

## Check for a newer version (`check-update`)

```sh
npx sovereign-repo-guardrails check-update          # human-readable
npx sovereign-repo-guardrails check-update --json   # machine-readable
```

This is the only time the tool looks for updates, and it happens only when you run this command. It makes one read-only HTTPS request to `https://registry.npmjs.org/sovereign-repo-guardrails/latest`, gives up after 5 seconds, and installs nothing. Nothing checks for updates on startup, in the background, or from any other command, and nothing is sent beyond the package name in the URL. It is separate from the checks above, so it ignores `--root`.

| Result | Output | Exit code |
| --- | --- | --- |
| Up to date | `sovereign-repo-guardrails 0.5.0 is up to date.` (or a note when your copy is newer than npm's `latest`) | 0 |
| Update available | Current version, latest version, `npm install -g sovereign-repo-guardrails@latest` and `npx sovereign-repo-guardrails@latest` | 0 |
| Not published on npm | Says no published version was found | 0 |
| Offline, timeout, or an unusable registry response | `Could not check for updates: ...` on standard error, no stack trace | 2 |

`--json` prints `{ package, currentVersion, latestVersion, updateAvailable, status, upgradeCommand?, error? }` on standard output, with `status` one of `up-to-date`, `update-available`, `unpublished` or `error`, and `latestVersion` `null` when unknown. Wrong arguments exit 2.

## Report a bug or request a feature

```sh
npx sovereign-repo-guardrails feedback
```

It asks what went wrong (or what you would like), drafts the issue with your package, Node.js and operating system versions, and opens a pre-filled GitHub issue. You read it, edit it and submit it from your own GitHub account. The tool sends nothing itself: no telemetry, no server and no token.

Before the draft is shown, home-directory paths, API keys and tokens, e-mail addresses and environment-variable values are removed. That is pattern matching, so it can miss an unusual secret: read the draft before you submit it.

Useful options: `--bug` or `--feature`, `--title`, `--message`, `--error-file <path>` (attach a log), `--out <path>` (save the full text), `--no-open` (print the link only) and `--help`. It is separate from the four checks above, so it ignores `--root` and `--json`. In code, `buildFeedbackReport()` and `feedbackUrl()` do the same job and return the link without opening anything.

## Star and feedback links on the command line

In a terminal, `help`, `--help`, `-h` and `feedback --help` end with the repository and feedback links, and a `feedback` draft ends with one line pointing to the repository. These lines appear only when a person is reading in a terminal: they are left out when output is piped, when standard input or output is not a terminal, when a CI variable such as `CI` or `GITHUB_ACTIONS` is set, and when `--json` or `--format json` or `--format sarif` is used. Nothing is printed after `secrets`, `dead-exports`, `audit` or `ratchet`, there is no install script, and nothing is contacted. `--help` and `-h` used to fail as unknown options; they now print the same help as `help` and exit 0. Importing the library prints nothing.

## Library use

The commands are also exported as functions: `scanSecrets`, `scanText`, `findDeadExports`, `analyzeExports`, `auditDependencies`, `parseAuditOutput`, `measureProject`, `measureText`, `compareToBaseline`, `readBaseline`, `writeBaseline`, and `run` (the whole CLI, with output injected). Every export has TSDoc.

```ts
import { findDeadExports, measureProject, scanSecrets } from "sovereign-repo-guardrails";

const { findings } = scanSecrets(".");                     // [{ file, line, kind }]
const dead = findDeadExports(".", { srcDirs: ["src"], entryPoints: ["src/index.ts"] });
const { totals } = measureProject(".", { srcDirs: ["src"], maxFunctionLines: 80 });
// Count long functions only under src/core (the threshold and the default scope, over 100 lines everywhere, are unchanged unless you set them):
measureProject(".", { longFunctionDirs: ["src/core"] });
```

## Limitations

- **Secrets are pattern matches.** The scanner knows a fixed set of well-known key shapes; the optional entropy check (`--entropy`, off by default) is a heuristic, and no mode verifies that a key is live. It will miss a secret with no recognisable shape and may flag a harmless string that has one (use `guardrails:allow`). By default it reads the current files, not git history; a secret that was committed and later removed is found only with `--history` (bounded by `--max-commits`, and only along commits reachable from `HEAD`) or, for a PR range, `--base <ref>`. History scanning reads the added lines of each commit's diff, so it inherits the evasions listed below.
- **What the secret scan folds, and what it does not.** Invisible format characters (zero-width spaces and joiners, soft hyphens, bidirectional controls) are removed and full-width and other compatibility forms are folded before matching, so a key hidden that way is still found. It does **not** catch: a key written with look-alike letters from another script (for example a Cyrillic `ѕ`); base64, hex or otherwise encoded keys, including a single URL-encoded (`%2D`) or JSON-escaped (`\u002d`) character; a key split across a string concatenation, two lines or two files; UTF-16 without a byte-order mark, or UTF-32; files over 5 MB; and anything in a gitignored file unless `--all` is given. A line carrying `guardrails:allow` (or a reasoned `secret-scan: allow …`) is never reported, whoever wrote the marker. A private key whose body is under 64 characters (or under 200 when cut off) is not reported, and neither is one whose body is interrupted by anything but blank lines and armor header lines. Most of these evasions also break the key for real use, but a program can reassemble it at run time, and a determined person can hide a secret from any pattern scanner. For history, verification and a far larger rule set, use a dedicated scanner (see Prior art).
- **Placeholder rules trade a little recall for a quiet CI step.** A credential that is nothing but lowercase words joined by `-`, `_` or `.` (no digit, no capital) is treated as a stand-in and not reported. None of the key shapes this tool knows looks like that, but a hand-made token could. AWS's published example access key id and sample values in `.env.example` files are still reported; waive them with `guardrails:allow`.
- **A commit hook can be skipped.** `--staged` checks what git is about to commit, but `git commit --no-verify` skips any hook, hooks are not part of a clone, and commit messages and branch names are not scanned. Treat it as a guard against accidents and keep `secrets` in CI as the gate. Staged files are scanned as stored in git, so a Git LFS file is seen as its pointer, not its contents.
- **Dead exports are a static approximation.** Dynamic access (`mod[name]`) and a namespace passed to another function are treated as using everything. Scope resolution reads the syntax tree only: it does not know globals, declaration merging across files or `with`, and it counts a read inside a JSDoc comment as nothing. `command-only` matches a registered command's name against export names anywhere in the analysed files; it does not know which file the command's handler lives in, and a command whose id differs from the export's name is not recognised. It does not read `package.json` `exports`; pass entry points yourself. Imports are followed when they are relative or match a `tsconfig.json` `baseUrl`/`paths` alias; workspace packages importing each other by name are not resolved, so a symbol used only through a package name will be reported as unused.
- **`dead-exports` and CommonJS.** CommonJS `module.exports = …` and `exports.name = …` declarations are examined, but dynamic forms such as `module.exports[name] = …` or an object built at run time are not, so a package that assembles its exports dynamically can under-report.
- **`dangerousCall` is name-based.** It matches `eval`, `new Function`, bare `exec`/`spawn`-style calls and calls on an object named `child_process`, `childProcess` or `cp`. It does not follow aliases. The page-injection sinks are looked for only in the text of template literals, by pattern: `el.innerHTML = x` in ordinary code is not counted, and a match inside a template that is not a page (for example documentation text) is.
- **`audit` needs npm and a network connection**, and it audits what `package-lock.json` pins, not what is installed. Other package managers are not supported.
- This repository runs `secrets` and `dead-exports` on itself in CI.

## Development

```sh
npm install
npm run verify   # typecheck, lint, tests with 100% coverage, build, self-check
```

CI runs the same steps on Ubuntu, macOS and Windows, each with Node 22 and 24, and fails on any `npm audit` finding in the full dependency tree. See [CONTRIBUTING.md](CONTRIBUTING.md).


### Fresh-install smoke test

`npm run smoke` installs the package the way a new user would (an `npm pack` of this checkout, into an empty project with an empty npm cache), runs `scripts/smoke/scenario.mjs` against the installed copy (a throwaway git repository that trips every rule, driven through the installed `sovereign-repo-guardrails` binary) and type-checks `scripts/smoke/consumer.ts` against its published types. `SMOKE_SOURCE=github npm run smoke` installs from GitHub instead (`SMOKE_REF=<branch>` to pick a branch), which is exactly what the Install section above does. It needs network access to the npm registry.

## Prior art and alternatives

Checked against each project's GitHub repository and README on 2026-12-21. Versions move; the "use them when" column is about what each tool is for.

| Tool | What it is | Use them when |
| --- | --- | --- |
| [gitleaks](https://github.com/gitleaks/gitleaks) (MIT, Go) | Secret scanner with a large rule set, git-history scanning, baselines, SARIF and a pre-commit hook. Redacts secrets in logs by default (`--redact`). | You need history scanning, many rule types or a baseline of known findings. It is the usual default for secrets. |
| [secretlint](https://github.com/secretlint/secretlint) (MIT, Node.js) | Pluggable secret linter that masks secrets in messages by default and can rewrite files to mask them. | You want a configurable rule set in a Node.js project, or to mask secrets in place. |
| [detect-secrets](https://github.com/Yelp/detect-secrets) (Apache-2.0, Python) | Secret scanner built around a committed baseline, with entropy plugins and pre-commit hooks. | You want to accept existing findings in a baseline and only fail on new ones. |
| [Knip](https://github.com/webpro-nl/knip) (ISC, Node.js) | Finds and fixes unused files, dependencies and exports in JavaScript and TypeScript projects, including monorepos. | You want full dead-code and unused-dependency analysis, monorepo or path-alias support, or automatic fixes. |
| **sovereign-repo-guardrails** (MIT, Node.js, no runtime dependencies) | Four small checks: `secrets` (current files, staged files, a PR diff range, bounded git history or the whole tree; findings never contain the matched text), `dead-exports`, `audit` and `ratchet`, with text, JSON and SARIF output for `secrets` and `ratchet`. | You want a small dependency-free CI or pre-commit check that combines secrets, dead exports, dependency audit and smell ratchets, and output that is safe to paste because it never shows a secret. |

For full git-history scanning or checking whether a key is live, use gitleaks or [TruffleHog](https://github.com/trufflesecurity/trufflehog). For full monorepo or TypeScript-project dead-code fixing, use Knip.

This is a small, dependency-free bundle of four checks, not a replacement for the specialist tools below. Use them when you need more; the ideas here come from them.

- **Secrets.** [gitleaks](https://github.com/gitleaks/gitleaks) (a large rule set, git-history scanning, baselines, SARIF and a pre-commit hook) is the usual default, and its `gitleaks:allow` line marker is the model for `guardrails:allow`. [TruffleHog](https://github.com/trufflesecurity/trufflehog) can verify that a key is live. [detect-secrets](https://github.com/Yelp/detect-secrets) (Yelp) works on git-tracked files with an opt-in whole-tree mode; `secrets` also scans untracked files that are not gitignored, and `--all` scans the whole tree. This tool's one deliberate difference is that a finding never contains the matched text.
- **Dead exports.** [Knip](https://knip.dev) is the current standard, and `ts-prune` is an older tool for the same job (its GitHub repository is not archived). Knip reads `package.json` exports, understands monorepos and path aliases and can fix findings; `dead-exports` is a smaller static approximation.
- **Audit.** [audit-ci](https://github.com/IBM/audit-ci) and better-npm-audit are widely used CI wrappers around `npm audit`; `audit` adds a severity, directness and fix-kind summary and covers npm only.
- **Ratchet.** The idea that a count may fall but not rise is [Betterer](https://github.com/phenomnomnominal/betterer)'s, and the same pattern is common for coverage and lint-warning budgets.
- **Hooks.** [husky](https://typicode.github.io/husky/), [lefthook](https://lefthook.dev/) and [pre-commit](https://pre-commit.com/) are what actually run a check before a commit; `secrets --staged` is written to be called from them.

## Conformance

Versioned cross-language JSON conformance vectors live in [`conformance/`](conformance/README.md) and are verified in CI via `test/conformance.test.ts`.

## License

MIT. Copyright (c) 2026 Infinite Systems LLC. See [LICENSE](LICENSE).

### Updating (zero telemetry)

- **Manual check**: `check-update [--json]` queries the npm registry once when you run it. Nothing checks in the background or at startup.
- **Explicit opt-in upgrade**: `update [--dry-run] [--json]` or `check-update --apply [--dry-run] [--json]` detects global npm/pnpm/yarn/bun installs and upgrades via direct argument list (no shell). Local `node_modules`, `npx` caches, and source checkouts are never modified; the exact upgrade command is printed instead.
- **Offline build-age hint**: when a build is more than 90 days past its release date, interactive terminals receive one neutral stderr line suggesting `check-update`. Zero network calls, zero state files, and strictly suppressed in CI, non-TTY pipes, `--json`, `--format=json`, `--quiet`, or when `NO_UPDATE_NOTIFIER=1` is set.

## More from Tyler

Other open-source projects by [Tyler Tolbert](https://github.com/ShatteredSovereign):

- [sovereign-llm-stream-parsers](https://github.com/ShatteredSovereign/sovereign-llm-stream-parsers): SSE stream parsers for OpenAI-compatible and Anthropic APIs, with tool-call accumulation and a partial-JSON reader.
- [sovereign-ooxml-text-extract](https://github.com/ShatteredSovereign/sovereign-ooxml-text-extract): plain text from .docx, .xlsx and .pptx files, with no runtime dependencies and limits on hostile archives.
- [sovereign-pdf-extract](https://github.com/ShatteredSovereign/sovereign-pdf-extract): local-first PDF and offline OCR text extraction with deterministic review flags.
- [sovereign-accounting](https://github.com/ShatteredSovereign/sovereign-accounting): local-first double-entry bookkeeping CLI where agents propose, code checks, and only people sign.
- [sovereign-mcp-auditor](https://github.com/ShatteredSovereign/sovereign-mcp-auditor): MCP traffic logging, latency and error reporting per server, and pattern scanning of local MCP server source.
