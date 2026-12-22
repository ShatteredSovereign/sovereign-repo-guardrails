#!/usr/bin/env node
/**
 * Checks what the composite action (action.yml) did, in CI after `uses: ./`.
 * The workflow passes the step's outcome and outputs as environment variables:
 *
 *   EXPECT=findings  the fixture holds a secret (secrets) or a regression (ratchet):
 *                    the step must fail, with exit-code 1 and a SARIF file that has results;
 *   EXPECT=pass      a clean fixture: the step must pass with exit-code 0 and an empty result list;
 *   EXPECT=reported  findings with fail-on-findings 'false': the step must pass, exit-code 1,
 *                    and still write a SARIF file with results;
 *   EXPECT=error     the check could not run: the step must fail with exit-code 2 and no SARIF file.
 *
 * EXPECT_URI, when set, is the folder every result must be located in (repo-relative).
 * SECRETS lists strings (comma-separated) that must not appear anywhere in the SARIF file.
 */
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

const { EXPECT, OUTCOME, EXIT_CODE, SARIF_FILE, WORKSPACE, SECRETS = "", EXPECT_URI = "" } = process.env;
const failures = [];
const expect = (ok, message) => ok || failures.push(message);

const wants = {
  findings: { outcome: "failure", exit: "1", results: true },
  pass: { outcome: "success", exit: "0", results: false },
  reported: { outcome: "success", exit: "1", results: true },
  error: { outcome: "failure", exit: "2", results: null },
};
const want = wants[EXPECT];
if (!want) {
  console.error(`Unknown EXPECT '${EXPECT}'`);
  process.exit(1);
}
expect(OUTCOME === want.outcome, `step outcome '${OUTCOME}', expected '${want.outcome}'`);
expect(EXIT_CODE === want.exit, `exit-code output '${EXIT_CODE}', expected '${want.exit}'`);

if (want.results === null) {
  expect(!SARIF_FILE, `sarif-file output should be empty, got '${SARIF_FILE}'`);
} else {
  expect(Boolean(SARIF_FILE), "sarif-file output is empty");
  const file = SARIF_FILE ? (isAbsolute(SARIF_FILE) ? SARIF_FILE : join(WORKSPACE ?? ".", SARIF_FILE)) : "";
  if (!file || !existsSync(file)) failures.push(`SARIF file ${file} was not written`);
  else {
    const text = readFileSync(file, "utf-8");
    const log = JSON.parse(text);
    const results = log.runs[0].results;
    expect(log.version === "2.1.0", "SARIF version is not 2.1.0");
    expect(want.results ? results.length > 0 : results.length === 0, `SARIF has ${results.length} results`);
    for (const result of results) {
      const uri = result.locations?.[0]?.physicalLocation?.artifactLocation.uri ?? "";
      expect(uri !== "" && !uri.startsWith("..") && !uri.startsWith("/") && !/^[A-Za-z]:/.test(uri), `location is not a relative path inside the root: '${uri}'`);
      if (EXPECT_URI) expect(uri === EXPECT_URI || uri.startsWith(`${EXPECT_URI}/`), `location '${uri}' is not under '${EXPECT_URI}'`);
    }
    for (const secret of SECRETS.split(",").filter(Boolean)) {
      expect(!text.includes(secret), "the SARIF file contains matched secret text");
    }
    console.log(`SARIF: ${results.length} result(s), rules ${log.runs[0].tool.driver.rules.map((rule) => rule.id).join(", ") || "none"}`);
  }
}

if (failures.length > 0) {
  console.error(`Action check FAILED (${EXPECT}):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`Action check passed (${EXPECT}).`);
