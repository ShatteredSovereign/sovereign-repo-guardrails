# Roadmap

A working note for the next change, not a product promise. The package is at version `0.2.2`, published on npm; the [v0.2.2 GitHub Release](https://github.com/ShatteredSovereign/sovereign-repo-guardrails/releases/tag/v0.2.2) is tagged on the commit that shipped it. Version 0.2.1 was published to npm on 2026-12-21, and 0.2.0 was never published on its own; the changelog headings for 0.2.1, 0.2.0 and 0.1.0 now carry the dates they were released.

## Architecture

Zero-runtime-dependency TypeScript ESM CLI and library. Four commands, all of which exit `0` (ok), `1` (findings) or `2` (could not run):

| Command | What it checks |
| --- | --- |
| `secrets` | Pattern-shaped credentials in git-tracked files and untracked files that are not gitignored, every file (`--all`), or the index (`--staged`). Findings never include the matched text. |
| `dead-exports` | Unused, tests-only, own-file-only and command-only exports, via the TypeScript compiler API. Re-export barrels, named and `export *`, are followed name by name. Names resolve through lexical scopes, so shadowing locals and namespace reads (`ns.a`, `const { a } = ns`) are exact. |
| `audit` | A summary of `npm audit --json` for every lockfile, with a `--fail-on` threshold. |
| `ratchet` | Smell counts that may fall but must not rise, against a committed baseline. |

Analysis stays pure (`scanText`, `analyzeExports`, `measureText`, `parseAuditOutput`, `compareToBaseline`). File, git and process access lives at the edges. `run(argv, io)` is injectable. Coverage is held at 100%. ESLint caps complexity at 12 and function length at 60. TypeScript 5 or 6 is an optional peer (`>=5 <7`); TypeScript 7 is skipped because it has no compiler API.

Supported Node versions are 22.12 and newer, tested on 22 and 24 on Ubuntu, macOS and Windows. Module layout is in [CONTRIBUTING.md](../CONTRIBUTING.md).

`npm run verify` is typecheck, lint, coverage, build and `guard` (the tool's own `secrets` and `dead-exports`). `npm run smoke` packs, installs into an empty project, and runs `scripts/smoke/scenario.mjs` plus a consumer type-check, including a real git hook driven through plain git, husky, lefthook and pre-commit.

## Known gaps and evasions

The README Limitations section is the source of truth. In short:

**Secrets, caught:** renamed `.png` / `.map` / `.wasm` and similar when the content is text; `.ENV` and Windows path variants; zero-width, bidi and full-width characters inside a key; every GitHub token type and the other key shapes in the README; a secret that is staged after the working copy was edited or only partly added.

**Secrets, still evadable, by design:** look-alike letters from another script (for example a Cyrillic `ѕ`); base64, hex or otherwise encoded keys; a key split across concatenation, two lines or two files; UTF-16 without a BOM, or UTF-32; files over 5 MB; gitignored files unless `--all` is given; a line carrying `guardrails:allow` or a reasoned `secret-scan: allow …`; a private key whose body is under 64 characters (200 when cut off) or interrupted by prose; Git LFS files (the pointer is scanned, not the contents); `git commit --no-verify`; a hook never installed on a fresh clone; secrets in commit messages or branch names; history beyond what `--history` covers (bounded by `--max-commits`, and only commits reachable from `HEAD`; use gitleaks for full history).

**Elsewhere:** `dead-exports` does not read `package.json` `exports`; it resolves `tsconfig.json` `paths` aliases but not workspace package names. An exported `namespace` and an `export import x = require()` are not examined as exports, and the members declared inside a namespace are reported under their own names. `--entry` typos are not validated. `audit` is npm only. `dangerousCall` is name-based. Symlink tests skip on Windows runners that refuse to create links; the policy is covered on Linux and macOS.

**Performance, last measured on Linux with Node 24:** 5,000 staged files take about 0.35 s (`--staged`) against 0.13 s for the working tree. 151 files totalling 135 MB take about 1.7 s and 411 MB peak RSS, against 1.6 s and 254 MB. Content-based reading of a PNG-heavy tree was about 1.4× the previous extension-skip path (111 ms against 77 ms on 3,000 files). Blobs over the size cap are never read; others are read in batches of at most 64 MB.

## Deferred work

### Other follow-ups

None of these is started.

- Report suppressed `guardrails:allow` lines (count or list, without printing the secret).
- A config file, so flags do not have to be repeated in CI and hooks.
- SARIF output for `dead-exports` and `audit` (`secrets` and `ratchet` have `--format sarif`).
- A published pre-commit hook revision: `.pre-commit-hooks.yaml` ships from the next release on.
- URL-credential and basic-auth patterns (`https://user:pass@host`, `Authorization: Basic …`).
- `--entry` existence validation (a typo should exit 2, like `--src`).
- Read `package.json` `exports` and common path aliases in `dead-exports`.
- pnpm and yarn audit.
- History scanning: not built here; gitleaks is the tool for that, as the README says.
- UTF-16 without a BOM, and UTF-32: expensive and rare; only if a real miss shows up.
- This repository's `guard` script does not run `audit` or `ratchet` on itself; the README says so.
- Version bump, tag, release and npm publish of the next version, when a release is decided.

## Suggested order

1. `--entry` validation, mirroring `--src`. It is small and closes a silent-pass cousin of a bug already fixed for `--src`.
2. URL and basic-auth patterns, with the same red-team and ReDoS tests as the other shapes.
3. A config file, only if repeating flags becomes painful.
4. SARIF for `dead-exports` and `audit`, if wanted.
5. `package.json` exports and path aliases, only if a real monorepo user hits the limitation; Knip remains the specialist.
