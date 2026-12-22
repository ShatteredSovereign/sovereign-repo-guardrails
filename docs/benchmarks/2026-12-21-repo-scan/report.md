# sovereign-repo-guardrails on 15 popular public AI and TypeScript repositories
Run on December 21, 2026 (America/Chicago) with Node v24.24.0. Every number below is computed from the two results files next to this report (`before-results.json` and `results.json`) by `scripts/benchmark/report.mjs`. Nothing is estimated.

## Headline
- Repositories: **15**, each pinned to the commit scanned (table below). 83,494 git-tracked text files scanned by `secrets` in 38.3 s in total.
- **Before** (v0.2.1 at 1b2f884, the build on `main` that day): **347 secret findings**, 4 of them outside test, docs and example paths by my path filter.
- **After** the fixes in this PR: **124 findings**, 0 outside those paths. 223 findings were false positives the scanner no longer reports; 124 are unchanged.
- I read the source line behind every finding that remains and behind the 4 that sat outside test and docs paths before the fix. I found **no live-looking production credential** in any of the 15 repositories. What is left is shape-valid fixtures: AWS's published example key, fake keys with a readable word in them, and sample defaults in `.env.example` files.
- A secret scanner should be quiet when nothing is wrong. The old build raised 347 findings on repositories where a careful read found no real credential. That is the bug this run found, and it is fixed here with unit tests.

