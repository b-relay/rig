import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CAPTURE_REVISION } from "../src/providers/capture-revision";
import { createChildSupervisor } from "../src/providers/child-supervisor";
import { runCommand } from "../src/providers/command-runner";
import {
  createProcessInspection,
  platformKill,
} from "../src/providers/process-inspection";
import { createProcessTiming } from "../src/providers/process-timing";
import * as release102 from "./support/capture-status-1.0.2";

/** The code that decides what a capture wrapper does while its Service runs. General helpers (config, file writes, errors)
 * are left out: they change often, and rarely in a way a running wrapper should be replaced for. */
const WRAPPER_FILES = [
  "providers/captured-process.ts",
  "providers/capture-observation.ts",
  "providers/capture-request.ts",
  "providers/capture-status.ts",
  "providers/capture-stop.ts",
  "providers/child-supervisor.ts",
  "providers/exit-record.ts",
  "providers/output-queue.ts",
  "providers/process-inspection.ts",
  "providers/process-lease.ts",
  "providers/start-gate.ts",
  "providers/target-log.ts",
  "domain/log-retention.ts",
  "domain/output-records.ts",
  "domain/stop-budget.ts",
];
const WRAPPER_DIGEST =
  "fba2589a298f3ca7e8416a348a43f20c15ddd8e4a7fc1eb21150e10991fcaa12";

test("a change to the capture wrapper's code decides whether running wrappers should be replaced", async () => {
  const hash = createHash("sha256");
  for (const file of WRAPPER_FILES)
    hash.update(
      `${file}\n${await readFile(join(import.meta.dir, "../src", file), "utf8")}\n`,
    );
  const digest = hash.digest("hex");
  if (digest !== WRAPPER_DIGEST)
    throw new Error(
      `The capture wrapper's code changed. A Service that already runs keeps its old wrapper until it is restarted.
  1. Should running wrappers be replaced for this change? If so, raise CAPTURE_REVISION in src/providers/capture-revision.ts (now ${CAPTURE_REVISION}) by one, once per release: rig doctor then asks users to restart those Services. If not (a comment, formatting, or a change only rigd itself runs), leave it.
  2. Either way, set WRAPPER_DIGEST in this file to ${digest}.`,
    );
});

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

test("a supervisor calls a wrapper old only when its status file says an older revision, or none", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-capture-revision-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const capture = join(root, "capture.ts");
  await writeFile(
    capture,
    `import {runCapturedProcess} from ${JSON.stringify(join(import.meta.dir, "../src/providers/captured-process.ts"))};process.exitCode=await runCapturedProcess(process.argv[2]!);`,
  );
  const supervisor = createChildSupervisor({
    stateRoot: root,
    captureCommand: [process.execPath, capture],
    timing: createProcessTiming(),
    processInspection: createProcessInspection({
      run: runCommand,
      kill: platformKill,
    }),
  });
  cleanups.push(() => supervisor.shutdown());
  await supervisor.ensureRunning({
    key: "web",
    componentName: "web",
    command: [process.execPath, "-e", "setInterval(()=>{},1000)"],
    cwd: root,
    env: { ...process.env } as Record<string, string>,
    logRoot: root,
    incarnation: "start-1",
  });
  // The wrapper this code runs says its revision, and a rigd rolled back to 1.0.2 still reads that status.
  const path = join(
    root,
    "capture",
    `${createHash("sha256").update("web").digest("hex")}.json.status.json`,
  );
  const status = JSON.parse(await readFile(path, "utf8"));
  expect(status).toEqual({
    state: "running",
    pid: expect.any(Number),
    revision: CAPTURE_REVISION,
  });
  const { revision, ...unrevised } = status;
  expect(release102.statusSchema.parse(status)).toEqual(unrevised);
  expect(await supervisor.oldWrapper!("web")).toBe(false);

  const old = async (content: string) => {
    await writeFile(path, content);
    return await supervisor.oldWrapper!("web");
  };
  expect(await old(JSON.stringify(unrevised))).toBe(true);
  expect(
    await old(JSON.stringify({ ...unrevised, revision: revision - 1 })),
  ).toBe(true);
  // A rollback left a newer wrapper.
  expect(
    await old(JSON.stringify({ ...unrevised, revision: revision + 1 })),
  ).toBe(false);
  for (const unreadable of [
    "{",
    JSON.stringify({ ...unrevised, revision: "1" }),
    JSON.stringify({ revision: 0 }),
  ])
    expect(await old(unreadable)).toBe(false);
  await rm(path);
  expect(await supervisor.oldWrapper!("web")).toBe(false);
  // None of it touched the process.
  expect((await supervisor.observe("web")).state).toBe("running");
}, 20000);
