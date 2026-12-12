import { describe, expect, it } from "vitest";
import { ALLOW_MARKER, scanSecrets, scanText } from "../src/index.js";
import { isWaived } from "../src/secrets/waivers.js";
import { fakeSecrets } from "./helpers/secrets.js";
import { makeProject, trackAll } from "./helpers/project.js";

const secret = fakeSecrets.githubToken();
const lines = (text: string): number[] => scanText("a.ts", text).map((finding) => finding.line);

describe("waivers: guardrails:allow", () => {
  it("is exported and waives the line it is on", () => {
    expect(ALLOW_MARKER).toBe("guardrails:allow");
    expect(lines(`const k = "${secret}"; // ${ALLOW_MARKER}`)).toEqual([]);
  });

  it("needs no reason, and covers only its own line", () => {
    expect(lines(`${secret} ${ALLOW_MARKER}\n${secret}`)).toEqual([2]);
  });

  it("does not waive the next line when it stands alone in a comment above (that form is for the reasoned waiver)", () => {
    expect(lines(`// ${ALLOW_MARKER}\n${secret}`)).toEqual([2]);
  });
});

describe("waivers: secret-scan: allow <reason>", () => {
  it.each([
    ["a trailing // comment", `const k = "${secret}"; // secret-scan: allow fixture for the parser test`],
    ["a trailing # comment", `token = "${secret}"  # secret-scan: allow fixture`],
    ["no space after the colon", `${secret} secret-scan:allow fixture`],
    ["several spaces and a tab", `${secret} secret-scan:   allow\t\tfixture`],
  ])("waives the line it is on: %s", (_label, text) => {
    expect(lines(text)).toEqual([]);
  });

  it.each([
    ["a bare waiver", `${secret} // secret-scan: allow`],
    ["a waiver followed only by blanks", `${secret} // secret-scan: allow    `],
    ["a longer word that starts with allow", `${secret} // secret-scan: allowed fixture`],
    ["a different tool name", `${secret} // other-scan: allow fixture`],
  ])("does not waive without a reason: %s", (_label, text) => {
    expect(lines(text)).toEqual([1]);
  });

  it.each([
    ["//", "// secret-scan: allow fixture key"],
    ["#", "# secret-scan: allow fixture key"],
    ["/*", "/* secret-scan: allow fixture key */"],
    ["/**", "/** secret-scan: allow fixture key */"],
    ["a block-comment continuation line", " * secret-scan: allow fixture key"],
    ["an indented comment", "    // secret-scan: allow fixture key"],
  ])("waives the next line from a comment line above: %s", (_label, comment) => {
    expect(lines(`${comment}\n${secret}`)).toEqual([]);
  });

  it("covers exactly one line below, not two", () => {
    expect(lines(`// secret-scan: allow fixture\n${secret}\n${secret}`)).toEqual([3]);
  });

  it("does not let a trailing waiver on a code line waive the line after it", () => {
    expect(lines(`const a = 1; // secret-scan: allow fixture\n${secret}`)).toEqual([2]);
  });

  it("does not waive from a comment line above that has no reason", () => {
    expect(lines(`// secret-scan: allow\n${secret}`)).toEqual([2]);
  });

  it("does not waive from a line above that only mentions the phrase in code", () => {
    expect(lines(`const phrase = "secret-scan: allow fixture";\n${secret}`)).toEqual([2]);
  });

  it("waives every kind on the line, in a dotenv file too", () => {
    const text = `API_TOKEN=${secret.replace("ghp_", "real")} # secret-scan: allow fixture\n`;
    expect(scanText(".env", text)).toEqual([]);
    expect(scanText(".env", text.replace(" # secret-scan: allow fixture", ""))).toHaveLength(1);
  });
});

describe("waivers: isWaived", () => {
  it("is false for a missing line and for the first line with nothing above", () => {
    expect(isWaived([], 0)).toBe(false);
    expect(isWaived(["x"], 0)).toBe(false);
  });
});

describe("waivers: end to end through scanSecrets", () => {
  it("reports an unwaived secret and skips both waived ones in the same file", () => {
    const text = [`a = "${secret}"`, `b = "${secret}" // guardrails:allow`, "// secret-scan: allow public fixture", `c = "${secret}"`].join("\n");
    const root = makeProject({ "src/a.ts": text });
    trackAll(root);
    expect(scanSecrets(root).findings).toEqual([{ file: "src/a.ts", line: 1, kind: "provider-key" }]);
  });
});

describe("waivers: cost stays linear", () => {
  const timed = (text: string): number => {
    const started = performance.now();
    scanText("a.ts", `${secret} ${text}`);
    scanText("a.ts", `${text}\n${secret}`);
    return performance.now() - started;
  };

  it.each([
    ["the phrase then endless blanks", `secret-scan:${" ".repeat(500_000)}`],
    ["the phrase, allow, then endless blanks", `secret-scan: allow${" ".repeat(500_000)}`],
    ["the phrase repeated", "secret-scan: ".repeat(40_000)],
    ["a comment opener then endless blanks", `//${" ".repeat(500_000)}`],
    ["endless comment openers", "/**".repeat(100_000)],
    ["endless blanks before the comment", `${" ".repeat(500_000)}// secret-scan: allow`],
  ])("on %s", (_label, text) => {
    expect(timed(text)).toBeLessThan(1000);
  });
});
