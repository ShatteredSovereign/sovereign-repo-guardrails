/**
 * sovereign-repo-guardrails: small checks that keep a repository honest.
 *
 * @packageDocumentation
 */

export { run, USAGE } from "./runner.js";
export type { Dependencies } from "./runner.js";
export { ExitCode } from "./types.js";
export type { ExitCodeValue, Output } from "./types.js";

export { ALLOW_MARKER, isScanIncomplete, scanSecrets, scanText } from "./secrets/scan.js";
export type { IncompleteFile, IncompleteSkipReason, ScanOptions, ScanResult, SecretFinding, TextScanOptions } from "./secrets/scan.js";
export { DEFAULT_ENTROPY_THRESHOLD, shannonEntropy, hasHighEntropySecret } from "./secrets/entropy.js";
export { DEFAULT_MAX_COMMITS, validateGitRef } from "./secrets/gitScan.js";
export { compileSafeRegex, loadRulesFile, parseRulesContent } from "./secrets/rules.js";
export type { CompiledAllowlist, CompiledRuleset, CompiledSecretRule } from "./secrets/rules.js";
export type { SecretKind } from "./secrets/patterns.js";
export { SKIP_REASONS } from "./secrets/read.js";
export type { SkipReason } from "./secrets/read.js";

export { analyzeExports, findDeadExports, isTestFile } from "./deadExports/analyze.js";
export type { AnalyzeOptions, DeadExport, DeadExportCategory, FindOptions, SourceInput } from "./deadExports/analyze.js";
export { loadTsconfigPaths, parseJsonc } from "./deadExports/tsconfig.js";
export type { TsconfigPaths } from "./deadExports/tsconfig.js";

export {
  advisoriesAtOrAbove,
  auditDependencies,
  createNpmRunner,
  npmInvocation,
  parseAuditOutput,
  SEVERITIES,
} from "./audit/audit.js";
export type {
  Advisory,
  AuditEntry,
  AuditOptions,
  AuditRunner,
  FixKind,
  NpmInvocation,
  NpmRunnerOptions,
  RunnerResult,
  Severity,
} from "./audit/audit.js";

export { compareToBaseline, readBaseline, writeBaseline } from "./ratchet/baseline.js";
export type { Change, Comparison } from "./ratchet/baseline.js";
export { measureProject, measureText, RULES } from "./ratchet/measure.js";
export type { Counts, MeasureOptions, ProjectOptions, Rule, SmellReport } from "./ratchet/measure.js";

export { loadTypeScript } from "./typescript.js";
export type { TypeScriptApi } from "./typescript.js";

export { buildFeedbackReport, detectContext, feedbackUrl, redactText } from "./feedback.js";
export type {
  FeedbackContext,
  FeedbackField,
  FeedbackInput,
  FeedbackKind,
  FeedbackLink,
  FeedbackReport,
  FeedbackUrlOptions,
  RedactOptions,
} from "./feedback.js";

export {
  applyUpdate,
  classifyInstallPath,
  defaultCommandRunner,
  detectInstallMode,
  detectLocalPackageManager,
  isGlobalInstall,
  spawnTarget,
  upgradeCommandFor,
} from "./selfUpdate.js";
export type {
  ApplyUpdateOptions,
  CommandRunner,
  InstallDetectInput,
  InstallMode,
  PackageManager,
  UpdateOutcome,
} from "./selfUpdate.js";
export {
  BUILD_AGE_HINT_DAYS,
  buildAgeDays,
  buildAgeHintLine,
  isAgeHintSuppressed,
  parseIsoDateUtc,
  TOOL_RELEASE_DATE,
} from "./updateNotice.js";
export type { BuildAgeHintInput } from "./updateNotice.js";