## Targets and secret findings
| Repository | Commit | Files scanned | Before | After | Before outside test/docs paths | After outside test/docs paths |
| --- | --- | --- | --- | --- | --- | --- |
| [vercel/ai](https://github.com/vercel/ai/tree/c3e7b1f5833d72e39493e5acd38c077b9a153af2) | `c3e7b1f` | 11,308 | 23 | 3 | 1 | 0 |
| [langchain-ai/langchainjs](https://github.com/langchain-ai/langchainjs/tree/892c45f03ec06735b96de80432bd62eebef43435) | `892c45f` | 2,782 | 39 | 1 | 0 | 0 |
| [openai/openai-node](https://github.com/openai/openai-node/tree/2e91126c0ce6dfd7b27e6b3d9832fbbfc79f1b3b) | `2e91126` | 1,421 | 58 | 8 | 0 | 0 |
| [anthropics/anthropic-sdk-typescript](https://github.com/anthropics/anthropic-sdk-typescript/tree/56c4595c20485ef3533ff79cbf2e24b30984a6c1) | `56c4595` | 1,205 | 4 | 3 | 0 | 0 |
| [modelcontextprotocol/typescript-sdk](https://github.com/modelcontextprotocol/typescript-sdk/tree/be37b5cdb5842d3ba256162956489f1fdc06ab3a) | `be37b5c` | 1,395 | 3 | 0 | 0 | 0 |
| [openai/openai-agents-js](https://github.com/openai/openai-agents-js/tree/7b77677e246236b012d8d9af890b46533f7ba7e9) | `7b77677` | 1,708 | 1 | 0 | 0 | 0 |
| [google-gemini/gemini-cli](https://github.com/google-gemini/gemini-cli/tree/153967b395520a79fb9c1839eaa47c0fb73764c0) | `153967b` | 3,055 | 24 | 1 | 0 | 0 |
| [cline/cline](https://github.com/cline/cline/tree/9989d14323e87ca176c90916100e9437751b9129) | `9989d14` | 4,387 | 26 | 22 | 0 | 0 |
| [continuedev/continue](https://github.com/continuedev/continue/tree/5522c6f44ca0ac3528b37244818fbfa39b5af470) | `5522c6f` | 2,747 | 4 | 2 | 1 | 0 |
| [mastra-ai/mastra](https://github.com/mastra-ai/mastra/tree/2429bb9935ba6c097065aee8ef4e6ba3d37d4388) | `2429bb9` | 28,673 | 61 | 29 | 0 | 0 |
| [colinhacks/zod](https://github.com/colinhacks/zod/tree/a68a1aee7b3b4c189bac19680dd6f0a1ac9e9e9f) | `a68a1ae` | 696 | 0 | 0 | 0 | 0 |
| [trpc/trpc](https://github.com/trpc/trpc/tree/cc244082da130563811707d8d3bd0bbfef1c99dd) | `cc24408` | 1,903 | 2 | 1 | 0 | 0 |
| [langgenius/dify](https://github.com/langgenius/dify/tree/63fae5a9c27295245d3bcddfae478d5964ee3d7b) | `63fae5a` | 19,590 | 101 | 54 | 1 | 0 |
| [microsoft/autogen](https://github.com/microsoft/autogen/tree/8390985108cb1e3881f5f7297765758d8ad2540c) | `8390985` | 1,831 | 1 | 0 | 1 | 0 |
| [huggingface/transformers.js](https://github.com/huggingface/transformers.js/tree/26ad3dd0b2da6736402454805e665d1c7b6af87a) | `26ad3dd` | 793 | 0 | 0 | 0 | 0 |
Total: 347 before, 124 after.

## By kind
| Kind | Before | After |
| --- | --- | --- |
| provider-key | 113 | 58 |
| bearer-token | 116 | 14 |
| env-assignment | 115 | 49 |
| private-key | 3 | 3 |

## Before and after: what the fixes remove
I read the first run's findings and found three false-positive classes. The fix for each is in `src/secrets/patterns.ts`, with unit tests that also pin down what is still flagged.
| Why the finding is gone | Findings removed |
| --- | --- |
| token written as lowercase words | 133 |
| dotenv placeholder value | 39 |
| dotenv name that describes a secret (`*_TYPE`, `*_MINUTES`, `*_ID`) | 27 |
| key shape filled with one repeated character | 24 |
Examples, all read from the source at the pinned commits:
- `Authorization: Bearer expired-access-token` in a test of modelcontextprotocol/typescript-sdk, and `Bearer synthetic-parent-key` in openai/openai-agents-js. Lowercase words are not a key.
- `ghp_` followed by a run of x in google-gemini/gemini-cli `environmentSanitization.test.ts`. A run of one character is a placeholder.
- `ACCESS_TOKEN_EXPIRE_MINUTES=60`, `KEY_PROVIDER_TYPE=local` and `GITLAB_ACCESS_TOKEN_TYPE=personal` in langgenius/dify and mastra-ai/mastra. The README says the rule is for names such as `*_KEY` and `*_TOKEN`, but the code matched the word anywhere in the name.
What did not change on purpose: AWS's published example access key id (the one whose body ends in EXAMPLE) is still flagged, because this tool's own README demo shows it blocking a commit, and a real key can hide among fixtures that look like it. A `.env.example` value that looks real is still flagged, because committed templates are where real keys leak.

## Dead exports
Run only where the public entry points are knowable from `package.json`. Packages that expose every file (a `"./*"` export, as openai-node and anthropic-sdk-typescript do) or that are used by sibling packages through their package names cannot be judged this way, so they are not included. The result is the same before and after; the fixes do not touch this command.
| Repository | Entry files | unused | tests-only | own-file-only | Time |
| --- | --- | --- | --- | --- | --- |
| colinhacks/zod | 74 | 15 | 1 | 9 | 1.3 s |
| huggingface/transformers.js | 1 | 0 | 7 | 1 | 1.3 s |

Checked by hand: in colinhacks/zod, 15 of the unused exports are interfaces in `packages/zod/src/v4/core/zsf.ts`. A search of the package for `zsf` and `ZSF` finds no import of that file, so the finding is correct: the file is not wired in. The `own-file-only` and `tests-only` rows are exports that something in the same file, or only a test file, uses, which is what those labels mean.

## Ratchet counts
These are baselines, not verdicts: `ratchet` fails only when a count rises between runs. The source directories are every `src` folder that sits next to a `package.json` and holds TypeScript or JavaScript, outside examples, templates, docs and tests (`packageSources` in `run.mjs`). Repositories with no such folder are left out.
| Repository | src dirs | emptyCatch | requireInFunction | longFunction (>100 lines) | dangerousCall |
| --- | --- | --- | --- | --- | --- |
| vercel/ai | 96 | 155 | 3 | 3,415 | 32 |
| langchain-ai/langchainjs | 51 | 32 | 0 | 800 | 7 |
| openai/openai-node | 2 | 33 | 2 | 59 | 2 |
| anthropics/anthropic-sdk-typescript | 6 | 16 | 0 | 18 | 3 |
| modelcontextprotocol/typescript-sdk | 10 | 38 | 0 | 50 | 3 |
| openai/openai-agents-js | 12 | 50 | 0 | 168 | 8 |
| google-gemini/gemini-cli | 9 | 289 | 5 | 2,158 | 79 |
| cline/cline | 12 | 308 | 16 | 1,243 | 122 |
| continuedev/continue | 13 | 45 | 3 | 447 | 63 |
| mastra-ai/mastra | 205 | 1,243 | 25 | 9,574 | 472 |
| colinhacks/zod | 3 | 30 | 0 | 119 | 1 |
| trpc/trpc | 10 | 14 | 1 | 110 | 2 |
| langgenius/dify | 9 | 9 | 0 | 128 | 2 |
| microsoft/autogen | 1 | 2 | 1 | 77 | 0 |
| huggingface/transformers.js | 2 | 9 | 0 | 29 | 0 |

## Dependency audit (changes every day)
Only repositories with a committed `package-lock.json` (pnpm and yarn lockfiles are not read by `audit`). The counts are advisories as npm reported them on the run date, summed over every lockfile in the repository, including example and ecosystem-test folders. Treat them as a snapshot, not a ranking.
| Repository | Lockfiles | critical | high | moderate | low | Time |
| --- | --- | --- | --- | --- | --- | --- |
| openai/openai-node | 12 | 12 | 45 | 24 | 0 | 7.6 s |
| anthropics/anthropic-sdk-typescript | 20 | 13 | 23 | 10 | 0 | 9.9 s |
| google-gemini/gemini-cli | 3 | 13 | 37 | 33 | 5 | 4.9 s |
| cline/cline | 4 | 6 | 36 | 10 | 6 | 3.8 s |
| continuedev/continue | 18 | 81 | 349 | 350 | 43 | 30.2 s |
| mastra-ai/mastra | 10 | 0 | 4 | 1 | 2 | 5.4 s |

## Speed
The largest repository, mastra-ai/mastra, is 28,673 scanned files and took 14.9 s for `secrets` on this box. All 15 together took 38.3 s. `ratchet` and `dead-exports` need the TypeScript compiler and take longer; their times are in `results.json`.

## Method
- Scanned with `sovereign-repo-guardrails` 0.2.1 (after: commit de39511; before: commit 1b2f884). Each target was fetched at the exact commit in the table with `git fetch --depth 1`.
- `secrets` ran with `--json` on git-tracked files, the default. The tool never prints matched text, so this report contains file, line and kind only.
- 'Outside test/docs paths' is my own path filter, the `NON_PRODUCTION` pattern in `run.mjs`. It is crude (it missed `.test-d.ts` and `_test.go` files, which is why 4 findings sat outside it before the fix), so I did not rely on it: I read each of those lines.
- I did not test any matched value against a provider, and I do not claim a remaining value is dead. Sample defaults in `.env.example` files and one Google-shaped key in a copy of an OWASP guide (mastra-ai/mastra `WSTG-INFO-05.md`) are published text; I treated them as published examples and did not try them.
- Static pattern matching misses secrets with no known shape and cannot tell a fixture from a credential. See the README's Limitations section.

## Reproduce
```sh
git clone https://github.com/ShatteredSovereign/sovereign-repo-guardrails && cd sovereign-repo-guardrails
npm ci && npm run build
node scripts/benchmark/run.mjs --cli dist/bin.js --audit --work /tmp/guardrails-targets --out results.json
# the old build, for the before column
git worktree add ../guardrails-before 1b2f884 && (cd ../guardrails-before && npm ci && npm run build)
node scripts/benchmark/run.mjs --cli ../guardrails-before/dist/bin.js --work /tmp/guardrails-targets --out before-results.json
node scripts/benchmark/report.mjs --before before-results.json --after results.json --work /tmp/guardrails-targets > report.md
```
The first run clones each target to its pinned commit under `--work`. The dependency audit needs network access and its numbers will differ on a later day.
