/**
 * sovereign-repo-guardrails: small checks that keep a repository honest.
 *
 * @packageDocumentation
 */
export { run, USAGE } from "./runner.js";
export { ExitCode } from "./types.js";
export { scanSecrets, scanText } from "./secrets/scan.js";
export { ALLOW_MARKER } from "./secrets/scan.js";
export { SKIP_REASONS } from "./secrets/read.js";
export { analyzeExports, findDeadExports, isTestFile } from "./deadExports/analyze.js";
export { advisoriesAtOrAbove, auditDependencies, createNpmRunner, npmInvocation, parseAuditOutput, SEVERITIES, } from "./audit/audit.js";
export { compareToBaseline, readBaseline, writeBaseline } from "./ratchet/baseline.js";
export { measureProject, measureText, RULES } from "./ratchet/measure.js";
export { loadTypeScript } from "./typescript.js";
export { buildFeedbackReport, detectContext, feedbackUrl, redactText } from "./feedback.js";
export { applyUpdate, classifyInstallPath, defaultCommandRunner, detectInstallMode, detectLocalPackageManager, isGlobalInstall, spawnTarget, upgradeCommandFor, } from "./selfUpdate.js";
export { BUILD_AGE_HINT_DAYS, buildAgeDays, buildAgeHintLine, isAgeHintSuppressed, parseIsoDateUtc, TOOL_RELEASE_DATE, } from "./updateNotice.js";
