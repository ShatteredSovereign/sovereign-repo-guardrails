/**
 * sovereign-repo-guardrails: small checks that keep a repository honest.
 *
 * @packageDocumentation
 */
export { run, USAGE } from "./runner.js";
export { ExitCode } from "./types.js";
export { ALLOW_MARKER, isScanIncomplete, scanSecrets, scanText } from "./secrets/scan.js";
export { DEFAULT_ENTROPY_THRESHOLD, shannonEntropy, hasHighEntropySecret } from "./secrets/entropy.js";
export { DEFAULT_MAX_COMMITS, validateGitRef } from "./secrets/gitScan.js";
export { compileSafeRegex, loadRulesFile, parseRulesContent } from "./secrets/rules.js";
export { SKIP_REASONS } from "./secrets/read.js";
export { analyzeExports, findDeadExports, isTestFile } from "./deadExports/analyze.js";
export { loadTsconfigPaths, parseJsonc } from "./deadExports/tsconfig.js";
export { advisoriesAtOrAbove, auditDependencies, createNpmRunner, npmInvocation, parseAuditOutput, SEVERITIES, } from "./audit/audit.js";
export { compareToBaseline, readBaseline, writeBaseline } from "./ratchet/baseline.js";
export { measureProject, measureText, RULES } from "./ratchet/measure.js";
export { loadTypeScript } from "./typescript.js";
export { buildFeedbackReport, detectContext, feedbackUrl, redactText } from "./feedback.js";
export { applyUpdate, classifyInstallPath, defaultCommandRunner, detectInstallMode, detectLocalPackageManager, isGlobalInstall, spawnTarget, upgradeCommandFor, } from "./selfUpdate.js";
export { BUILD_AGE_HINT_DAYS, buildAgeDays, buildAgeHintLine, isAgeHintSuppressed, parseIsoDateUtc, TOOL_RELEASE_DATE, } from "./updateNotice.js";
