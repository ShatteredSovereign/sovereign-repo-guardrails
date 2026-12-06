# Roadmap

A working note for the next change, not a product promise. The package is at version `0.1.0`, unpublished and untagged; the changelog's 0.1.0 section is still "not yet released".

## Architecture

Zero-runtime-dependency TypeScript ESM CLI and library. Four commands, all of which exit `0` (ok), `1` (findings) or `2` (could not run):

| Command | What it checks |
| --- | --- |
| `secrets` | Pattern-shaped credentials in git-tracked files, every file (`--all`), or the index (`--staged`). Findings never include the matched text. |
| `dead-exports` | Unused, tests-only and own-file-only exports, via the TypeScript compiler API. |
| `audit` | A summary of `npm audit --json` for every lockfile, with a `--fail-on` threshold. |
| `ratchet` | Smell counts that may fall but must not rise, against a committed baseline. |

Analysis stays pure (`scanText`, `analyzeExports`, `measureText`, `parseAuditOutput`, `compareToBaseline`). File, git and process access lives at the edges. `run(argv, io)` is injectable. Coverage is held at 100%. ESLint caps complexity at 12 and function length at 60. TypeScript 5 or 6 is an optional peer (`>=5 <7`); TypeScript 7 is skipped because it has no compiler API.

Module layout is in [CONTRIBUTING.md](../CONTRIBUTING.md).

`npm run verify` is typecheck, lint, coverage, build and `guard` (the tool's own `secrets` and `dead-exports`). `npm run smoke` packs, installs into an empty project, and runs `scripts/smoke/scenario.mjs` plus a consumer type-check, including a real git hook driven through plain git, husky, lefthook and pre-commit.

## Known gaps and evasions

The README Limitations section is the source of truth. In short:

**Secrets, caught:** renamed `.png` / `.map` / `.wasm` and similar when the content is text; `.ENV` and Windows path variants; zero-width, bidi and full-width characters inside a key; every GitHub token type and the other key shapes in the README; a secret that is staged after the working copy was edited or only partly added.

**Secrets, still evadable, by design:** look-alike letters from another script (for example a Cyrillic `ѕ`); base64, hex or otherwise encoded keys; a key split across concatenation, two lines or two files; UTF-16 without a BOM, or UTF-32; files over 5 MB; untracked files unless `--all` is given; a line carrying `guardrails:allow`; Git LFS files (the pointer is scanned, not the contents); `git commit --no-verify`; a hook never installed on a fresh clone; secrets in commit messages or branch names; history (this tool reads current files only; use gitleaks for that).

**Elsewhere:** `dead-exports` does not read `package.json` `exports` or follow path aliases. `--entry` typos are not validated. `audit` is npm only. `dangerousCall` is name-based. Symlink tests skip on Windows runners that refuse to create links; the policy is covered on Linux and macOS.

**Performance, last measured on Linux with Node 24:** 5,000 staged files take about 0.35 s (`--staged`) against 0.13 s for the working tree. 151 files totalling 135 MB take about 1.7 s and 411 MB peak RSS, against 1.6 s and 254 MB. Content-based reading of a PNG-heavy tree was about 1.4× the previous extension-skip path (111 ms against 77 ms on 3,000 files). Blobs over the size cap are never read; others are read in batches of at most 64 MB.

## Deferred work

### Node 22.12+ and vitest 5

Raising `engines` to `>=22.12` and moving to vitest 5 would let `npm audit` (the full tree, not just `--omit=dev`) reach 0; that work is tracked as its own pull request. `npm audit --omit=dev` is already 0 and is a required CI step, and the published package has no runtime dependencies. Node 18 and 20 are past upstream end-of-life; the project declares `>=18` until the upgrade lands.

What the upgrade has to do:

1. Set `engines.node` to `>=22.12.0` and raise `@types/node` to a 22.x line.
2. Install `vitest@5` and `@vitest/coverage-v8@5`, and let Vite resolve to a version vitest 5 accepts.
3. Change the CI matrix to Node versions the new floor supports, on Ubuntu, macOS and Windows, and drop 18 and 20.
4. Say plainly in the changelog and README that Node 18 and 20 are no longer supported.
5. Aim for `npm audit` at 0. If anything is left, document it rather than hiding it.

### Other follow-ups

None of these is started.

- Report suppressed `guardrails:allow` lines (count or list, without printing the secret).
- A config file, so flags do not have to be repeated in CI and hooks.
- SARIF output, for GitHub code scanning.
- URL-credential and basic-auth patterns (`https://user:pass@host`, `Authorization: Basic …`).
- `--entry` existence validation (a typo should exit 2, like `--src`).
- Read `package.json` `exports` and common path aliases in `dead-exports`.
- pnpm and yarn audit.
- History scanning: not built here; gitleaks is the tool for that, as the README says.
- UTF-16 without a BOM, and UTF-32: expensive and rare; only if a real miss shows up.
- This repository's `guard` script does not run `audit` or `ratchet` on itself; the README says so.
- Version bump, tag, release and npm publish, when a release is decided.

## Suggested order

1. The Node 22.12 / vitest 5 upgrade, the only item that leaves a red full-tree `npm audit`.
2. `--entry` validation, mirroring `--src`. It is small and closes a silent-pass cousin of a bug already fixed for `--src`.
3. URL and basic-auth patterns, with the same red-team and ReDoS tests as the other shapes.
4. A config file, only if repeating flags becomes painful.
5. SARIF, if code scanning is wanted.
6. `package.json` exports and path aliases, only if a real monorepo user hits the limitation; Knip remains the specialist.
