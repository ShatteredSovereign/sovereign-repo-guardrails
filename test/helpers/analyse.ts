import { analyzeExports, loadTypeScript } from "../../src/index.js";
import type { DeadExport, SourceInput } from "../../src/index.js";

const ts = loadTypeScript(["."]);

/** Analyse `files` (path to text), examining exports under `src/`. */
export function analyse(files: Readonly<Record<string, string>>, entryPoints: readonly string[] = []): DeadExport[] {
  const inputs: SourceInput[] = Object.entries(files).map(([filePath, text]) => ({ path: filePath, text }));
  return analyzeExports(ts, inputs, {
    isSource: (file) => file.startsWith("src/"),
    entryPoints: new Set(entryPoints),
  });
}

/** `name:category` for each finding, in report order. */
export const names = (dead: readonly DeadExport[]): string[] => dead.map((item) => `${item.name}:${item.category}`);

/** Names of the findings in `file`, ignoring everything else. */
export function inFile(dead: readonly DeadExport[], file: string): string[] {
  return names(dead.filter((item) => item.file === file));
}
