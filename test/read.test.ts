import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { scanSecrets } from "../src/index.js";
import { decodeText, readScannable } from "../src/secrets/read.js";
import { makeProject } from "./helpers/project.js";
import { fakeSecrets } from "./helpers/secrets.js";

const utf16le = (text: string, bom = true): Buffer => Buffer.concat([bom ? Buffer.from([0xff, 0xfe]) : Buffer.alloc(0), Buffer.from(text, "utf16le")]);
const utf16be = (text: string): Buffer => Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text, "utf16le").swap16()]);

describe("decodeText", () => {
  it("decodes UTF-8, and drops a leading byte-order mark", () => {
    expect(decodeText(Buffer.from("héllo\n"))).toBe("héllo\n");
    expect(decodeText(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("A=1")]))).toBe("A=1");
  });

  it("decodes UTF-16 in both byte orders when a byte-order mark says which", () => {
    expect(decodeText(utf16le("KEY=abc\r\n"))).toBe("KEY=abc\r\n");
    expect(decodeText(utf16be("KEY=abc\r\n"))).toBe("KEY=abc\r\n");
    expect(decodeText(utf16le("ok"))).toBe("ok");
  });

  it("ignores a stray last byte in UTF-16 rather than failing", () => {
    expect(decodeText(Buffer.concat([utf16le("ab"), Buffer.from([0x41])]))).toBe("ab");
  });

  it("treats a NUL in the first 8 KB as binary, and UTF-16 without a mark as binary", () => {
    expect(decodeText(Buffer.from([1, 2, 0, 3]))).toBeNull();
    expect(decodeText(utf16le("KEY=abc", false))).toBeNull();
  });

  it("looks only at the start, so a NUL far into a long text file does not make it binary", () => {
    expect(decodeText(Buffer.concat([Buffer.from("a".repeat(9000)), Buffer.from([0])]))).not.toBeNull();
  });

  it("returns an empty string for an empty file", () => {
    expect(decodeText(Buffer.alloc(0))).toBe("");
  });
});

describe("what the file name no longer decides", () => {
  const key = fakeSecrets.anthropic();

  it.each([["logo.png"], ["bundle.js.map"], ["report.pdf"], ["module.wasm"], ["fonts.woff2"], ["archive.zip"]])("scans %s when its contents are text", (name) => {
    const root = makeProject({ [name]: `{"k":"${key}"}\n` });
    expect(scanSecrets(root).findings).toEqual([{ file: name, line: 1, kind: "provider-key" }]);
  });

  it("scans a source map, where original source and keys are often embedded", () => {
    const map = JSON.stringify({ version: 3, sources: ["a.ts"], sourcesContent: [`export const k = "${key}";`] });
    expect(scanSecrets(makeProject({ "a.js.map": map })).findings).toHaveLength(1);
  });

  it("reads a UTF-16 .env as PowerShell writes it, and a UTF-8 .env that starts with a byte-order mark", () => {
    const root = makeProject({});
    writeFileSync(path.join(root, ".env"), utf16le("API_KEY=a1B2c3D4e5F6g7H8\r\n"));
    writeFileSync(path.join(root, ".env.local"), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("API_KEY=a1B2c3D4e5F6g7H8\n")]));
    expect(scanSecrets(root).findings.map((finding) => `${finding.file}:${String(finding.line)}:${finding.kind}`)).toEqual([
      ".env:1:env-assignment",
      ".env.local:1:env-assignment",
    ]);
  });

  it("still skips real binary content whatever the name", () => {
    const root = makeProject({});
    writeFileSync(path.join(root, "data.txt"), Buffer.concat([Buffer.from([0, 1, 2, 3]), Buffer.from(key)]));
    expect(scanSecrets(root)).toMatchObject({ findings: [], filesScanned: 0, skippedByReason: { binary: 1 } });
  });
});

describe("readScannable", () => {
  it("reports an unreadable path rather than throwing", () => {
    expect(readScannable(path.join(makeProject({}), "missing"), 100)).toEqual({ skipped: "unreadable" });
  });
});
