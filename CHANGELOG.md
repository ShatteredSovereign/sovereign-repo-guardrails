# Changelog

All notable changes are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Built-binary CLI regression tests that spawn `dist/bin.js` through `process.execPath`, covering `--help`, `-h`, `help`, `--version`, `-v`, every subcommand, unknown flags, missing flag values, and trailing arguments.
- Hostile-input regression tests for truncated and schema-invalid JSON, prototype-pollution keys, deeply nested payloads, NUL bytes, encoded traversal, mixed-separator `..`, symlink escapes and loops, and corrupt, zero-byte, binary, invalid-UTF-8, and oversized files.
- Windows path regression tests that accept native `C:\Users\...` roots with `\` separators, compare drive letters case-insensitively, and keep POSIX containment case-sensitive on every host.

### Changed

- Help and version handling now fails closed: unknown flags are rejected even when `--help` is present, and trailing positionals after `help` / `--help` exit 2 with a stderr error and no stack trace.
- Config, baseline, rules, tsconfig, and source reads are bounded; invalid UTF-8 is rejected or skipped as binary instead of being decoded with replacement characters.
- `tsconfig.json` files and `extends` targets that resolve outside the repository root now fail closed instead of being ignored.

### Fixed

- `check-update --help --bogus` and `update --help --nope` no longer print help and exit 0; unknown flags are checked before help short-circuits.
- `--version --nope` and `-v` with extra arguments exit 2 with a clean stderr message.
- Directory walks and git listings reject NUL bytes, encoded `..`, and mixed-separator traversal before a path is joined to the scan root.
- Ancestor OS symlinks such as macOS `/var` -> `/private/var` remain allowed through `realpath` containment; symlinks inside the repository root that escape are rejected.
- POSIX path containment stays case-sensitive on Windows hosts, so `/repo` and `/Repo` are distinct roots.
- Native Windows absolute paths such as `C:\Users\name\repo` are accepted by CLI path checks; only `..` segments, encoded traversal, and NUL bytes are rejected.
- Failure-mode hardening from the previous unreleased fix: `O_NOFOLLOW` reads, NaN/infinite size caps, and atomic baseline writes.

## [0.5.0] - 2026-12-24

### Added

- Git-history and PR diff-range secret scanning (#38): `secrets --history` walks up to `--max-commits <n>` commits (default 500), attaches the commit SHA to each finding, and reports `historyTruncated: true` when older commits remain beyond the cap. `secrets --base <ref>` scans only added or modified lines in `<ref>...HEAD`. Scan modes (`--all`, `--staged`, `--base`, `--history`) are mutually exclusive.
- Custom secret rules and opt-in entropy (#38): the built-in `provider-key` set grew from 18 to 38 prefix shapes. `secrets --rules <file>` loads extra rules from JSON or a gitleaks-compatible TOML subset, rejecting ReDoS-prone regexes and malformed or oversized rule files with exit code 2. `secrets --entropy` (off by default, `--entropy-threshold <n>`, default 4.5) flags high-entropy tokens while allowlisting UUIDs, standard hex hashes, SRI digests, URLs and placeholders.
- `dead-exports` resolves `tsconfig.json` `compilerOptions.baseUrl` and `paths` aliases (including relative `extends` chains) and examines CommonJS `module.exports` and `exports.foo` declarations (#38).

### Fixed

- README and roadmap limitations no longer say the scanner has no entropy rule, reads current files only, or that `dead-exports` ignores CommonJS exports and path aliases.

## [0.4.2] - 2026-12-24

### Fixed

- Default `secrets` scans and `ratchet` / `dead-exports` source-file reconciliation now include untracked files that are not gitignored (`git ls-files --cached --others --exclude-standard -z`), so a secret or source file created locally before `git add` is no longer skipped. Gitignored files stay excluded. `secrets --staged` still scans only the index, for pre-commit hooks. Inside a git repository, a `git ls-files` failure still throws instead of falling back to a directory walk.

## [0.4.1] - 2026-12-24

### Fixed

- Fail-closed scan completeness and authoritative file-count reconciliation:
  - `secrets`: CLI now fails closed with exit code 2 (`ExitCode.Failure`) whenever any candidate file is skipped as `unreadable` or `too-large`, printing explicit counts and offending paths in text/SARIF stderr output and exposing `complete` and `incompleteFiles` in JSON output and `ScanResult` (while keeping legitimate `binary`, `symlink`, and `not-a-file` skips clean).
  - `files`: `gitTrackedFiles` no longer silently falls back to a filesystem walk when `git ls-files -z` fails inside a git repository (`ENOBUFS`, timeout, corrupt index, or missing `git`); `listFiles` now throws loudly on unreadable or missing directories instead of returning `[]`.
  - `ratchet` and `dead-exports`: reconcile walked source files against authoritative `git ls-files -z` tracked source files (failing closed if any tracked source file is missing or unreadable), report `Checked X of Y source files` in `ratchet` text output, and include `filesChecked` / `filesExpected` in JSON output and `SmellReport`.

## [0.4.0] - 2026-12-24

### Added

- Zero-telemetry update UX:
  - Offline build-age hint (`TOOL_RELEASE_DATE = "2026-12-24"`): emits one neutral stderr line pointing to `check-update` on interactive TTYs once a build is more than 90 days old; silent in CI, non-TTY pipes, `--json`, `--format=json`, `--quiet`, or with `NO_UPDATE_NOTIFIER`, with zero network calls, background watchers, or state files.
  - Explicit opt-in `update` and `check-update --apply` commands (with `--dry-run` and `--json`): detects global npm/pnpm/yarn/bun installs and upgrades via direct argument list (no shell), while leaving local `node_modules`, `npx` caches, and source checkouts untouched and printing the exact upgrade command instead.

## [0.3.2] - 2026-12-23

### Changed

- Release: first version published to npm from GitHub Actions with npm trusted publishing (OIDC), with no npm token. The code is the same as 0.3.1.

## [0.3.1] - 2026-12-23

### Fixed

- GitHub Action: the top-level description in `action.yml` is shortened to under 125 characters, because GitHub Marketplace rejected publishing v0.3.0 with "Description must be less than 125 characters." A unit test fails if the description reaches 125 characters again. The v0.3.0 tag is unchanged.

### Added

- Command line: `--version` and `-v` print the version from `package.json` and exit 0, and the help lists them. Before, they failed as unknown options with exit 2.
- Repository: GitHub Actions in `.github/workflows` are pinned to full commit SHAs, with the version in a comment so Dependabot can update them.
- Repository: `.github/workflows/release.yml` publishes a `v*` tag to npm with provenance (`npm publish --provenance`) after checking that the tag matches `package.json` and running `verify` and `smoke`, then attaches the packed tarball to the GitHub Release. It uses npm trusted publishing (OIDC), which must be configured on npmjs.com before the first tagged release.
- Repository: `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1), `.github/PULL_REQUEST_TEMPLATE.md` and `llms.txt`.
- Repository: `CHANGELOG.md` is included in the npm package.
- `examples/`: a runnable Node.js example that uses the built package from a checkout.
- README: a "More from Tyler" section linking the GitHub profile and the other public repositories.
- CONTRIBUTING: documents the CI platform policy (Ubuntu and Windows required, macOS optional).
- Command line: `help`, `--help`, `-h` and `feedback --help` end with the repository and feedback links, and a `feedback` draft ends with one line pointing to the repository, only when a person is reading in a terminal. Output is unchanged when piped, in CI, or with `--json` or `--format json|sarif`. No install script was added.
- `--help` and `-h` print the same help as `help` and exit 0. Before, they failed as unknown options with exit 2.
- `check-update [--json]`: asks the npm registry once whether a newer version is published, and prints the upgrade command when one is. It is manual only: nothing checks for updates on startup or in the background, and no other command contacts the registry for this. A package that is not on npm is reported as not published (exit 0); offline, a timeout (5 seconds) or an unusable response exits 2 with a short message and no stack trace.

