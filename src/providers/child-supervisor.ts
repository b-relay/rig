import {
  captureWrapperOld,
  clearCaptureStatus,
  DEFAULT_CAPTURE_START_MS,
  waitForCaptureStart,
} from "./capture-status";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, rm, stat } from "node:fs/promises";
import {
  appendPrivateFile,
  privateDirectory,
  replacePrivateFile,
} from "./private-files";
import { join } from "node:path";
import { RigError, failureReason } from "../domain/errors";
import type {
  ManagedProcess,
  ProcessObservation,
  StartControl,
  StopKill,
  StopRequest,
  StopResult,
  Supervisor,
  TargetLogEntry,
} from "./contracts";
import {
  CAPTURE_KILL_SIGNAL,
  readCaptureStop,
  removeCaptureStop,
} from "./capture-stop";
import { readCaptureRequest, writeCaptureRequest } from "./capture-request";
import {
  PLATFORM_STOP_TIMINGS,
  serviceGraceMs,
  stopBudget,
  stopDetached,
  type StopTimings,
} from "../domain/stop-budget";
import {
  exitEvidence,
  readExitRecord,
  removeExitRecord,
  wrapperExitEvidence,
  writeExitRecord,
} from "./exit-record";
import { survivingApplication } from "./capture-observation";
import {
  processLeasePath,
  processLeaseRoot,
  processLeaseSchema,
  type ProcessLease,
} from "./process-lease";
import type { ProcessInspection } from "./process-inspection";
import type { ProcessTiming } from "./process-timing";
import { createOutputQueue } from "./output-queue";
import { appendTargetLogEntries } from "./target-log";
import { outputLines } from "../domain/output-records";
import type { LogRetention } from "../domain/log-retention";
import { findsExecutable, gatedCommand, releaseGate } from "./start-gate";
import { failStart, ownStopsDetach } from "./start-cleanup";
import { assertContainedDirectory } from "./contained-directory";
/** How often stop asks whether the signalled group is gone. */
const STOP_POLL_MS = 20;
export interface OwnedProcess {
  pid: number;
  identity?: string;
  child?: ChildProcess;
  incarnation?: string;
  /** A command's process group (see `Supervisor.own`), which runs while any member does. */
  group?: true;
  /** The grace its start asked for, which `shutdown` gives it; absent for a process recovered from its lease. */
  graceMs?: number;
  /** Settles once the child's exit is on disk, or could not be put there. */
  exitRecorded?: Promise<void>;
  drains: Promise<void>[];
  writes: Promise<void>;
  /** Why the latest output line could not be recorded; cleared by the next line that is. */
  outputFailure?: string;
}
export interface ChildSupervisorOptions {
  readonly stateRoot: string;
  /** The Rig root every file this supervisor writes lives under (its state, leases, exit records and Target logs); `stateRoot`
   * when absent, which is then the root itself. */
  readonly root?: string;
  /** The kill wait and wrapper headroom every stop budget adds to its grace; `PLATFORM_STOP_TIMINGS` when absent. */
  readonly stopTimings?: StopTimings;
  /** Clock and timers; `createProcessTiming()` on the platform, scripted in tests. */
  readonly timing: ProcessTiming;
  /** Process identity, group presence, and signals; the owner passes the platform's or a scripted one. */
  readonly processInspection: ProcessInspection;
  readonly captureCommand?: readonly string[];
  /** Milliseconds, on `timing`'s clock, a capture wrapper's application has to confirm its start once released;
   * `DEFAULT_CAPTURE_START_MS` when absent. */
  readonly captureStartMs?: number;
  /** Reads how the Target log is rotated, at each line this supervisor records; the default when absent. */
  readonly logRetention?: () => Promise<LogRetention>;
  /** The Rig root whose config.yaml logs settings the capture wrappers this supervisor starts rotate by; absent, they use
   * the defaults. */
  readonly configRoot?: string;
  /** Aborted by the owner as rigd begins to shut down, before it drains: a stop this supervisor makes on its own (what a
   * failed start spawned) stops waiting then, as `detach` makes it, and the process finishes stopping on its own. */
  readonly shutdown?: AbortSignal;
  /** Called when what `observe` says of a process this supervisor spawned has changed: it exited, or its output stopped
   * or started again being recorded. An owner that waits for this instead of polling `observe` misses nothing. */
  readonly onChange?: () => void;
}
/** Daemon-owned groups have identity-checked leases; stop never trusts an unverified recovered PID.
 * A process is started once and never respawned here. Whoever holds the application's child handle records its exit:
 * this supervisor, or under a capture command the wrapper's own, whose records this one then reads. */
