import { lstat, readFile, rm } from "node:fs/promises";
import { z } from "zod";
import { replacePrivateFile } from "./private-files";
import { CAPTURE_REVISION } from "./capture-revision";
import { RigError } from "../domain/errors";
const statusSchema = z.discriminatedUnion("state", [
  z.object({
    state: z
      .literal("running")
      .describe("The managed app acquired a verified process."),
    pid: z.number().int().positive().describe("The app process identifier."),
    revision: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe(
        "The revision of the wrapper's code (CAPTURE_REVISION); absent from a wrapper older than revisions.",
      ),
  }),
  z.object({
    state: z.literal("failed").describe("The app could not start."),
    message: z.string().describe("Safe startup failure explanation."),
  }),
  z.object({
    state: z
      .literal("stopped")
      .describe(
        "The app had started and the capture wrapper stopped it deliberately after it could no longer observe it.",
      ),
    pid: z
      .number()
      .int()
      .positive()
      .describe("The stopped app process identifier."),
    message: z
      .string()
      .describe("Safe explanation of why the wrapper stopped the app."),
  }),
]);
export type CaptureStatus = z.infer<typeof statusSchema>;
export async function clearCaptureStatus(requestPath: string): Promise<void> {
  await rm(`${requestPath}.status.json`, { force: true });
}
export async function writeCaptureStatus(
  root: string,
  requestPath: string,
  status: CaptureStatus,
): Promise<void> {
  await replacePrivateFile(
    root,
    `${requestPath}.status.json`,
    JSON.stringify(status),
  );
}
/** Whether the wrapper that started the running process of `requestPath` runs code older than this rigd's. Its status file is
 * cleared before every start, so what it says is about that start. A path that is missing, no regular file or unreadable
 * says nothing, so the answer is no. */
export async function captureWrapperOld(requestPath: string): Promise<boolean> {
  const path = `${requestPath}.status.json`;
  try {
    // Reading anything else, such as a FIFO, may never end.
    if (!(await lstat(path)).isFile()) return false;
    const status = statusSchema.parse(JSON.parse(await readFile(path, "utf8")));
    return (
      status.state === "running" && (status.revision ?? 0) < CAPTURE_REVISION
    );
  } catch {
    return false;
  }
}
/** How long a managed app may take to confirm startup once its wrapper exists; a supervisor's `captureStartMs` replaces it. */
export const DEFAULT_CAPTURE_START_MS = 5000;
/** Poll cadence while the status file is absent. */
const CAPTURE_START_POLL_MS = 20;
/** The clock the startup poll lives by; a supervisor passes the timing it already holds, a test a scripted one. */
export interface CaptureStartWait {
  /** Budget on `elapsed`'s clock before the wait fails as PROCESS_START_TIMEOUT. */
  readonly timeoutMs: number;
  /** Monotonic milliseconds, so a correction of the Mac's clock never changes the budget. */
  elapsed(): number;
  /** Resolves once `ms` have elapsed on the same clock. */
  wait(ms: number): Promise<void>;
}
/** The wrapper's process existence does not prove that its managed app started. */
export async function waitForCaptureStart(
  requestPath: string,
  wait: CaptureStartWait,
): Promise<number> {
  const deadline = wait.elapsed() + wait.timeoutMs;
  while (wait.elapsed() < deadline) {
    const raw = await readFile(`${requestPath}.status.json`, "utf8").catch(
      (error) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      },
    );
    if (raw) {
      const status = statusSchema.parse(JSON.parse(raw));
      if (status.state !== "running")
        throw new RigError(
          "PROCESS_START",
          status.message,
          "Check the component executable and Target logs.",
        );
      return status.pid;
    }
    await wait.wait(CAPTURE_START_POLL_MS);
  }
  throw new RigError(
    "PROCESS_START_TIMEOUT",
    "The managed component did not confirm startup.",
    "Inspect the Target logs and retry.",
  );
}
