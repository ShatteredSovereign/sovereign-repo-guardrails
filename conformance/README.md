# Conformance Suite

Versioned, cross-language JSON conformance vectors for `sovereign-repo-guardrails`.

Any implementation in TypeScript, Python, Rust, or Go can run these vectors to verify parity on secret scanning, code-smell ratchet measurement, baseline comparison, npm audit JSON parsing, and dead-export analysis.

## Layout

- `manifest.json`: suite metadata (`conformanceVersion: "1.0"`) and ordered list of cases (`happy`, `edge`, `hostile`).
- `cases/<id>/input.json`: deterministic, synthetic input payload and options.
- `cases/<id>/expected.json`: canonical expected JSON output.

## Operations

- `scan_text`: joins each entry in `lineParts` with `""` and joins lines with `"\n"`, then scans the resulting text as `file`. Splitting synthetic token strings into `lineParts` keeps committed fixture files safe from repository secret scanners and push-protection rules while remaining 100% deterministic and language-agnostic.
- `measure_text`: measures code-smell counts for `source` (treated as `file`) with optional `options`.
- `compare_baseline`: compares `baseline` counts against `current` counts and returns `regressions` and `improvements`.
- `parse_audit`: parses `stdout` from `npm audit --json` (v2) into normalized `advisories`, or returns `{ error: true }` when the payload is malformed.
- `analyze_exports`: analyzes an in-memory set of `sources` with `options` and returns sorted `deadExports`.

## Canonical JSON Rules

- UTF-8 encoded, 2-space indentation, trailing newline.
- Forward-slash relative paths only; no wall-clock timestamps or machine-specific paths.
- Secret findings never include matched secret text.