### Changed
- Package description names secret scanner, unused exports, SARIF, CI, pre-commit hooks and JavaScript/TypeScript. Keywords drop `lint` (the tool does not lint) and add `sarif`, `github-actions`, `javascript`, `secrets-detection`, `unused-exports` and `zero-dependency`.
- README: the opening sentence uses the same task wording as the description.
- `llms.txt`: adds When to use, When not to use (gitleaks, TruffleHog or Knip for deeper needs), install with a pre-commit example, CLI flags and exit codes, and sibling packages.

- README: the demo GIF uses its absolute raw GitHub URL, so it also shows on npm.
- CHANGELOG: the headings for 0.1.0, 0.2.0 and 0.2.1 no longer say "not yet released"; they carry their release dates.
- Tests: the linearity checks in `test/privateKey.test.ts` compare a large input with a quarter-size one instead of a fixed 1000 ms budget, so a busy machine no longer fails them while quadratic growth still does.

### Fixed

- Feedback redaction: the home directory's trailing `/` and `\` characters are now trimmed by a linear scan instead of a `/[\\/]+$/` replace, which CodeQL flagged as polynomial (`js/polynomial-redos`). Results are unchanged.
- Secret scan: trailing `=` padding on bearer values is trimmed by a linear scan, and dotenv assignment lines are read by a single forward scan instead of a regular expression; CodeQL flagged both as polynomial (`js/polynomial-redos`). Findings are unchanged, checked against the former pattern on every short combination of names, spaces, `export` prefixes and line breaks.

