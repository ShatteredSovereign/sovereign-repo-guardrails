import { describe, expect, it } from "vitest";
import { describeScaling, HOSTILE_CEILING_MS, linearRatioLimit, measureScaling, SCALING_TEST_TIMEOUT_MS } from "./helpers/timing.js";
import { scanText } from "../src/index.js";
import { privateKeyBlockLines } from "../src/secrets/privateKey.js";
import { base64Text, fakePrivateKeyBlock, fakeSecrets } from "./helpers/secrets.js";

const header = (label = "RSA PRIVATE KEY"): string => ["-----BEGIN", `${label}-----`].join(" ");
const footer = (label = "RSA PRIVATE KEY"): string => ["-----END", `${label}-----`].join(" ");
const kinds = (text: string, file = "a.txt"): string[] => scanText(file, text).map((finding) => `${finding.kind}@${String(finding.line)}`);

describe("a private key is a block, not a header", () => {
  it.each([
    ["an RSA key", "RSA PRIVATE KEY"],
    ["an OpenSSH key", "OPENSSH PRIVATE KEY"],
    ["an EC key", "EC PRIVATE KEY"],
    ["a DSA key", "DSA PRIVATE KEY"],
    ["an encrypted key", "ENCRYPTED PRIVATE KEY"],
    ["a PKCS#8 key", "PRIVATE KEY"],
    ["a PGP key", "PGP PRIVATE KEY BLOCK"],
  ])("flags %s once key material follows the header", (_name, label) => {
    expect(kinds(fakePrivateKeyBlock(label))).toEqual(["private-key@1"]);
  });

  it("does not flag the header alone, in prose or in code", () => {
    expect(kinds(`The scanner looks for ${header()} followed by key material.`)).toEqual([]);
    expect(kinds(`const marker = "${header("PGP PRIVATE KEY BLOCK")}";\n`)).toEqual([]);
  });

  it("does not flag a header followed by prose, by a short body or by an empty block", () => {
    expect(kinds([header(), "This is where the key would go.", footer()].join("\n"))).toEqual([]);
    expect(kinds([header(), base64Text(63), footer()].join("\n"))).toEqual([]);
    expect(kinds([header(), footer()].join("\n"))).toEqual([]);
  });

  it("flags a body of exactly the minimum length", () => {
    expect(kinds([header(), base64Text(64), footer()].join("\n"))).toEqual(["private-key@1"]);
  });

  it("flags a block whose body is split over short lines, with CRLF line endings", () => {
    const body = base64Text(80).match(/.{1,16}/g) as string[];
    expect(kinds([header(), ...body, footer()].join("\r\n"))).toEqual(["private-key@1"]);
  });

  it("does not flag a body that contains anything but base64 between the markers", () => {
    expect(kinds([header(), base64Text(64), "see section 4 of the RFC", base64Text(64), footer()].join("\n"))).toEqual([]);
  });

  it("accepts RFC 1421 and armor header lines inside the block, and nothing else", () => {
    const withHeaders = [header(), "Proc-Type: 4,ENCRYPTED", "DEK-Info: AES-128-CBC,00112233445566778899AABBCCDDEEFF", "", base64Text(64), footer()];
    expect(kinds(withHeaders.join("\n"))).toEqual(["private-key@1"]);
    const armored = [header("PGP PRIVATE KEY BLOCK"), "Version: GnuPG v2", "", base64Text(64), "=AbCd", footer("PGP PRIVATE KEY BLOCK")];
    expect(kinds(armored.join("\n"))).toEqual(["private-key@1"]);
  });

  it("reports each block on its own header line, with the right line numbers", () => {
    const text = ["# keys", header(), "prose", "", fakePrivateKeyBlock(), "", fakePrivateKeyBlock("EC PRIVATE KEY")].join("\n");
    expect(kinds(text)).toEqual(["private-key@5", "private-key@12"]);
  });

  it("does not let a header in prose hide a real block after it, or take the blame for it", () => {
    const text = [`docs mention ${header()} here`, fakePrivateKeyBlock()].join("\n");
    expect(kinds(text)).toEqual(["private-key@2"]);
  });

  it("requires the END marker to repeat the BEGIN label, otherwise treats the key as cut off", () => {
    const mismatched = [header(), base64Text(64), footer("EC PRIVATE KEY")].join("\n");
    expect(kinds(mismatched)).toEqual([]);
  });

  it("never puts key text in a finding", () => {
    const findings = JSON.stringify(scanText("a.txt", fakePrivateKeyBlock()));
    expect(findings).not.toContain(base64Text(64));
  });
});

