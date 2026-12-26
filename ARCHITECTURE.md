# Architecture

`sovereign-repo-guardrails` is organized into focused, dependency-directed modules with zero runtime dependencies outside Node.js built-ins (and optional peer `typescript` for AST-based checks).

## Layers

1. **Public Library Entrypoint (`src/index.ts`)** — Re-exports the programmatic API for secret scanning, dead-export analysis, dependency auditing, smell ratcheting, SARIF output, feedback redaction, and the command runner.
2. **Core Analyzers**
   - `src/secrets/` (`patterns.ts`, `privateKey.ts`, `read.ts`, `scan.ts`): Linear-time, ReDoS-tested secret scanner with reasoned waivers and symlink-safe file reading.
   - `src/deadExports/` (`analyze.ts`, `declarations.ts`, `facts.ts`, `moduleUse.ts`, `references.ts`, `resolve.ts`, `scope.ts`): TypeScript AST-based dead-export detector with re-export barrel resolution.
   - `src/audit/audit.ts`: Bounded `npm audit --json` wrapper and advisory parser.
   - `src/ratchet/` (`baseline.ts`, `measure.ts`): Structural smell ratchet and baseline comparison.
   - `src/sarif.ts`: SARIF 2.1.0 formatter for GitHub Code Scanning.
   - `src/files.ts`, `src/gitIndex.ts`, `src/sourceDirs.ts`, `src/typescript.ts`, `src/types.ts`: Bounded file discovery, staged-index reader, and shared types.
   - `src/paths.ts`, `src/jsonSafe.ts`, `src/boundedRead.ts`: Hostile-path checks, fail-closed JSON parsing, and bounded regular-file reads.
   - `src/feedbackRedact.ts`, `src/feedback.ts`, `src/checkUpdate.ts`: Pure secret redaction, feedback report builder, and manual registry update checker.
3. **Runner & CLI Shell**
   - `src/runner.ts`, `src/cliParse.ts`, `src/starLinks.ts`: Programmatic CLI command dispatch, fail-closed argument helpers, and injectable I/O.
   - `src/bin.ts`, `src/feedbackCli.ts`, `src/feedbackSystem.ts`: Process-boundary entrypoint and interactive terminal/browser helpers.

## Invariants

- Core library modules never call `process.exit` or read ambient `process.env`.
- All subprocesses (`git`, `npm`, `gh`) and network requests (`fetch`) enforce explicit timeouts and buffer caps.
- Symlinks are never followed during repository walks.