export function createChildSupervisor(
  options: ChildSupervisorOptions,
): Supervisor {
  const processes = new Map<string, OwnedProcess>();
  /** Aborted by `detach`: the stops this supervisor makes on its own stop waiting, as the runtime's do on shutdown. */
  const detaching = new AbortController();
  /** What the clean-up of a failed start detaches on: `detach`, or the owner's shutdown, whichever comes first. */
  const ownStops = ownStopsDetach(detaching.signal, options.shutdown);
  const operations = new Map<string, Promise<unknown>>();
  const timing = options.timing;
  const now = timing.now;
  const inspection = options.processInspection;
  const inspect = inspection.identity;
  const root = options.root ?? options.stateRoot;
  const leaseRoot = processLeaseRoot(options.stateRoot);
  const captureRoot = join(options.stateRoot, "capture");
  /** Where the holder of the application's child handle records exits. */
  const exitRoot = options.captureCommand ? captureRoot : options.stateRoot;
  /** Where this supervisor records how a capture wrapper it spawned ended. */
  const wrapperExitRoot = join(captureRoot, "wrapper");
  const capturePath = (key: string) =>
    join(captureRoot, `${createHash("sha256").update(key).digest("hex")}.json`);
  /** What a start whose process is gone left behind. Under capture, an application the wrapper reported that still runs is
   * `unknown`, unless `survivors` is `ignore`; the application's own exit record comes first, then this supervisor's
   * record of how the wrapper ended. */
  const stoppedObservation = async (
    key: string,
    survivors: "check" | "ignore",
  ): Promise<ProcessObservation> => {
    if (!options.captureCommand)
      return {
        state: "stopped",
        ...exitEvidence(await readExitRecord(exitRoot, key)),
      };
    if (survivors === "check") {
      const survivor = await survivingApplication({
        requestPath: capturePath(key),
        key,
        inspect,
        groupExists: inspection.groupExists,
      });
      if (survivor) return survivor;
    }
    const recorded = exitEvidence(await readExitRecord(exitRoot, key));
    if (recorded) return { state: "stopped", ...recorded };
    const wrapper = await readExitRecord(wrapperExitRoot, key);
    const ended = wrapper && wrapperExitEvidence(wrapper);
    return {
      state: "stopped",
      ...(ended
        ? {
            incarnation: wrapper!.incarnation,
            ...ended,
            exitedAt: wrapper!.at,
            recordedBy: "rigd" as const,
          }
        : {}),
    };
  };
  const removeExitRecords = async (key: string) => {
    await removeExitRecord(exitRoot, key);
    if (options.captureCommand) await removeExitRecord(wrapperExitRoot, key);
  };
  const leasePath = (key: string) => processLeasePath(options.stateRoot, key);
  /** Replaces the lease for `lease.key` whole, so a reader sees the previous lease or this one, never a partial one. It is
   * flushed to disk before the process it names is released, so a Host that loses power cannot forget a process it ran. */
  const writeLease = (lease: ProcessLease) =>
    replacePrivateFile(root, leasePath(lease.key), JSON.stringify(lease), {
      durable: true,
    });
  function serialized<T>(key: string, action: () => Promise<T>): Promise<T> {
    const pending = (operations.get(key) ?? Promise.resolve())
      .catch(() => {})
      .then(action);
    operations.set(key, pending);
    void pending
      .finally(() => {
        if (operations.get(key) === pending) operations.delete(key);
      })
      .catch(() => {});
    return pending;
  }
  async function recover(key: string): Promise<OwnedProcess | undefined> {
    const existing = processes.get(key);
    if (existing) return existing;
    let raw: string;
    try {
      raw = await readFile(leasePath(key), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    const parsed = processLeaseSchema.safeParse(JSON.parse(raw));
    if (!parsed.success || parsed.data.key !== key)
      throw new RigError(
        "PROCESS_LEASE",
        "The recorded process lease is invalid.",
        "Inspect the daemon state before retrying.",
        { key },
      );
    const current = await inspect(parsed.data.pid);
    // A dead leader whose group still runs is still ours: the group id stays reserved while any member lives.
    if (current !== parsed.data.identity)
      if (
        current !== undefined ||
        !(await inspection.groupExists(parsed.data.pid))
      )
        return undefined;
    const owned: OwnedProcess = {
      pid: parsed.data.pid,
      identity: parsed.data.identity,
      ...(parsed.data.incarnation
        ? { incarnation: parsed.data.incarnation }
        : {}),
      ...(parsed.data.group ? { group: true as const } : {}),
      drains: [],
      writes: Promise.resolve(),
    };
    processes.set(key, owned);
    return owned;
  }
  async function observe(
    key: string,
    signal?: AbortSignal,
    survivors: "check" | "ignore" = "check",
  ): Promise<ProcessObservation> {
    if (signal?.aborted)
      return { state: "unknown", reason: "Observation cancelled." };
    let owned: OwnedProcess | undefined;
    try {
      owned = await recover(key);
    } catch {
      return {
        state: "unknown",
        reason: "Process ownership could not be verified.",
      };
    }
    if (signal?.aborted)
      return { state: "unknown", reason: "Observation cancelled." };
    if (!owned) return await stoppedObservation(key, survivors);
    const running = {
      state: "running" as const,
      pid: owned.pid,
      ...(owned.incarnation ? { incarnation: owned.incarnation } : {}),
    };
    if (
      owned.child &&
      (owned.child.exitCode !== null || owned.child.signalCode !== null)
    ) {
      await owned.exitRecorded;
      return await stoppedObservation(key, survivors);
    }
    // A spawned child's handle is authoritative: Bun reports its exit within milliseconds, so no OS probe second-guesses it.
    if (owned.child)
      return {
        ...running,
        ...(owned.outputFailure ? { reason: owned.outputFailure } : {}),
      };
    try {
      const identity = await inspect(owned.pid);
      if (identity === owned.identity) return running;
      // A command's group runs while any member does, its leader gone or not; a pid reused by another process never counts.
      if (
        owned.group &&
        identity === undefined &&
        (await inspection.groupExists(owned.pid))
      )
        return running;
      return await stoppedObservation(key, survivors);
    } catch {
      return {
        state: "unknown",
        reason: "Process ownership could not be verified.",
      };
    }
  }
  /** SIGTERM to the owned group, then SIGKILL once its wait is over, then the kill wait. The wait is the grace for a plain
   * process, and for a capture wrapper the wrapper's whole budget, since the wrapper holds its application's grace itself:
   * it is never killed before that grace and the application's kill wait can finish. A kill cuts the wait short: a plain
   * process is killed after the kill wait, a wrapper that understands it is told to kill its application now. Returns
   * how the group ended; fails STOP_DETACHED as soon as `detach` aborts, leaving the group owned and stopping. A `detach`
   * aborted before the SIGTERM skips it, unless `signalWhenDetached` (a failed start's clean-up) asks for it anyway. */
  async function signalUntilGone(
    key: string,
    pid: number,
    request: StopRequest,
    signalWhenDetached: boolean,
  ): Promise<StopKill | undefined> {
    if (request.detach?.aborted && !signalWhenDetached)
      throw stopDetached({ key });
    // A wrapper holds the grace its start was given, which may be longer than the one asked for now (a plan changed in
    // between): it is never cut off before that grace can finish.
    const captured = options.captureCommand
      ? await readCaptureRequest(root, capturePath(key)).catch(() => undefined)
      : undefined;
    const budget = stopBudget(
      Math.max(request.graceMs, captured?.stopGraceMs ?? 0),
      options.stopTimings ?? PLATFORM_STOP_TIMINGS,
    );
    const started = timing.elapsed();
    const graceEnd =
      started + (options.captureCommand ? budget.wrapperMs : budget.graceMs);
    const afterKill = options.captureCommand
      ? budget.killedWrapperMs
      : budget.killWaitMs;
    let killAskedAt: number | undefined;
    const deadline = () =>
      killAskedAt === undefined
        ? graceEnd
        : Math.min(graceEnd, killAskedAt + afterKill);
    await inspection.signalGroup(pid, "SIGTERM");
    while (
      (await inspection.groupExists(pid)) &&
      timing.elapsed() < deadline()
    ) {
      if (request.detach?.aborted) throw stopDetached({ key });
      // A wrapper written by an older rigd cannot be told to kill; it is left to its own short grace instead.
      if (
        request.kill?.aborted &&
        killAskedAt === undefined &&
        (!options.captureCommand || captured?.stopGraceMs !== undefined)
      ) {
        killAskedAt = timing.elapsed();
        // The wrapper alone: its group also holds the inspection helpers it runs.
        if (options.captureCommand)
          await inspection.signalProcess(pid, CAPTURE_KILL_SIGNAL);
      }
      await timing.wait(STOP_POLL_MS);
    }
    let killed: StopKill | undefined;
    if (await inspection.groupExists(pid)) {
      await inspection.signalGroup(pid, "SIGKILL");
      killed =
        killAskedAt !== undefined && killAskedAt + afterKill <= graceEnd
          ? "request"
          : "timeout";
    }
    const killDeadline = timing.elapsed() + budget.killWaitMs;
    while (
      (await inspection.groupExists(pid)) &&
      timing.elapsed() < killDeadline
    )
      await timing.wait(STOP_POLL_MS);
    if (await inspection.groupExists(pid))
      throw new RigError(
        "STOP_TIMEOUT",
        "The process group did not stop.",
        "Inspect the Target process before retrying.",
        { key },
      );
    return killed;
  }
  /** Stops the process owned for `key` (see `signalUntilGone`); `signalWhenDetached` is a failed start's clean-up, which
   * signals the process even when `request.detach` is already aborted. */
  async function stop(
    key: string,
    request: StopRequest,
    signalWhenDetached = false,
  ): Promise<StopResult> {
    const owned = await recover(key);
    if (!owned) return { outcome: "unchanged" };
    // Another start's process, or one nothing identifies, is not this stop's: serialized with every start of the key, so
    // none begins between this look and the signal.
    if (
      request.incarnation !== undefined &&
      owned.incarnation !== request.incarnation
    )
      return { outcome: "unchanged" };
    // An application that outlived its wrapper is not this stop's to end: the stop releases only what it owns.
    const before = await observe(key, undefined, "ignore");
    if (before.state === "unknown")
      throw new RigError(
        "PROCESS_UNKNOWN",
        "Process ownership could not be verified.",
        "Inspect daemon state before stopping this component.",
        { key },
      );
    // Live children are held by this daemon; recovered PIDs require a fresh identity check before any signal.
    const liveChild =
      owned.child &&
      owned.child.exitCode === null &&
      owned.child.signalCode === null;
    const currentIdentity = liveChild
      ? owned.identity
      : await inspect(owned.pid);
    // A gone leader (undefined identity) leaves only our group members behind, so a surviving group is still ours to signal.
    const verified =
      Boolean(liveChild) ||
      (owned.child
        ? currentIdentity === undefined || currentIdentity === owned.identity
        : currentIdentity === owned.identity ||
          (currentIdentity === undefined &&
            (await inspection.groupExists(owned.pid))));
    let killed = verified
      ? await signalUntilGone(key, owned.pid, request, signalWhenDetached)
      : undefined;
    await Promise.all(owned.drains);
    await owned.writes;
    await owned.exitRecorded;
    await rm(leasePath(key), { force: true });
    if (options.captureCommand) {
      // A wrapper that had to kill its application said so before it ended.
      killed ??= await readCaptureStop(root, capturePath(key));
      await removeCaptureStop(capturePath(key));
      await rm(capturePath(key), { force: true });
    }
    // Ending a running process was a request, not an exit to explain; an exit that came first stays on record,
    // which is how the capture wrapper's own cleanup leaves its application's exit readable.
    if (before.state === "running") await removeExitRecords(key);
    return before.state === "running"
      ? { outcome: "stopped", ...(killed ? { killed } : {}) }
      : { outcome: "unchanged" };
  }
  /** Waits for in-flight operations so ownership can be handed over or ended. */
  async function quiesce(): Promise<void> {
    await Promise.all(
      [...operations.values()].map((pending) => pending.catch(() => {})),
    );
  }
  async function ensureRunning(
    request: ManagedProcess,
    control: StartControl,
  ): Promise<{ outcome: "started" | "unchanged"; pid?: number }> {
    const observed = await observe(request.key);
    if (observed.state === "running")
      return { outcome: "unchanged", pid: observed.pid };
    if (observed.state === "unknown")
      throw new RigError(
        "PROCESS_UNKNOWN",
        "The existing process could not be inspected.",
        "Resolve process ownership before starting it.",
        { key: request.key },
      );
    if (processes.has(request.key))
      await stop(request.key, {
        graceMs: graceOf(request),
        detach: detaching.signal,
      });
    if (!request.command.length)
      throw new RigError(
        "COMMAND_EMPTY",
        "The managed component has no command.",
        "Configure a command.",
        { key: request.key },
      );
    const command = options.captureCommand
      ? [...options.captureCommand, capturePath(request.key)]
      : request.command;
    if (request.cwdWithin !== undefined)
      await assertContainedDirectory(request.cwd, request.cwdWithin);
    // A working directory that is not there fails the spawn; saying which directory is the actionable part. With
    // `cwdWithin` it is the Service's working_dir; without it, the workspace itself is gone.
    if (
      !(await stat(request.cwd).then(
        (info) => info.isDirectory(),
        () => false,
      ))
    )
      throw request.cwdWithin !== undefined
        ? new RigError(
            "PROCESS_START",
            `${request.componentName} could not start: its working directory ${request.cwd} is not a directory.`,
            "Create the directory, or correct the Service's working_dir in rig.yaml.",
            { key: request.key, directory: request.cwd },
          )
        : new RigError(
            "PROCESS_START",
            `${request.componentName} could not start: its workspace ${request.cwd} is not a directory.`,
            "The Target's checkout was removed or moved. Deploy the Target again with --force to prepare a fresh checkout; for the working Target, run rig repoint with the repository's new path.",
            { key: request.key, directory: request.cwd },
          );
    // The gate fails only once released, where a spawn failed at once: a program that is not there fails the start now.
    if (
      !findsExecutable(command[0]!, {
        cwd: request.cwd,
        PATH: request.env.PATH,
      })
    )
      throw new RigError(
        "PROCESS_START",
        "The managed component could not start.",
        "Check its executable and working directory.",
        {
          key: request.key,
          cause: `${command[0]} is not an executable file or a program on the PATH.`,
        },
      );
    // A record left by an earlier start must not explain the end of this one.
    await removeExitRecords(request.key);
    await privateDirectory(root, leaseRoot);
    await appendPrivateFile(root, join(request.logRoot, "target.jsonl"), "");
    if (options.captureCommand) {
      // Private whatever the umask: the wrapper runs the command a request here names.
      await privateDirectory(root, captureRoot);
      await clearCaptureStatus(capturePath(request.key));
      await writeCaptureRequest(
        root,
        capturePath(request.key),
        request,
        options.configRoot,
      );
    }
    // The process is spawned behind a gate and released only once its lease is on disk: a supervisor that dies in between
    // leaves no process running that nothing names.
    const gated = gatedCommand(command);
    let child: ChildProcess;
    try {
      child = spawn(gated[0]!, [...gated.slice(1)], {
        cwd: request.cwd,
        env: request.env,
        detached: true,
        stdio: options.captureCommand
          ? ["pipe", "ignore", "ignore"]
          : ["pipe", "pipe", "pipe"],
      });
    } catch {
      throw new RigError(
        "PROCESS_START",
        "The managed component could not start.",
        "Check its executable and working directory.",
        { key: request.key },
      );
    }
    const owned: OwnedProcess = {
      pid: 0,
      child,
      incarnation: request.incarnation,
      graceMs: graceOf(request),
      drains: [],
      writes: Promise.resolve(),
    };
    // An exit that cannot be written stays unknown: nothing is remembered that a later daemon could not also read.
    const recordExit = (
      directory: string,
      code: number | null,
      signal: NodeJS.Signals | null,
    ) =>
      writeExitRecord(
        directory,
        {
          key: request.key,
          incarnation: request.incarnation,
          ...(code === null ? {} : { exitCode: code }),
          ...(signal === null ? {} : { signal }),
          at: now().toISOString(),
        },
        root,
      ).catch(() => {});
    if (!options.captureCommand)
      child.once("exit", (code, signal) => {
        owned.exitRecorded = recordExit(exitRoot, code, signal);
      });
    // Under a capture command this child is the wrapper. Its own end is kept apart from its application's record and read only
    // when that record is missing; settling once it is on disk lets a stop remove it after the wrapper has gone.
    else
      owned.exitRecorded = new Promise((resolve) =>
        child.once("exit", (code, signal) =>
          resolve(recordExit(wrapperExitRoot, code, signal)),
        ),
      );
    child.once("exit", () => options.onChange?.());
    if (!options.captureCommand)
      captureOutput(
        root,
        owned,
        request,
        now,
        options.logRetention,
        options.onChange,
      );
    await new Promise<void>((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", (error) =>
        reject(
          new RigError(
            "PROCESS_START",
            "The managed component could not start.",
            "Check its executable and working directory.",
            { key: request.key, cause: error.message },
          ),
        ),
      );
    });
    owned.pid = child.pid!;
    processes.set(request.key, owned);
    try {
      owned.identity = await inspect(owned.pid);
      // Only a gated process that was killed has no identity yet; it is never released without a lease.
      if (!owned.identity)
        throw new RigError(
          "PROCESS_START",
          "The managed component ended before its start could be recorded.",
          "Check the Target logs, then start it again.",
          { key: request.key },
        );
      await writeLease({
        key: request.key,
        pid: owned.pid,
        identity: owned.identity,
        incarnation: request.incarnation,
      });
      await releaseGate(child.stdin!).catch((error: Error) => {
        throw new RigError(
          "PROCESS_START",
          "The managed component ended before it was released to start.",
          "Check the Target logs, then start it again.",
          { key: request.key, cause: error.message },
        );
      });
      if (options.captureCommand)
        await waitForCaptureStart(capturePath(request.key), {
          timeoutMs: options.captureStartMs ?? DEFAULT_CAPTURE_START_MS,
          elapsed: () => timing.elapsed(),
          wait: (ms) => timing.wait(ms),
        });
    } catch (error) {
      await failStart({
        stop: (stopRequest) => stop(request.key, stopRequest, true),
        graceMs: graceOf(request),
        control,
        detach: ownStops,
        startFailure: error,
      });
    }
    return { outcome: "started", pid: child.pid };
  }
  return {
    ensureRunning: (request, control = {}) =>
      serialized(request.key, () => ensureRunning(request, control)),
    observe,
    ...(options.captureCommand
      ? { oldWrapper: (key: string) => captureWrapperOld(capturePath(key)) }
      : {}),
    stop: (key, request) => serialized(key, () => stop(key, request)),
    async shutdown() {
      await quiesce();
      await Promise.all(
        [...processes].map(([key, owned]) =>
          stop(key, { graceMs: owned.graceMs ?? serviceGraceMs(undefined) }),
        ),
      );
    },
    own: (key, pid) =>
      serialized(key, async () => {
        const identity = await inspect(pid);
        if (!identity)
          throw new RigError(
            "PROCESS_START",
            "The command ended before it could be recorded.",
            "Retry the operation.",
            { key },
          );
        // Whatever this supervisor knew under the key is an earlier process: the lease is the one owner from now on.
        processes.delete(key);
        await writeLease({ key, pid, identity, group: true });
      }),
    disown: (key) =>
      serialized(key, async () => {
        // What the command left running in its group is stopped first; the lease goes only with the last of it.
        await stop(key, { graceMs: serviceGraceMs(undefined) });
        processes.delete(key);
        // A stop that finds the group already gone leaves its lease behind.
        await rm(leasePath(key), { force: true });
      }),
    async detach() {
      detaching.abort();
      await quiesce();
      for (const owned of processes.values()) {
        owned.child?.removeAllListeners("exit");
        owned.child?.unref();
      }
      processes.clear();
    },
  };
}
/** How much of a Service's output may wait for the log before its pipes are held. */
const OUTPUT_QUEUE_BYTES = 1024 * 1024;
/** What one line waiting for the log costs besides its text, so a burst of very short lines is held early enough too. */
const OUTPUT_ENTRY_BYTES = 128;
/** The grace a start asked for, or the default for a request that names none. */
function graceOf(request: ManagedProcess): number {
  return request.stopGraceMs ?? serviceGraceMs(undefined);
}
export function captureOutput(
  root: string,
  owned: OwnedProcess,
  request: ManagedProcess,
  now: () => Date,
  retention: (() => Promise<LogRetention>) | undefined,
  /** Called when output stops or starts again being recorded. */
  changed?: () => void,
): void {
  const pipes = (["stdout", "stderr"] as const).map(
    (stream) => [stream, owned.child![stream]!] as const,
  );
  const queue = createOutputQueue<TargetLogEntry>({
    limit: OUTPUT_QUEUE_BYTES,
    pause: () => pipes.forEach(([, pipe]) => pipe.pause()),
    resume: () => pipes.forEach(([, pipe]) => pipe.resume()),
    write: async (entries) => {
      const before = owned.outputFailure;
      try {
        await appendTargetLogEntries(
          root,
          request.logRoot,
          entries,
          await retention?.(),
        );
        owned.outputFailure = undefined;
      } catch (error) {
        owned.outputFailure = `Target output is not being recorded in ${request.logRoot}: ${failureReason(error)}`;
      }
      if (owned.outputFailure !== before) changed?.();
    },
  });
  for (const [stream, pipe] of pipes) {
    owned.drains.push(
      new Promise((resolve) => {
        const lines = outputLines();
        const record = (complete: string[]) => {
          if (!complete.length) return;
          const timestamp = now().toISOString();
          owned.writes = queue.add(
            complete.map((line): TargetLogEntry => ({
              timestamp,
              component: request.componentName,
              stream,
              line,
            })),
            complete.reduce(
              (bytes, line) =>
                bytes + Buffer.byteLength(line) + OUTPUT_ENTRY_BYTES,
              0,
            ),
          );
        };
        pipe.on("data", (chunk: Buffer) => record(lines.push(chunk)));
        pipe.once("end", () => {
          record(lines.end());
          resolve();
        });
        pipe.once("error", () => resolve());
      }),
    );
  }
}
