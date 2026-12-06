# sovereign-repo-guardrails

Small command-line checks that keep a JavaScript or TypeScript repository honest. One tool, four commands, no runtime dependencies:

| Command | What it does |
| --- | --- |
| `secrets` | Finds text shaped like credentials in git-tracked files. It reports file, line and kind, never the matched text. |
| `dead-exports` | Lists exports that no production code uses. |
| `audit` | Runs `npm audit` for every `package-lock.json` in the repository and summarises the result. |
| `ratchet` | Counts code smells and fails when a count goes up. The counts may fall; they may not rise. |

Every command exits `0` when it passes, `1` when it found a problem and `2` when it could not run (including a `--root` that does not exist), so each fits in a CI step.

## Install

Not published to npm yet. Until it is, install from Git:

```sh
npm install --save-dev github:ShatteredSovereign/sovereign-repo-guardrails
npx sovereign-repo-guardrails help
```

Requires Node 18 or newer. ESM only. `dead-exports` and `ratchet` need the TypeScript compiler API, which TypeScript 5 and 6 provide and TypeScript 7 (the native compiler, now `latest` on npm) does not. Install a supported version in your project:

```sh
npm install --save-dev typescript@6
```

It is an optional peer dependency (`>=5 <7`), and your project's copy is used first; a copy without the compiler API is passed over, and the command explains what to install if no usable copy is found. `secrets` and `audit` need nothing else.

## Commands

All commands accept `--root <dir>` (default: the current directory) and `--json`.

### `secrets`

```sh
sovereign-repo-guardrails secrets            # git-tracked files
sovereign-repo-guardrails secrets --all      # every file under the root, tracked or not
sovereign-repo-guardrails secrets --staged   # what is staged for the next commit (for a pre-commit hook)
```

```text
src/config.ts:12  provider-key
.env:3  env-assignment
2 findings in 214 files scanned (0 skipped).
```

Kinds: `provider-key` (Anthropic, OpenAI, xAI, GitHub (every token type), GitLab, Google, AWS (the access key id, and `aws_secret_access_key = …` assignments), Slack (tokens and webhooks), Stripe live, npm, Hugging Face, SendGrid, PyPI and DigitalOcean shapes), `bearer-token`, `private-key` (a PEM or PGP private-key header) and `env-assignment` (a sensitive-looking name such as `*_KEY`, `*_SECRET`, `*_TOKEN` or `*_PASSWORD` set to a real-looking value in a `.env` or `.env.*` file (any letter case, so `.ENV` counts too); empty values, URLs and obvious placeholders are ignored).

The output never contains the matched text, so it is safe to paste into a log or an issue. A line containing `guardrails:allow` is never reported; use it for test fixtures. Whether a file is text is decided by its contents (no NUL byte in the first 8 KB), never by its name, so a source map or a secret saved as `.png` is scanned. UTF-16 files with a byte-order mark, as PowerShell writes them, are read, and a UTF-8 byte-order mark is ignored. Binary files, files over 5 MB, unreadable files and symbolic links are skipped and counted, with the reason: `(3 skipped: 2 binary, 1 symlink)`; `--json` has `skippedByReason`.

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

A hook is a convenience, not a gate. `git commit --no-verify` skips it, a fresh clone has no hook until the tool installs it (husky and pre-commit do this on `npm install` / `pre-commit install`; a plain hook is never cloned), and only a commit's files are checked, not its message. To enforce the check, run `sovereign-repo-guardrails secrets` in CI as well, as this repository does.

### `dead-exports`

```sh
sovereign-repo-guardrails dead-exports --entry src/index.ts
sovereign-repo-guardrails dead-exports --src src --src packages/core/src --entry src/index.ts --fail
```

Examines the exports of files under each `--src` directory (default `src`; `.` means the whole root) and reports those that no production code in a *different* file uses:

- `unused`: nothing uses it.
- `tests-only`: only test files use it.
- `own-file-only`: only its own file uses it, so the `export` keyword is unnecessary.

References are read from every `.ts`, `.tsx`, `.js`, `.jsx`, `.mts`, `.cts`, `.mjs` and `.cjs` file under the root, outside `node_modules` and build output. It understands named, default and namespace imports, `export … from` and `export *`, `require`, and dynamic `import()`. Test files are recognised by directory (`test/`, `tests/`, `__tests__/`) or name (`.test.`, `.spec.`).

`--entry` marks a file as public API: its own exports are never reported. A barrel that re-exports a name counts as a use of it, so list barrels and package entry points as entries. `--fail` exits 1 when anything is `unused`; the other categories never fail the command.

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
| `longFunction` | Functions, methods and arrows longer than `--max-function-lines` (default 100). |
| `dangerousCall` | `eval`, `new Function`, and `child_process` launches (`exec`, `spawn` and variants). |

The baseline is a small JSON file you commit. `--update` writes it when no count regressed (or when none exists yet) and never loosens it: a regression always fails, even with `--update`. Use `--src` (repeatable; `.` means the whole root) to choose the directories measured and `--baseline <file>` to choose the file.

A `--src` directory that does not exist, lies outside the root, or holds no TypeScript or JavaScript file is an error (exit `2`), never a pass: a typo must not make a check look at nothing. That includes the default `src` in a project that has none.

## Library use

The commands are also exported as functions: `scanSecrets`, `scanText`, `findDeadExports`, `analyzeExports`, `auditDependencies`, `parseAuditOutput`, `measureProject`, `measureText`, `compareToBaseline`, `readBaseline`, `writeBaseline`, and `run` (the whole CLI, with output injected). Every export has TSDoc.

