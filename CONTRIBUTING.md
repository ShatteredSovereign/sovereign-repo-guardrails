# Contributing

## Setup

```sh
npm install
npm run verify
```

Working on this repository needs Node.js 22.22.2 or newer on the 22 line, or 24.15 or newer on the 24 line, because `eslint-plugin-jsdoc` 65 requires it (`^22.22.2 || >=24.15.0`; ESLint 10 alone needs 22.13). Node 23 and 24.0 to 24.14 are not supported for development. The published package has no runtime dependencies and depends on neither tool, so it still supports Node 22.12 (`engines.node`).

`verify` runs typecheck, lint (zero warnings allowed), tests with a 100% coverage threshold, the build, and `guard` (the tool's own `secrets` and `dead-exports` checks run on this repository). All of them must pass before a change is merged. CI runs the same steps on Ubuntu, macOS and Windows, each with Node 22 and 24. A test that depends on the operating system must say so and skip itself elsewhere, never be deleted.

## CI platforms

Ubuntu and Windows are the required CI platforms: a pull request can merge only when `verify` passes on both, with Node 22 and 24, and the GitHub Action job passes on both. The macOS jobs run in the same matrix but are optional. GitHub's macOS runners often sit in a queue for a long time, so a pending or slow macOS job does not block a merge. A macOS failure is still looked at and fixed; it is not ignored. If macOS runs keep queueing, they can move to a scheduled run instead of every pull request.

## Module layout

| File | Responsibility |
| --- | --- |
| `src/index.ts` | The public entry point for library use. |
| `src/bin.ts` | The executable: wires `run` to the process. No logic; excluded from coverage. |
| `src/runner.ts`, `src/cliParse.ts` | Argument parsing, output formatting and exit codes. `run(argv, io, dependencies)` never touches the process directly. Unknown flags, missing values, and trailing help/version arguments exit 2. |
| `src/paths.ts`, `src/jsonSafe.ts`, `src/boundedRead.ts` | Hostile-path rejection, fail-closed JSON parsing, and bounded regular-file reads. |
| `src/checkUpdate.ts` | The `check-update` command: semantic version comparison and one registry request through an injectable fetcher. `bin.ts` hands `check-update` to it before `run`. The only module that calls `fetch`; a test checks that. |
| `src/feedback.ts` | Redaction, report building and the pre-filled issue link. Pure; no network. Its field ids must match `.github/ISSUE_TEMPLATE/*.yml` (a test checks this). |
| `src/feedbackCli.ts`, `src/feedbackSystem.ts` | The `feedback` command: flags and questions, then browser, `gh` and terminal glue. `bin.ts` hands `feedback` to it before `run`. |
| `src/files.ts` | File discovery: directory walk and `git ls-files`. |
| `src/gitIndex.ts` | Staged files and their contents, read from git's index in bounded batches. |
| `src/sourceDirs.ts` | Resolves and validates `--src` for `dead-exports` and `ratchet`. |
| `src/typescript.ts` | Loads the optional TypeScript peer dependency, project copy first. |
| `src/secrets/` | `patterns.ts` (the line shapes), `privateKey.ts` (a private key is a block, not a header), `waivers.ts` (the `guardrails:allow` and `secret-scan: allow <reason>` comments), `read.ts` (text or binary, decoding), `scan.ts` (pure `scanText` plus file selection). |
| `src/deadExports/` | `resolve.ts` (specifier to file), `facts.ts` (per-file exports, references, `export *` edges and command registrations), `analyze.ts` (cross-file classification, following `export *` barrels). |
| `src/audit/audit.ts` | Runs and interprets `npm audit --json`. The runner is injected. |
| `src/ratchet/` | `measure.ts` (smell counts) and `baseline.ts` (read, write, compare). |
| `src/sarif.ts` | SARIF 2.1.0 output for `secrets` and `ratchet`: path normalisation, text cleaning and the log shape. Pure apart from reading the package version. |

## Standards

- **Deep modules, thin edges.** Analysis is pure (`scanText`, `analyzeExports`, `measureText`, `parseAuditOutput`, `compareToBaseline`); file and process access sits at the edges.
- **Strict types.** TypeScript `strict` plus extra flags (see `tsconfig.json`). No `any`, explicit return types, `import type` for types. Type assertions need a reason that is evident from the code around them.
- **Documentation.** Every exported symbol has a TSDoc description (enforced by lint). Comments explain contracts and rationale, not history. No ticket IDs or dates in comments.
- **No silent failures.** A file that is skipped is counted. An audit that cannot run exits 2, not 0. Every `catch` states why it is safe.
- **Secrets stay out.** A finding must never contain matched text. Tests build secret-shaped strings at run time (`test/helpers/secrets.ts`), so no secret-shaped literal exists in the repository; the self-check enforces that.
- **Complexity.** ESLint caps cyclomatic complexity at 12 and function length at 60 lines.
- **Tests.** Every behaviour change comes with a test that fails on the old code. Cover each error path. Coverage stays at 100% for lines, functions, branches and statements. Assert on output, not on internal calls. Tests use real temporary directories and, where needed, real git repositories; the only injected collaborator is `npm audit`, because it needs a network.
- **Mechanical changes** (moves, renames, refactors) must not change any test expectation. Keep them separate from behaviour changes.
- **Formatting.** See `.editorconfig`: 2 spaces, LF, UTF-8, final newline.

## Adding a secret pattern

1. Add the shape to `PROVIDER_KEY_SHAPES` in `src/secrets/patterns.ts` (or a new entry in `LINE_PATTERNS`).
2. Add a hostile 50,000-character case in `test/redos.test.ts` that fails if the new pattern backtracks (the existing shared inputs already cover most shapes; check that the new prefix is represented).
3. Add a builder to `test/helpers/secrets.ts` that assembles an example at run time, and a case to the table in `test/secrets.test.ts`.
4. Note it in the README and `CHANGELOG.md`.

## Adding a ratchet rule

1. Add the rule to `RULES` and `emptyCounts` in `src/ratchet/measure.ts` and count it in `visit`.
2. Add tests for what counts and what does not. Update the README table and `CHANGELOG.md`.
3. Existing baselines will be rejected until `--update` is run, because a baseline must list every rule.

## Dependency updates

Dependabot (`.github/dependabot.yml`) opens weekly pull requests for npm development dependencies, grouped into one, and for GitHub Actions. CI checks them like any other change; nothing merges automatically. It skips major versions of `typescript` (typescript-eslint has to support a TypeScript major first) and `@types/node` (the types follow Node 22, the oldest supported version). Those move by hand, in a pull request of their own.

## Test-runner versions

vitest 5 takes `vite` as a peer dependency. `vite` is listed as a direct development dependency (`^8.4.1`), so the version the suite runs on is chosen here rather than by vitest; a Vite major moves in its own tested pull request.

## Committed `dist/`

`dist/` is committed so that a git install without development dependencies (the pre-commit framework installs this repository that way) has a built CLI. `prepare` rebuilds it when TypeScript is installed. After changing `src/`, run `npm run build` and commit the changed files in `dist/`; CI fails when the committed `dist/` differs from a fresh build.