describe("a private key that a log line cut off, or escaped", () => {
  it("flags at least 200 base64 characters straight after a header with no END marker", () => {
    expect(kinds([header(), ...(base64Text(256).match(/.{1,64}/g) as string[])].join("\n"))).toEqual(["private-key@1"]);
  });

  it("does not flag fewer than 200", () => {
    expect(kinds([header(), ...(base64Text(199).match(/.{1,64}/g) as string[])].join("\n"))).toEqual([]);
  });

  it("stops counting at the first line that is not entirely base64", () => {
    const text = [header(), base64Text(128), `${base64Text(20)} and then prose`, base64Text(128)].join("\n");
    expect(kinds(text)).toEqual([]);
    const lead = [header(), base64Text(128), `${base64Text(100)} and then prose`].join("\n");
    expect(kinds(lead)).toEqual(["private-key@1"]);
  });

  it("stops at a line that starts with something other than base64", () => {
    expect(kinds([header(), base64Text(100), "## heading", base64Text(200)].join("\n"))).toEqual([]);
  });

  it("reads a key inside a JSON log line, where line breaks are written as \\n", () => {
    const body = base64Text(64);
    const escaped = (breaks: string): string => `{"msg":"${[header(), body, footer()].join(breaks)}"}`;
    expect(kinds(escaped("\\n"))).toEqual(["private-key@1"]);
    expect(kinds(escaped("\\r\\n"))).toEqual(["private-key@1"]);
    expect(kinds(escaped("\\\\n"))).toEqual(["private-key@1"]);
    expect(kinds(escaped("\\\\r\\\\n"))).toEqual(["private-key@1"]);
  });

  it("treats a lone escaped carriage return as a line break, and any other escape as text", () => {
    const body = base64Text(64);
    expect(kinds(`${header()}\\r${body}\\r${footer()}`)).toEqual(["private-key@1"]);
    expect(kinds(`${header()}\\r\\\\x${body}\\r${footer()}`)).toEqual([]);
    expect(kinds(`${header()}\\t${body}\\t${footer()}`)).toEqual([]);
    expect(kinds(`${header()}${base64Text(256)}\\`)).toEqual(["private-key@1"]); // A dangling backslash ends the key text.
  });
});

describe("a private key hidden by invisible or full-width characters", () => {
  it("still flags a header with a zero-width space inside it", () => {
    const hidden = fakePrivateKeyBlock().replace("PRIVATE", "PRIV\u200BATE");
    expect(kinds(hidden)).toEqual(["private-key@1"]);
  });

  it("still flags a header written in full-width letters", () => {
    const fullWidth = fakePrivateKeyBlock().replace("RSA PRIVATE KEY", "ＲＳＡ ＰＲＩＶＡＴＥ ＫＥＹ");
    expect(kinds(fullWidth)).toEqual(["private-key@1"]);
  });
});

describe("a private key waived by a comment", () => {
  it("honours both waiver forms on the header line, and a reasoned comment above it", () => {
    expect(kinds(`${header()} // guardrails:allow\n${base64Text(64)}\n${footer()}`)).toEqual([]);
    expect(kinds(`${header()} # secret-scan: allow public test key\n${base64Text(64)}\n${footer()}`)).toEqual([]);
    expect(kinds(`# secret-scan: allow public test key\n${fakePrivateKeyBlock()}`)).toEqual([]);
    expect(kinds(`# secret-scan: allow\n${fakePrivateKeyBlock()}`)).toEqual(["private-key@2"]);
  });

  it("still reports other secrets on a waived-nowhere line next to a block", () => {
    expect(kinds(`${fakeSecrets.githubToken()}\n${fakePrivateKeyBlock()}`)).toEqual(["provider-key@1", "private-key@2"]);
  });
});

describe("privateKeyBlockLines stays linear", () => {
  // Each case builds an input of `units` pieces. Linearity is checked by comparing
  // the large size with a quarter of it (see helpers/timing.ts), so a busy machine
  // does not fail the test, while quadratic growth (about 16x for 4x the input) does.
  const cases: [string, (units: number) => string, number][] = [
    ["a long run of backslashes after a header", (n): string => `${header()}${"\\".repeat(n)}`, 1_000_000],
    ["headers back to back", (n): string => `${header()}\n`.repeat(n), 150_000],
    ["headers with a short base64 body, back to back", (n): string => `${header()}${base64Text(100)}\n`.repeat(n), 40_000],
    ["escaped line breaks without end", (n): string => `${header()}${"\\\\n".repeat(n)}`, 200_000],
    ["escaped carriage returns without end", (n): string => `${header()}${"\\\\r\\".repeat(n)}`, 200_000],
    ["an END marker that is never reached", (n): string => `${header()}\n${(base64Text(63) + "\n").repeat(n)}`, 5_000],
  ];

  it.each(cases)("on a file made of %s", (_name, build, large) => {
    const smallText = build(large / 4);
    const largeText = build(large);
    const scaling = measureScaling(() => privateKeyBlockLines(smallText), () => privateKeyBlockLines(largeText));
    expect(scaling.ratio, describeScaling(scaling)).toBeLessThan(linearRatioLimit(4));
    expect(scaling.largeMs).toBeLessThan(HOSTILE_CEILING_MS);
  }, SCALING_TEST_TIMEOUT_MS);
});
