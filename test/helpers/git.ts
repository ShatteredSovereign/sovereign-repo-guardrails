import { execFileSync } from "node:child_process";
import { makeProject } from "./project.js";

/** Run git in `root` and return trimmed output. */
export function git(root: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** A fresh git repository holding `files`, committed, so later changes show as staged or unstaged. */
export function committedRepo(files: Readonly<Record<string, string>>): string {
  const root = makeProject(files);
  git(root, "init", "-q");
  git(root, "add", "-A");
  git(root, "commit", "-q", "--allow-empty", "-m", "initial");
  return root;
}

/** Stage an entry of any mode without touching the working tree: `mode` is e.g. `120000` or `160000`. */
export function stageRaw(root: string, mode: string, sha: string, file: string): void {
  git(root, "update-index", "--add", "--info-only", "--cacheinfo", `${mode},${sha},${file}`);
}