## [0.3.0] - 2026-12-22

### Added

- `--format sarif` for `secrets` and `ratchet`: SARIF 2.1.0 output for GitHub code scanning and other SARIF viewers. `secrets` writes one result per finding, on its file and line, and never the matched text. `ratchet` writes one warning per regression, on the baseline file, because it counts smells without keeping line numbers. `--sarif-root <dir>` makes locations relative to the repository root when `--root` is a sub-folder. `--json` still works, and `--format json` is the same thing. The output is checked against the official OASIS SARIF 2.1.0 JSON schema in the tests. Exit codes are unchanged.
- `.pre-commit-hooks.yaml`: hooks `sovereign-repo-guardrails-secrets` (`secrets --staged`) and `sovereign-repo-guardrails-ratchet` for the [pre-commit](https://pre-commit.com/) framework, so a remote `repo:` entry works.
- `action.yml`: a composite GitHub Action that runs `secrets` or `ratchet`, writes a SARIF file, uploads it to GitHub code scanning unless `upload-sarif: "false"`, and fails the job on findings unless `fail-on-findings: "false"`. A CI job runs it on Ubuntu, Windows and macOS against the packed tarball.
- A README comparison table against gitleaks, secretlint, Knip and detect-secrets.

### Changed

- `dist/` is committed, and `prepare` builds only when the TypeScript compiler is installed. A git install by the pre-commit framework does not install development dependencies, so it could not build; it now uses the committed `dist/`. `prepack` runs `verify`, so a packed tarball always holds a fresh build. CI fails if the committed `dist/` differs from a build of `src/`.
- `ratchet --update --format sarif` writes the "Baseline written" note to stderr, so stdout stays valid SARIF.
- The README no longer calls `ts-prune` archived: its GitHub repository is not archived and was pushed to on 2026-12-05.

## [0.2.2] - 2026-12-21

### Added

- `scripts/benchmark/`: a reproducible benchmark that runs the CLI against pinned public repositories (`run.mjs`, `report.mjs`, `render-gif.py`, `targets.json`), and its first report in `docs/benchmarks/2026-12-21-repo-scan/`.
- `npx sovereign-repo-guardrails feedback`: drafts a bug report or feature request, with versions attached and home paths, keys, tokens, e-mail addresses and environment values removed, and opens a pre-filled GitHub issue for the user to review and submit. It sends nothing itself. The same is available in code as `buildFeedbackReport()`, `feedbackUrl()` and `redactText()`. The issue forms gained a link to it and an optional version field on feature requests.

### Fixed

- **`secrets` no longer reports placeholder credentials (changes results, toward fewer findings).** Found by running it on 15 public AI and TypeScript repositories (347 findings, none a real credential; see [the benchmark](docs/benchmarks/2026-12-21-repo-scan/report.md)). A `provider-key` or `bearer-token` match is now skipped when it contains a run of ten identical letters or digits (`ghp_xxxxxxxx…`) or is made only of lowercase words joined by `-`, `_` or `.`, optionally ending in a small number (`xoxb-test-token`, `Bearer expired-access-token`). A `bearer-token` that is an upper-case constant name (`SECRET_SENTINEL_HEADER_TOKEN`) is skipped too.
- **`env-assignment` matches the rule the README describes (changes results, toward fewer findings).** A name was sensitive if `KEY`, `SECRET`, `TOKEN`, `PASSWORD` or `PRIVATE` appeared anywhere in it, so `ACCESS_TOKEN_EXPIRE_MINUTES=60` and `KEY_PROVIDER_TYPE=local` were reported. A name that ends in a descriptor word (`TYPE`, `ID`, `PATH`, `URL`, `MINUTES`, `FILE` and similar) is no longer sensitive. The placeholder values also include `add_…`, `insert_…`, `enter_…`, an ellipsis, a run of `x` or `*`, and the bare words `secret`, `password`, `token`, `key`, `none`, `null`, `undefined`, `dummy` and `fake`.

- **Members of an exported namespace are no longer reported as exports of the file (changes results).** `export namespace NS { export interface Props {} }` and `export declare namespace NS { … }` made `Props` look like a top-level export named `Props`, which nothing imports by that name, so every namespace member was reported (`own-file-only` in 0.2.0, `unused` once 0.2.1 resolved scopes, and `unused` fails `--fail`). Only a declaration at the top level of a file is an export now; the namespace is still used through `NS.Props`. Found by running the tool on zod, where 31 members were wrongly reported.
- **`import("./x").then(callback)` no longer reads an export called `then` (changes results).** A member read straight off the promise is a Promise member. `.then((m) => m.a)` credits `a`, `.then(({ a }) => …)` credits `a`, and a callback that is passed by name, returns a function, is a rest parameter or an array pattern credits everything; `.catch` and `.finally` credit everything. Before, every export of a module loaded like this (the usual `lazy: () => import("./route").then(convert)` route pattern) was reported `unused`, and `--fail` failed the build. Found by running the tool on bulletproof-react.

## [0.2.1] - 2026-12-21

Not published or tagged; the date is set when it is. `dead-exports` now resolves names through lexical scopes, so it no longer over-credits exports. **It changes results on existing code, always toward more findings**: names that were wrongly counted as used are now reported. Nothing else changes: no new option, no change to the library's exports, the CLI, `--json` or exit codes.

### Fixed

- **A namespace that is destructured no longer uses the whole module (changes results).** `const { a, b } = ns`, `const { a } = require("./x")` through a bound name (`const _imp_x = require("./x"); const { a } = _imp_x`), `({ a } = ns)` and a nested pattern (`const { a: { deep } } = ns`) credit only the exports they name. A rest element or a computed key still credits everything. Before, a namespace binding used any way except `ns.name` counted every export as used.
- **More namespace access forms are narrowed.** `ns["a"]` and `require("./x")["a"]` (a string-literal key) credit `a`; a qualified type name (`ns.Shape`), `typeof ns.value` and `import("./x").Shape` credit that one name; `ns!.a`, `(ns).a`, `(ns as T).a` and `(ns satisfies T).a` are seen through; an alias (`const again = ns`) is followed, in any order and through chains. `import x = require("./x")` now binds a namespace; it was ignored before. `typeof import("./x")` and `typeof ns` credit the whole module, as before. A computed index (`ns[key]`) still credits everything.
- **A module that is cast, returned or typed as `typeof import("./x")` is read for what it is used for (changes results).** The pattern `(_imp_x as typeof import("./x")).a` or `const { a } = require("./x") as typeof import("./x")` credits `a`; before, the type alone credited every export. A function whose body returns a module (`function load() { return require("./x"); }`, `const load = () => import("./x")`, or one declared to return `typeof import("./x")`) makes each `load()` call in the same file stand for the module, through chains of such functions and self-calls. A variable or parameter declared with that type is a module binding. A loader that is exported, anonymous, passed on rather than called, or whose result is passed on still credits everything, and so does `typeof import("./x")` anywhere else (an interface member, a type alias).
- An exported alias (`export const again = ns`) credits everything, since every importer of `again` can read any member.
- **A shadowing name is no longer a use of an import (changes results).** A parameter, variable, class, function, catch binding, `for` binding, type parameter, `infer` name, mapped-type key or enum member with the same name as an import hides it inside its scope. Two functions that each bind `m` to a different `require` no longer overwrite each other (the last one used to win for the whole file). `var` hoists to its function; `let`, `const`, classes and functions stay in their block. Value and type names are kept apart: a parameter named `T` does not hide a type `T`. A JSX tag in lower case (`<div>`) is an element, not the binding `div`.
- **An import is a use only where its name is read (changes results).** `import { a } from "./x"` whose `a` is never referenced, or is referenced only by something that shadows it, no longer counts. A type position counts as a read. A property key, a member name, a label, a type predicate's parameter and the `a` in `import { a as b }` are not reads.
- `import { a } from "./x"; export { a }` is followed like `export { a } from "./x"`: a re-export, not a use, credited when something imports the exposed name. Exporting a namespace (`export { ns }`) still credits the whole module.
- **`own-file-only` ignores shadows.** A same-named parameter or local no longer makes an export look used inside its own file, so such an export is `unused`. Only references that resolve to the file's own top-level declaration count.

### Added

- `test/deadExportsPrecision.test.ts`: a fixture for each case above, the 0.2.0 semantics kept (`export *` is not a use; `registerCommand` is `command-only`), and the invalid-source shapes that reach each branch. `test/deadExportsStress.test.ts`: 1,500 modules using every import form with a shadowing trap, checked exactly against an expected list; a use 150 block and function scopes deep; and a file with 20,000 declarations.

### Changed

- `dead-exports` internals: the one 300-line file is now five modules (`scope.ts`, `declarations.ts`, `references.ts`, `moduleUse.ts`, `facts.ts`), each function under the repository's 60-line and complexity-12 limits. Scope resolution reads only the syntax tree (no type checker, no program) and is linear in file size; on a 982-file tree it took 4.3 s against 2.7 s before, and a synthetic 1,500-module tree is checked in well under a second.
- The documented limitation "shadowed names are handled conservatively or not at all" is replaced in the README; what remains approximate is listed there.

## [0.2.0] - 2026-12-12

Not published or tagged; the date is set when it is. This version makes the repository suitable as the shared core that a larger project's own checks can mirror: both waiver comment styles, a stricter private-key rule, a wider ratchet, configurable long-function scope, and dead-export analysis that follows re-export barrels, named and `export *`. **Three changes alter results on existing code** (they are marked below): the private-key rule, `dangerousCall`, and `export *` and named re-export handling.

### Fixed

- `bearer-token` matched only `Bearer` with a capital B, so `Authorization: bearer …` (common in curl examples) was missed. HTTP auth schemes are case-insensitive, and the scheme now matches in any letter case. A word that merely ends in "bearer" still does not count.

### Added

- **Secret waivers: `secret-scan: allow <reason>` is accepted alongside `guardrails:allow`.** The reasoned form waives its own line, or the next line when it stands alone in a comment line (`//`, `#`, `/*`, `*`) directly above it. The reason is required, so a bare `secret-scan: allow` waives nothing, and a trailing marker on a code line does not waive the line after it. `guardrails:allow` is unchanged: same line, no reason. A waiver covers one line only; there is still no file-level allowlist. `ALLOW_MARKER` is still exported.
- **`ratchet --long-function-dir <dir>`** (repeatable; library: `longFunctionDirs`, and `countLongFunctions` on `measureText`) counts `longFunction` only under the given directories. Without it every measured file counts, as before. Only `longFunction` is scoped; every other rule still counts every measured file. A directory that does not exist or has no measured file exits 2. The length threshold was already configurable (`--max-function-lines`).
- **`dead-exports` reports a new category, `command-only`**: an export that nothing imports but whose name is the first string argument of a `registerCommand(...)` call (or `x.registerCommand(...)`) in another production file. It is neither dead nor counted as used. The CLI prints these in their own "Command-only, for review" section, `--json` marks them `"category": "command-only"`, and `--fail` is not triggered by them. `--command-call <name>` (repeatable) and `--no-command-calls` (library: `commandCalls`) configure it. `DeadExportCategory` gains `"command-only"`; code that switches over the categories exhaustively needs a new case.
- Tests: private-key blocks (every header form, escaped and cut-off keys, evasions, linear-time checks), both waiver forms, the full process-launch set and template sinks, long-function scope, `export *` and named re-export chains and cycles, and command-only exports.
- ReDoS regression tests (`test/redos.test.ts`): every line pattern, and every provider key shape on its own, is run in a worker thread on hostile 50,000-character inputs (endless key characters, repeated prefixes, near-misses, blanks, invisible and full-width characters) and must finish each one in under 100 ms. Because the patterns run in a worker, a catastrophic pattern fails the test at a deadline instead of hanging the suite; a test proves the harness catches one. The dotenv assignment parser, the placeholder check and the test-file and dotenv name checks get the same inputs.
- The known-evasions test also pins a single URL-encoded (`%2D`) or JSON-escaped (`\u002d`) character in a key prefix, and the README names both.
- A weekly Dependabot configuration (`.github/dependabot.yml`) proposes npm and GitHub Actions updates as pull requests.

### Changed

- **A private key is flagged only when key material follows the header (changes results).** The header alone, as it appears in documentation, a write-up about scanners or this tool's own README, is no longer reported. A block is reported, on its header line, when at least 64 base64 characters sit between the header and its matching `END` marker (blank lines and `Proc-Type:`, `DEK-Info:` and PGP armor header lines are allowed), or at least 200 base64 characters follow a header whose `END` marker is missing (a log that cut the block off). Escaped line breaks inside one line (`\n`, `\r\n`, any number of backslashes, as in a JSON log message) are read as line breaks. Every header form stays covered, including PGP, and the detection still sees keys hidden by invisible or full-width characters. The search is linear: it reads at most 16 KB past a header and never past the next header. A key whose body is short or interrupted by prose is a documented miss.
- **`ratchet`'s `dangerousCall` also counts page-injection sinks in template literals (changes results).** `innerHTML =`, `insertAdjacentHTML(`, `eval(` and `new Function(` written in the text of a template literal (where an HTML page and its script are usually written) are each one `dangerousCall`, in addition to `eval`, `new Function` and the `child_process` launches (`exec`, `execSync`, `execFile`, `execFileSync`, `spawn`, `spawnSync`, which were already counted). The rule key and baseline format are unchanged, but a project with such templates will see its count rise. `ratchet --update` never loosens a baseline, so delete the baseline file and run `--update` once to reset it.
- **`dead-exports`: a re-export is no longer a use by itself (changes results).** This covers `export * from` and, since a later revision of this pull request, named re-exports too (`export { a } from`, `export { a as b } from`). Each name is followed through the barrel, and through barrels of barrels and cycles, to a file that imports it, so a name nobody imports is reported even when a barrel re-exports it. A name the barrel declares itself stays the barrel's, a named re-export shadows a same-named `export *`, and `default` is never re-exported by `export *` (it can be by `export { default } from`). A file listed with `--entry` is a public API, so everything it re-exports still counts as used. `export * as ns from` still counts everything in the module as used, and a namespace import that is used as a value still marks every export used. Projects that relied on an unlisted barrel to hide unused names will see new findings; list the barrel as an entry point if it is the API.
- The secret scan's waiver check moved to its own module and the private-key check no longer lives in `LINE_PATTERNS`; neither is part of the public API.
- Development dependencies: ESLint 9 → 10, `@eslint/js` 9 → 10, `eslint-plugin-jsdoc` 50 → 65 and `vite` 6 → 8. `eslint-plugin-jsdoc` 65 requires Node `^22.22.2 || >=24.15.0`, so working on the repository now needs Node 22.22.2 or newer (or 24.15+); the published package has no runtime dependencies and still supports 22.12. The code already passes the stricter ESLint 10 recommended rules, so no source change was needed.
- **Node 18 and 20 are no longer supported.** `engines.node` is now `>=22.12.0` and CI runs Node 22 and 24 on Ubuntu, macOS and Windows. Node 18 and 20 are past upstream end-of-life, and the test runner now needs 22.12.
- `dead-exports` no longer records an export with an empty name for invalid source such as `export function () {}`, where the TypeScript parser recovers with an empty identifier.
- Development dependencies: vitest and `@vitest/coverage-v8` moved to 5.1.2 and `@types/node` to 22.x. `npm audit` on the full dependency tree now reports 0 vulnerabilities (it reported seven in the test runner before), and CI runs it in full instead of `--omit=dev`. The smoke test now types the consumer against `@types/node` 22.

## [0.1.0] - 2026-12-05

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
- CI runs on Ubuntu, macOS and Windows, not only Ubuntu (Node versions: see Unreleased).
- `npm run smoke`: a fresh-install smoke test that drives the packed CLI against a sample repository that trips every rule.
- `secrets`: scan git-tracked files (or every file with `--all`) for provider keys, bearer tokens, private-key headers and dotenv assignments. Findings never include the matched text. `guardrails:allow` suppresses a line.
- `dead-exports`: report unused, tests-only and own-file-only exports using the TypeScript compiler API, with entry-point exemptions.
- `audit`: run `npm audit --json` for every lockfile and summarise severity, directness and fix kind, with a `--fail-on` threshold.
- `ratchet`: count empty catches, function-level `require`, long functions and dangerous calls against a committed baseline that can only tighten.
- Library exports for every command, and an injectable `run(argv, io)` for the CLI.
- TSDoc on every export, strict TypeScript configuration, ESLint with a TSDoc requirement, 100% coverage thresholds, a self-check step and CI.

### Changed

- The README credits the projects this one overlaps with or learned from (see "Prior art and alternatives").
