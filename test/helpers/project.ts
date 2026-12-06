import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach } from "vitest";

const created: string[] = [];

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Create a temporary directory holding `files` (relative path to contents). Removed after each test. */
export function makeProject(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(path.join(tmpdir(), "guardrails-"));
  created.push(root);
  for (const [name, contents] of Object.entries(files)) {
    const target = path.join(root, name);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, contents);
  }
  return root;
}

/** Turn a project directory into a git repository with every file tracked. */
export function trackAll(root: string): void {
  const git = (...args: string[]): void => {
    execFileSync("git", args, { cwd: root, stdio: "ignore" });
  };
  git("init", "-q");
  git("add", ".");
}

/** Captured CLI output. */
export interface Captured {
  out: string[];
  err: string[];
  io: { out: (text: string) => void; err: (text: string) => void };
}

/** Collect what a command writes. */
export function capture(): Captured {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      out: (text) => out.push(text),
      err: (text) => err.push(text),
    },
  };
}

/**
 * Create a symbolic link at `link` pointing at `target`.
 *
 * @returns `false` when the platform refuses (Windows without the privilege), so a test can skip.
 */
export function trySymlink(target: string, link: string, type: "file" | "dir" = "file"): boolean {
  try {
    symlinkSync(target, link, type === "dir" && process.platform === "win32" ? "junction" : type);
    return true;
  } catch {
    return false;
  }
}

/** True when the temporary directory's file system treats `a` and `A` as the same name (Windows, default macOS). */
export function isCaseInsensitiveFileSystem(): boolean {
  const root = makeProject({ "case-probe.txt": "" });
  return existsSync(path.join(root, "CASE-PROBE.TXT"));
}