```ts
import { findDeadExports, measureProject, scanSecrets } from "sovereign-repo-guardrails";

const { findings } = scanSecrets(".");                     // [{ file, line, kind }]
const dead = findDeadExports(".", { srcDirs: ["src"], entryPoints: ["src/index.ts"] });
const { totals } = measureProject(".", { srcDirs: ["src"], maxFunctionLines: 80 });
```

## Limitations

- **Secrets are pattern matches.** The scanner knows a fixed set of well-known key shapes; it has no entropy rule and does not verify a key is live. It will miss a secret with no recognisable shape and may flag a harmless string that has one (use `guardrails:allow`). It reads the current files, not git history; a secret that was committed and later removed is not found.
- **What the secret scan folds, and what it does not.** Invisible format characters (zero-width spaces and joiners, soft hyphens, bidirectional controls) are removed and full-width and other compatibility forms are folded before matching, so a key hidden that way is still found. It does **not** catch: a key written with look-alike letters from another script (for example a Cyrillic `ѕ`); base64, hex or otherwise encoded keys; a key split across a string concatenation, two lines or two files; UTF-16 without a byte-order mark, or UTF-32; files over 5 MB; and anything in an untracked file unless `--all` is given. A line carrying `guardrails:allow` is never reported, whoever wrote the marker. Most of these evasions also break the key for real use, but a program can reassemble it at run time, and a determined person can hide a secret from any pattern scanner. For history, verification and a far larger rule set, use a dedicated scanner (see Prior art).
- **A commit hook can be skipped.** `--staged` checks what git is about to commit, but `git commit --no-verify` skips any hook, hooks are not part of a clone, and commit messages and branch names are not scanned. Treat it as a guard against accidents and keep `secrets` in CI as the gate. Staged files are scanned as stored in git, so a Git LFS file is seen as its pointer, not its contents.
- **Dead exports are a static approximation.** Dynamic access (`mod[name]`), a namespace passed to another function (treated as using everything) and shadowed names are handled conservatively or not at all. It does not read `package.json` `exports`; pass entry points yourself. Only relative imports are followed, so path aliases (`@/…`) and workspace packages importing each other by name are not resolved: a symbol used only through an alias will be reported as unused.
- **`dangerousCall` is name-based.** It matches `eval`, `new Function`, bare `exec`/`spawn`-style calls and calls on an object named `child_process`, `childProcess` or `cp`. It does not follow aliases.
- **`audit` needs npm and a network connection**, and it audits what `package-lock.json` pins, not what is installed. Other package managers are not supported.
- This repository runs `secrets` and `dead-exports` on itself in CI.

## Development

```sh
npm install
npm run verify   # typecheck, lint, tests with 100% coverage, build, self-check
```

CI runs the same steps on Ubuntu, macOS and Windows, each with Node 18, 20 and 22, and checks that the published package has no vulnerable runtime dependency (`npm audit --omit=dev`). See [CONTRIBUTING.md](CONTRIBUTING.md).

`npm audit` on a full checkout still reports advisories in the development-only test runner (vitest's `tinypool`, and `glob` and `minimatch` under the coverage tool). The fixes need vitest 5, which requires Node 22.12 or later; adopting it would stop this project being tested on Node 18 and 20, which it still supports, so it waits until that support is dropped. None of them reaches the installed package, which has no runtime dependencies.

### Fresh-install smoke test

`npm run smoke` installs the package the way a new user would (an `npm pack` of this checkout, into an empty project with an empty npm cache), runs `scripts/smoke/scenario.mjs` against the installed copy (a throwaway git repository that trips every rule, driven through the installed `sovereign-repo-guardrails` binary) and type-checks `scripts/smoke/consumer.ts` against its published types. `SMOKE_SOURCE=github npm run smoke` installs from GitHub instead (`SMOKE_REF=<branch>` to pick a branch), which is exactly what the Install section above does. It needs network access to the npm registry.

## Prior art and alternatives

This is a small, dependency-free bundle of four checks, not a replacement for the specialist tools below. Use them when you need more; the ideas here come from them.

- **Secrets.** [gitleaks](https://github.com/gitleaks/gitleaks) (a large rule set, git-history scanning, baselines, SARIF and a pre-commit hook) is the usual default, and its `gitleaks:allow` line marker is the model for `guardrails:allow`. [TruffleHog](https://github.com/trufflesecurity/trufflehog) can verify that a key is live. [detect-secrets](https://github.com/Yelp/detect-secrets) (Yelp) works on git-tracked files with an opt-in whole-tree mode, as `secrets` does. This tool's one deliberate difference is that a finding never contains the matched text.
- **Dead exports.** [Knip](https://knip.dev) is the current standard, and `ts-prune` (archived) pointed people to it. Knip reads `package.json` exports, understands monorepos and path aliases and can fix findings; `dead-exports` is a smaller static approximation.
- **Audit.** [audit-ci](https://github.com/IBM/audit-ci) and better-npm-audit are widely used CI wrappers around `npm audit`; `audit` adds a severity, directness and fix-kind summary and covers npm only.
- **Ratchet.** The idea that a count may fall but not rise is [Betterer](https://github.com/phenomnomnominal/betterer)'s, and the same pattern is common for coverage and lint-warning budgets.
- **Hooks.** [husky](https://typicode.github.io/husky/), [lefthook](https://lefthook.dev/) and [pre-commit](https://pre-commit.com/) are what actually run a check before a commit; `secrets --staged` is written to be called from them.

## License

MIT. Copyright (c) 2026 Infinite Systems LLC. See [LICENSE](LICENSE).
