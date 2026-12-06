# Changelog

All notable changes are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Changed

- **Node 18 and 20 are no longer supported.** `engines.node` is now `>=22.12.0` and CI runs Node 22 and 24 on Ubuntu, macOS and Windows. Node 18 and 20 are past upstream end-of-life, and the test runner now needs 22.12.
- `dead-exports` no longer records an export with an empty name for invalid source such as `export function () {}`, where the TypeScript parser recovers with an empty identifier.
- Development dependencies: vitest and `@vitest/coverage-v8` moved to 5.1.2 and `@types/node` to 22.x. `npm audit` on the full dependency tree now reports 0 vulnerabilities (it reported seven in the test runner before), and CI runs it in full instead of `--omit=dev`.

## [0.1.0] - not yet released

The first version. It has not been published or tagged; the date is set when it is. The "Fixed" entries are defects found by review before this first release.

### Fixed

- `dead-exports --src .` examined nothing and exited 0 (the directory test looked for `./`). `.` now means the whole root.
- A `--src` directory that did not exist, or a typo such as `--src srcc`, exited 0 with no findings; for `ratchet` it reported every count as improved to 0. These now exit 2, as does a directory outside the root or one with no TypeScript or JavaScript files. On Windows and macOS `--src SRC` finds `src`.
- `audit` could not start npm on Windows: Node refuses to spawn the `npm.cmd` shim directly (`spawnSync npm.cmd EINVAL`), so every audit reported "unavailable". npm is now started through the command interpreter. `npmExecutable` is replaced by `npmInvocation`. The smoke scenario had the same flaw in its own helpers and is fixed too.
- Symbolic links were handled inconsistently: the default (git-tracked) scan read through a link to any file, including one outside the repository, while `--all` and the no-git walk silently ignored links, and neither entered a linked directory. Links are now never followed in any mode; each is counted as skipped, and named pipes and sockets are skipped without being opened.
- Dotenv detection ignored case and Windows paths: `.ENV`, `.Env.local` and `C:\app\.env` were not treated as dotenv files, so `env-assignment` never fired for them. The name is now compared case-insensitively, with either path separator, and Windows' trailing dots and spaces are ignored.
- `dead-exports` and `ratchet` crashed with "Cannot read properties of undefined (reading 'Latest')" when the project had TypeScript 7, which `npm install typescript` now installs. A copy without the compiler API is now passed over, the error names the version found and says to install TypeScript 5 or 6, and the peer range is `>=5 <7`.
- A `--root` that does not exist now exits 2 instead of scanning nothing and passing.
- `audit` now shows npm's message when the registry is unreachable, instead of an empty reason.
- Source maps, and any file renamed to an image, font, PDF or archive extension, were skipped before looking at their contents, so a secret in a `.js.map` (which embeds original source) or a text file renamed `.png` was never found. Whether a file is binary is now decided by its contents. UTF-16 files with a byte-order mark (what Windows PowerShell's `>` writes, including `.env`) were skipped as binary and are now decoded, and a UTF-8 byte-order mark no longer hides the first line's assignment.
- A key with invisible characters inside it, or written in full-width letters, was missed; these are now folded before matching.

### Added

- `secrets --staged`: scan what is staged for the next commit, read from git's index rather than the working tree, so a pre-commit hook sees what will be committed. The README has tested snippets for a plain git hook, husky, lefthook and pre-commit, and the smoke test drives a real hook.
- More key shapes: every GitHub token type (`gho_`, `ghu_`, `ghs_`, `ghr_`, not only `ghp_`), GitLab, OpenAI service-account and admin keys, Stripe live keys, npm, Hugging Face, SendGrid, PyPI, DigitalOcean, Slack webhooks, `aws_secret_access_key` assignments and PGP private-key blocks.
- The README lists what the secret scan folds and what it cannot catch; a test pins each known evasion so the list cannot drift.
- `secrets` reports why files were skipped (`skippedByReason`: `symlink`, `not-a-file`, `too-large`, `binary`, `unreadable`) in the summary line and in `--json`.
- CI runs on Ubuntu, macOS and Windows (each with Node 18, 20 and 22), not only Ubuntu.
- `npm run smoke`: a fresh-install smoke test that drives the packed CLI against a sample repository that trips every rule.
- `secrets`: scan git-tracked files (or every file with `--all`) for provider keys, bearer tokens, private-key headers and dotenv assignments. Findings never include the matched text. `guardrails:allow` suppresses a line.
- `dead-exports`: report unused, tests-only and own-file-only exports using the TypeScript compiler API, with entry-point exemptions.
- `audit`: run `npm audit --json` for every lockfile and summarise severity, directness and fix kind, with a `--fail-on` threshold.
- `ratchet`: count empty catches, function-level `require`, long functions and dangerous calls against a committed baseline that can only tighten.
- Library exports for every command, and an injectable `run(argv, io)` for the CLI.
- TSDoc on every export, strict TypeScript configuration, ESLint with a TSDoc requirement, 100% coverage thresholds, a self-check step and CI on Node 18, 20 and 22.

### Changed

- Development dependencies: vitest and `@vitest/coverage-v8` moved from 2.x to 3.2.7, which drops the vulnerable Vite 5 (one high-severity advisory). `vite` is listed as a development dependency pinned to 6.x, because Vite 7 needs Node 20.19 or later and the suite still runs on Node 18. Seven moderate or critical advisories remain in the test runner (`tinypool`, `test-exclude`'s `glob`/`minimatch`); they are fixed only in vitest 5, which needs Node 22.12 or later, so adopting it would end Node 18 and 20 test coverage. None reaches the published package, which has no runtime dependencies: CI runs `npm audit --omit=dev` and fails on any finding.
- The README credits the projects this one overlaps with or learned from (see "Prior art and alternatives").
