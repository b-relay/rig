import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { CAPTURE_REVISION } from "../src/providers/capture-revision";
import { captureWrapperOld } from "../src/providers/capture-status";
import { createChildSupervisor } from "../src/providers/child-supervisor";
import { runCommand } from "../src/providers/command-runner";
import {
  createProcessInspection,
  platformKill,
} from "../src/providers/process-inspection";
import { createProcessTiming } from "../src/providers/process-timing";
import * as release102 from "./support/capture-status-1.0.2";

const SRC = join(import.meta.dir, "../src");
/** What the wrapper imports that the digest leaves out, with everything only these import: reading Host config, and the
 * words of errors, change often and rarely in a way a running wrapper should be replaced for. */
const LEFT_OUT = [
  "config/documents.ts",
  "domain/errors.ts",
  "providers/capture-revision.ts",
];
/** Starts the wrapper and ends by its exit code. Its own text only: the rest of what it imports is the daemon's and the
 * administration's. */
const ENTRYPOINT = "rigd.ts";
/** The files the wrapper runs, followed from its entrypoint through every import not left out, so a new one is in it. */
async function wrapperFiles(): Promise<{ read: string[]; left: string[] }> {
  const read = new Set<string>();
  const left = new Set<string>();
  const imports = new Bun.Transpiler({ loader: "ts" });
  const follow = async (file: string): Promise<void> => {
    if (LEFT_OUT.includes(file)) return void left.add(file);
    if (read.has(file)) return;
    read.add(file);
    const source = await readFile(join(SRC, file), "utf8");
    for (const { path } of imports.scanImports(source))
      if (path.startsWith(".")) await follow(`${join(dirname(file), path)}.ts`);
  };
  await follow("providers/captured-process.ts");
  return { read: [...read].sort(), left: [...left].sort() };
}
const WRAPPER_DIGEST =
  "d25e5b7d58a3872a7d74aca9a653dabcbd56a16bc2a1806b861a76c9c5de0d26";

test("a change to the capture wrapper's code decides whether running wrappers should be replaced", async () => {
  const { read, left } = await wrapperFiles();
  expect(left).toEqual(LEFT_OUT);
  const hash = createHash("sha256");
  for (const file of [...read, ENTRYPOINT])
    hash.update(`${file}\n${await readFile(join(SRC, file), "utf8")}\n`);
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

test("a status path that is no regular file says nothing, at once, however often it is asked", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-capture-fifo-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const request = join(root, "web.json");
  // Reading a FIFO nobody writes to never ends.
  expect(
    Bun.spawnSync(["/usr/bin/mkfifo", `${request}.status.json`]).exitCode,
  ).toBe(0);
  const answers = await Promise.race([
    Promise.all(Array.from({ length: 32 }, () => captureWrapperOld(request))),
    Bun.sleep(2000).then(() => "held up"),
  ]);
  expect(answers).toEqual(Array(32).fill(false));
  await writeFile(join(root, "other"), "read");
  expect(await readFile(join(root, "other"), "utf8")).toBe("read");
});
