/**
 * sovereign-repo-guardrails: small checks that keep a repository honest.
 *
 * @packageDocumentation
 */
export { run, USAGE } from "./cli.js";
export { ExitCode } from "./types.js";
export { scanSecrets, scanText } from "./secrets/scan.js";
export { ALLOW_MARKER } from "./secrets/waivers.js";
export { SKIP_REASONS } from "./secrets/read.js";
export { analyzeExports, findDeadExports, isTestFile } from "./deadExports/analyze.js";
export { advisoriesAtOrAbove, auditDependencies, createNpmRunner, npmInvocation, parseAuditOutput, SEVERITIES, } from "./audit/audit.js";
export { compareToBaseline, readBaseline, writeBaseline } from "./ratchet/baseline.js";
export { measureProject, measureText, RULES } from "./ratchet/measure.js";
export { loadTypeScript } from "./typescript.js";
export { buildFeedbackReport, detectContext, feedbackUrl, redactText } from "./feedback.js";
