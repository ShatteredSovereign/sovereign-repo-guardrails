import { describe, expect, it } from "vitest";
import { isTestFile, scanText } from "../src/index.js";
import { isEnvFile, isPlaceholder, LINE_PATTERNS, PROVIDER_KEY_SHAPES } from "../src/secrets/patterns.js";
import { type LabelledInput, timeRegex } from "./helpers/regexBudget.js";

/**
 * ReDoS regression tests. Every regular expression the scanner runs on file
 * contents gets hostile 50,000-character inputs and must finish each one well
 * inside a time budget. A pattern with nested or overlapping quantifiers takes
 * seconds or minutes here; the patterns are timed in a worker, so even an
 * exponential one fails the test instead of hanging the suite.
 */
const SIZE = 50_000;
/** Generous for slow CI machines; a linear pattern takes about 1 ms on these inputs. */
const BUDGET_MS = 100;

/** The literal text a shape starts with, unescaped (`hooks\.slack` becomes `hooks.slack`). */
function literalPrefix(shape: string): string {
  const end = shape.search(/[[(]/);
  return (end === -1 ? shape : shape.slice(0, end)).replace(/\\(.)/g, "$1");
}

/** Inputs built around one prefix: endless key characters, endless repeats, and near-misses. */
function hostileAround(prefix: string): string[] {
  return [
    prefix + "a".repeat(SIZE),
    prefix + "a".repeat(SIZE) + "!",
    prefix.repeat(Math.ceil(SIZE / Math.max(prefix.length, 1))),
    (prefix + " ").repeat(Math.ceil(SIZE / (prefix.length + 1))),
    prefix + "-".repeat(SIZE),
    prefix + "_".repeat(SIZE),
    prefix + "A0".repeat(SIZE / 2) + "/",
  ];
}

const GENERIC = [
  "a".repeat(SIZE), // pure letter runs, the classic trigger for (a|a)*-shaped patterns
  " ".repeat(SIZE),
  "\t".repeat(SIZE),
  "=".repeat(SIZE),
  "/+".repeat(SIZE / 2),
  "a=".repeat(SIZE / 2),
  "'\"".repeat(SIZE / 2),
  "-".repeat(SIZE),
  "\u200B".repeat(SIZE),
  "ｓｋ－".repeat(SIZE / 3),
];

const PREFIXES = [
  ...PROVIDER_KEY_SHAPES.map(literalPrefix),
  "Bearer ",
  "bearer\t",
  "aws_secret_access_key",
  "aws_secret_key=",
  "aws_secret_access_key = '",
  "-----BEGIN ",
  "-----BEGIN RSA ",
  "-----BEGIN PGP PRIVATE KEY ",
];

const INPUTS: LabelledInput[] = [
  ...GENERIC.map((text, index): [string, string] => [`generic input ${String(index)}`, text]),
  ...PREFIXES.flatMap((prefix) =>
    hostileAround(prefix).map((text, index): [string, string] => [`${JSON.stringify(prefix)} variant ${String(index)}`, text]),
  ),
];

/**
 * Set when a pattern misses its budget. The end-to-end checks below run the
 * scanner on this thread, where a catastrophic pattern would hang the suite, so
 * they stop early once a pattern has already failed on its own.
 */
let patternFailed = false;

async function expectWithinBudget(pattern: RegExp): Promise<void> {
  try {
    const { worstLabel, worstMs } = await timeRegex(pattern, INPUTS);
    expect(worstMs, `${worstLabel}: ${worstMs.toFixed(1)} ms`).toBeLessThan(BUDGET_MS);
  } catch (error) {
    patternFailed = true;
    throw error;
  }
}

function timed(work: () => void): number {
  if (patternFailed) expect.fail("not run: a pattern already missed its ReDoS budget (see the failure above)");
  const started = performance.now();
  work();
  return performance.now() - started;
}

describe("ReDoS: every line pattern stays linear on hostile input", () => {
  it.each(LINE_PATTERNS.map((entry, index): [number, string, RegExp] => [index, entry.kind, entry.pattern]))(
    "line pattern %i (%s)",
    async (_index, _kind, pattern) => {
      await expect(expectWithinBudget(pattern)).resolves.toBeUndefined();
    },
  );

  it.each(PROVIDER_KEY_SHAPES.map((shape): [string] => [shape]))("provider shape %s on its own", async (shape) => {
    await expect(expectWithinBudget(new RegExp(`(?<![A-Za-z0-9])(?:${shape})`, "g"))).resolves.toBeUndefined();
  });

  it("the harness fails a catastrophic pattern instead of hanging", async () => {
    await expect(timeRegex(/^(?:a|a)*$/, [["thirty a then b", `${"a".repeat(30)}b`]], 400)).rejects.toThrow(/did not finish/);
  });
});

describe("ReDoS: the full scan, dotenv parsing and name checks stay linear", () => {
  it.each([["src/a.ts"], [".env"]])("scanText on every hostile input (%s)", (file) => {
    for (const [label, text] of INPUTS) {
      const ms = timed(() => scanText(file, text));
      expect(ms, `${label}: ${ms.toFixed(1)} ms`).toBeLessThan(BUDGET_MS);
    }
  });

  it.each([
    ["an endless name", `${"A".repeat(SIZE)}=x`],
    ["an endless run of blanks around =", `export${" ".repeat(SIZE)}API_KEY${" ".repeat(SIZE)}=${" ".repeat(SIZE)}v`],
    ["export repeated", "export ".repeat(SIZE / 7)],
    ["a placeholder-looking value that never ends", `API_KEY=${"x".repeat(SIZE)}`],
    ["quotes that never close", `API_KEY=${"'".repeat(SIZE)}`],
  ])("dotenv assignment with %s", (_label, line) => {
    const ms = timed(() => scanText(".env", line));
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it("placeholder and name checks", () => {
    const ms = timed(() => {
      isPlaceholder("K".repeat(SIZE), "x".repeat(SIZE));
      isPlaceholder("API_KEY", "your-".repeat(SIZE / 5));
      isPlaceholder("API_KEY", `https://${"a".repeat(SIZE)}`);
    });
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it("file-name checks", () => {
    const ms = timed(() => {
      isTestFile(`${"tests/".repeat(SIZE / 6)}a.ts`);
      isTestFile(`${"a".repeat(SIZE)}.test.${"t".repeat(SIZE)}`);
      isTestFile(".test".repeat(SIZE / 5));
      isEnvFile(`${".env".repeat(SIZE / 4)}${". ".repeat(SIZE / 2)}`);
    });
    expect(ms).toBeLessThan(BUDGET_MS);
  });
});
