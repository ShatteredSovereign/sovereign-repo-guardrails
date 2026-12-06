/**
 * Type-level smoke test: compiled with `tsc --noEmit` against the installed
 * package's declarations. It must compile under strict consumer settings.
 */
import {
  compareToBaseline,
  ExitCode,
  findDeadExports,
  measureProject,
  run,
  scanSecrets,
  type Comparison,
  type DeadExport,
  type ExitCodeValue,
  type Output,
  type ScanResult,
} from "sovereign-repo-guardrails";

const io: Output = { out: (text) => process.stdout.write(text), err: (text) => process.stderr.write(text) };
export const code: ExitCodeValue = run(["secrets", "--json"], io);
export const ok: boolean = code === ExitCode.Ok;
export const scan: ScanResult = scanSecrets(".", { all: false });
export const dead: DeadExport[] = findDeadExports(".", { srcDirs: ["src"], entryPoints: ["src/index.ts"] });
const report = measureProject(".", { srcDirs: ["src"], maxFunctionLines: 80 });
export const comparison: Comparison = compareToBaseline(report.totals, report.totals);
