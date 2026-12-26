import { describe, expect, it } from "vitest";
import {
  assertSafeRootFlag,
  cleanParseError,
  rejectHelpTrailers,
  unexpectedVersionArgs,
  versionOnly,
} from "../src/cliParse.js";
import { capture } from "./helpers/project.js";

describe("cliParse helpers", () => {
  it("cleans parseArgs messages and recognises help and version flags", () => {
    expect(cleanParseError("Unknown option '--bogus'. To specify a positional argument starting with a '-'")).toBe(
      "Unknown option '--bogus'.",
    );
    expect(cleanParseError("Option '--root <value>' argument missing")).toBe("Option '--root <value>' argument missing.");
    expect(cleanParseError("already done.")).toBe("already done.");
    expect(versionOnly([])).toBe(false);
    expect(versionOnly(["--version"])).toBe(true);
    expect(versionOnly(["-v"])).toBe(true);
    expect(versionOnly(["--version", "--nope"])).toBe(false);
    expect(unexpectedVersionArgs(["--version", "--nope"])).toBe(true);
    expect(unexpectedVersionArgs(["secrets"])).toBe(false);
  });

  it("rejects trailing help positionals and unsafe --root values", () => {
    const captured = capture();
    expect(rejectHelpTrailers(["help"], false, captured.io, "USAGE")).toBe(false);
    expect(rejectHelpTrailers(["secrets"], true, captured.io, "USAGE")).toBe(false);
    expect(rejectHelpTrailers(["help", "extra"], false, captured.io, "USAGE")).toBe(true);
    expect(captured.err.join("")).toContain("Unexpected argument: extra");
    expect(() => {
      assertSafeRootFlag(undefined);
    }).not.toThrow();
    expect(() => {
      assertSafeRootFlag("ok");
    }).not.toThrow();
    expect(() => {
      assertSafeRootFlag("C:\\Users\\name\\repo");
    }).not.toThrow();
    expect(() => {
      assertSafeRootFlag("C:/Users/name/repo");
    }).not.toThrow();
    expect(() => {
      assertSafeRootFlag("bad\0");
    }).toThrow(/not a safe path/);
  });
});
