# Benchmarks

Measured end-to-end repository scan benchmarks are reproducible via `scripts/benchmark/run.mjs` and `scripts/benchmark/report.mjs`, with full pinned commit tables and raw JSON artifacts in `docs/benchmarks/2026-12-21-repo-scan/`.

## Summary (2026-12-21, Node v24.24.0)

- **Corpus:** 15 popular public AI and TypeScript repositories, pinned by commit SHA.
- **Scale:** 83,494 git-tracked text files scanned by `secrets`.
- **Total elapsed time:** 38.3 s (38,300 ms, ~2,180 files/s end-to-end including git enumeration and disk I/O).
- **Signal quality:** 347 findings before hardening reduced to 124 findings after hardening (223 false positives eliminated; 0 findings outside test, docs, and example fixture paths).

## Reproducing

```bash
node scripts/benchmark/run.mjs
node scripts/benchmark/report.mjs
```

See [`docs/benchmarks/2026-12-21-repo-scan/report.md`](./benchmarks/2026-12-21-repo-scan/report.md) for the full per-repository breakdown.
