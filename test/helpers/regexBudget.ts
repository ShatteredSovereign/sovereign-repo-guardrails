import { Worker } from "node:worker_threads";

/** A named input for a pattern. */
export type LabelledInput = readonly [label: string, text: string];

/** The slowest input a pattern was timed on. */
export interface RegexTiming {
  /** Label of the slowest input. */
  worstLabel: string;
  /** Milliseconds the slowest input took. */
  worstMs: number;
}

// Plain JavaScript so the worker needs no TypeScript loader. It receives the
// pattern as source and flags, runs it to exhaustion on every input (as a
// scanner listing every match would) and reports each time.
const WORKER_SOURCE = `
const { parentPort, workerData } = require("node:worker_threads");
const { source, flags, inputs } = workerData;
const pattern = new RegExp(source, flags.includes("g") ? flags : flags + "g");
const times = [];
for (const [label, text] of inputs) {
  pattern.lastIndex = 0;
  const started = performance.now();
  for (const match of text.matchAll(pattern)) void match;
  times.push([label, performance.now() - started]);
}
parentPort.postMessage(times);
`;

/**
 * Time `pattern` on every input in a worker thread.
 *
 * A catastrophic pattern blocks the thread it runs on, so timing it in the test
 * itself would hang the suite instead of failing it. In a worker, the deadline
 * still fires: the worker is terminated and the promise rejects. The default
 * deadline sits under vitest's 5 s test timeout so this message is the one shown.
 */
export async function timeRegex(pattern: RegExp, inputs: readonly LabelledInput[], deadlineMs = 4_000): Promise<RegexTiming> {
  const worker = new Worker(WORKER_SOURCE, { eval: true, workerData: { source: pattern.source, flags: pattern.flags, inputs } });
  let timer: NodeJS.Timeout | undefined;
  try {
    const times = await new Promise<[string, number][]>((resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`/${pattern.source}/ did not finish within ${String(deadlineMs)} ms (catastrophic backtracking?)`));
      }, deadlineMs);
      worker.once("message", resolve);
      worker.once("error", reject);
    });
    let worst: RegexTiming = { worstLabel: "", worstMs: 0 };
    for (const [label, ms] of times) if (ms >= worst.worstMs) worst = { worstLabel: label, worstMs: ms };
    return worst;
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}
