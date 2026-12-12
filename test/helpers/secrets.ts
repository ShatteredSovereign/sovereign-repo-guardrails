/**
 * Secret-shaped strings for tests. They are assembled at run time so that no
 * secret-shaped literal exists in the repository, which keeps the project's own
 * scan clean. None of them is a real credential.
 */
const filler = (length: number): string => "a1B2".repeat(Math.ceil(length / 4)).slice(0, length);

/** Base64-alphabet text of exactly `length` characters. Not a key. */
export const base64Text = (length: number): string => "a1B2/+Zz".repeat(Math.ceil(length / 8)).slice(0, length);

/**
 * A private-key block: header, `bodyLines` lines of 64 base64 characters, END marker. The markers are
 * assembled at run time and the body is filler, so no real or secret-shaped key exists in the repository.
 *
 * @param label - What follows `BEGIN `, such as `RSA PRIVATE KEY` or `PGP PRIVATE KEY BLOCK`.
 * @param bodyLines - How many 64-character lines to put between the markers.
 */
export function fakePrivateKeyBlock(label = "RSA PRIVATE KEY", bodyLines = 4): string {
  const marker = (word: string): string => ["-----" + word, label + "-----"].join(" ");
  return [marker("BEGIN"), ...Array.from({ length: bodyLines }, () => base64Text(64)), marker("END")].join("\n");
}

export const fakeSecrets = {
  anthropic: (): string => `sk-ant-${filler(30)}`,
  openaiProject: (): string => `sk-proj-${filler(30)}`,
  openaiLegacy: (): string => `sk-${filler(40)}`,
  xai: (): string => `xai-${filler(30)}`,
  githubToken: (): string => `ghp_${filler(30)}`,
  githubFineGrained: (): string => `github_pat_${filler(30)}`,
  google: (): string => `AIza${filler(35)}`,
  aws: (): string => `AKIA${"ABCD".repeat(4)}`,
  slack: (): string => `xoxb-${filler(20)}`,
  githubOauth: (): string => `gho_${filler(30)}`,
  githubServer: (): string => `ghs_${filler(30)}`,
  githubRefresh: (): string => `ghr_${filler(30)}`,
  gitlab: (): string => `glpat-${filler(20)}`,
  openaiServiceAccount: (): string => `sk-svcacct-${filler(30)}`,
  stripeLive: (): string => `sk_live_${filler(30)}`,
  stripeRestricted: (): string => `rk_live_${filler(30)}`,
  npmToken: (): string => `npm_${filler(36)}`,
  huggingFace: (): string => `hf_${filler(36)}`,
  sendgrid: (): string => `SG.${filler(22)}.${filler(43)}`,
  pypi: (): string => `pypi-AgEIcHlwaS5vcmc${filler(60)}`,
  digitalOcean: (): string => `dop_v1_${"0123abcd".repeat(8)}`,
  slackWebhook: (): string => `https://hooks.slack.com/services/TABC12345/BDEF67890/${filler(24)}`,
  awsSecretAssignment: (): string => `aws_secret_access_key = ${filler(40)}`,
  pgpBlock: (): string => fakePrivateKeyBlock("PGP PRIVATE KEY BLOCK"),
  pgpHeader: (): string => ["-----BEGIN", "PGP", "PRIVATE", "KEY", "BLOCK-----"].join(" "),
  bearer: (): string => `Bearer ${filler(30)}`,
  privateKeyHeader: (): string => ["-----BEGIN", "RSA", "PRIVATE", "KEY-----"].join(" "),
  privateKeyBlock: (): string => fakePrivateKeyBlock(),
};
