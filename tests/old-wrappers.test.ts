import { expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { parseProjectConfig } from "../src/config";
import type {
  ProcessObservation,
  Supervisor,
} from "../src/providers/contracts";
import type { ComponentReport } from "../src/domain/project-status";
import type { DoctorReport } from "../src/runtime/doctor";
import { runtimeWorld } from "./support/runtime-world";
import { renderResult, renderStatus } from "../src/cli/output";
import { generatedPreviewName } from "../src/domain/target-selector";
import type { TargetRecord } from "../src/domain/runtime";
import { timerObservationDeadline } from "../src/runtime/bounded-observations";
import {
  oldWrappers,
  withOldWrapperList,
  withOldWrapperMarks,
} from "../src/runtime/old-wrappers";
import { unresolvedRecoveryReport } from "../src/runtime/recorded-status";
import { observeTargets, type ObservationEffects } from "../src/runtime/status";
import { DEFAULT_READ_DEADLINE_MS } from "../src/daemon/client";
import { controlledDeadline } from "./controlled-observation-deadline";

/** A recorded Target of `project` with a Service per name, and a Tool that no wrapper runs. */
const target = (
  project: string,
  name: string,
  services: string[],
  extra: Partial<TargetRecord> = {},
) =>
  ({
    id: `${project}-${name}`,
    projectId: project,
    name,
    kind: name === "stable" || name === "working" ? name : "preview",
    desired: "running",
    plan: {
      project,
      providers: { processSupervisor: "rigd" },
      components: [
        ...services.map((service) => ({
          kind: "managed",
          name: service,
          env: {},
          dependsOn: [],
        })),
        { kind: "installed", name: "tool" },
      ],
    },
    ...extra,
  }) as unknown as TargetRecord;

/** Every Service runs under an old wrapper, except as `state` says and those named `current`. */
const observations = (
  state: (service: string) => "running" | "stopped" | "unknown" = () =>
    "running",
) =>
  ({
    process: async (_target, component) => {
      const observed = state(component.name);
      return { state: observed, ...(observed === "running" ? { pid: 7 } : {}) };
    },
    oldWrapper: async (_target, component) => component.name !== "current",
    artifact: async () => "installed",
    health: async () => ({ ready: true }),
  }) as Partial<ObservationEffects> as ObservationEffects;
const idle = () => false;
const read = (targets: TargetRecord[], effects = observations()) =>
  oldWrappers({
    targetBusy: idle,
    store: { read: async () => ({ targets }) } as never,
    observations: effects,
    observationBudgetMs: 2000,
    observationDeadline: controlledDeadline(),
  });

test("the Host's old wrappers are listed by Project and Target, each Target with the restart that replaces them", async () => {
  expect(
    await read([
      target("shop", "stable", ["web", "current", "api"]),
      target("blog", generatedPreviewName("feature/x"), ["web"], {
        branch: "feature/x",
      }),
      target("shop", "working", ["current"]),
    ]),
  ).toEqual([
    {
      project: "blog",
      target: generatedPreviewName("feature/x"),
      services: ["web"],
      restart: "rig restart preview feature/x --project blog",
    },
    {
      project: "shop",
      target: "stable",
      services: ["web", "api"],
      restart: "rig restart stable --project shop",
    },
  ]);
});

test("only a Service seen running is listed, of a Target rigd would restart, and an unreadable state lists nothing", async () => {
  expect(
    await read(
      [target("shop", "stable", ["web", "down", "lost", "broken"])],
      observations((service) => {
        if (service === "broken") throw new Error("unobservable");
        return service === "down"
          ? "stopped"
          : service === "lost"
            ? "unknown"
            : "running";
      }),
    ),
  ).toMatchObject([{ services: ["web"] }]);
  expect(
    await read([
      target("shop", "stable", ["web"], { recovery: {} as never }),
      target("shop", "old", ["web"], { destructionPending: true }),
    ]),
  ).toEqual([]);
  expect(
    await oldWrappers({
      targetBusy: idle,
      store: {
        read: async () => {
          throw new Error("unreadable");
        },
      } as never,
      observations: observations(),
      observationBudgetMs: 2000,
      observationDeadline: controlledDeadline(),
    }),
  ).toBeUndefined();
});

test("status says it under each running Service with an old wrapper, and not once which plan runs is unknown", async () => {
  const targets = [target("shop", "stable", ["web", "current", "down"])];
  const deps = {
    observations: observations((service) =>
      service === "down" ? "stopped" : "running",
    ),
    observationBudgetMs: 2000,
    observationDeadline: controlledDeadline(),
  };
  const [report] = await withOldWrapperMarks(
    targets,
    await observeTargets(
      targets,
      deps.observations,
      deps.observationBudgetMs,
      deps.observationDeadline,
    ),
    deps,
  );
  expect(
    report!.components.filter((c) => c.oldWrapper).map((c) => c.name),
  ).toEqual(["web"]);
  const shown = (targets: (typeof report)[]) =>
    renderStatus(
      { project: "shop", projectId: "shop", targets } as never,
      new Date(),
    );
  expect(shown([report])).toContain(
    "  web  running\n    Old capture wrapper; rig doctor lists how to replace it.\n  current  running\n",
  );
  expect(shown([unresolvedRecoveryReport(report!)])).not.toContain(
    "capture wrapper",
  );
});

const list = [
  {
    project: "blog",
    target: "working",
    services: ["web"],
    restart: "rig restart working --project blog",
  },
  {
    project: "shop",
    target: "stable",
    services: ["web", "api"],
    restart: "rig restart stable --project shop",
  },
  {
    project: "shop",
    target: "feature-x",
    services: ["web"],
    restart: "rig restart preview feature/x --project shop",
  },
];
const LIST = `
Old capture wrappers
These Services run normally, but the wrapper that records their output still runs an older rigd's code.
Restart a Target to replace its wrappers. That restarts every Service of the Target.
  blog
    working: web
      rig restart working --project blog
  shop
    stable: web, api
      rig restart stable --project shop
    feature-x: web
      rig restart preview feature/x --project shop
`;
test("doctor shows the list as advice, beside a clean report and beside problems", () => {
  expect(
    renderResult("doctor", {
      ok: true,
      checks: [],
      note: "Project checks were skipped: no Project selected.",
      oldWrappers: list,
    }),
  ).toBe(
    `Host healthy\nNo problems found.\nProject checks were skipped: no Project selected.\n${LIST}`,
  );
  expect(
    renderResult("doctor", {
      ok: false,
      checks: [{ name: "host", ok: false, message: "Broken." }],
      oldWrappers: list,
    }),
  ).toBe(`Problems found\n  host: Broken.\n${LIST}`);
});
test("rigd install ends with the list, after its warnings", () => {
  expect(
    renderResult("daemon-install", {
      outcome: "installed",
      replaced: { pid: 7, version: "1.0.2+abc" },
      warnings: ["Something."],
      oldWrappers: list,
    }),
  ).toBe(
    `rigd installed (replaced rigd 1.0.2+abc, pid 7)\nWarning: Something.\n${LIST}`,
  );
  expect(renderResult("daemon-install", { outcome: "installed" })).toBe(
    "rigd installed\n",
  );
});

/** A budget fires only when it is short; one of rigd's whole observation budget never does. */
const shortDeadline = {
  schedule(ms: number, expire: () => void) {
    const timer = ms < 2000 ? setTimeout(expire, 0) : undefined;
    return () => clearTimeout(timer);
  },
};
const never = () => new Promise<never>(() => {});

test("one stuck or failing wrapper read holds up neither the list nor the other Services' entries", async () => {
  const stuck = {
    ...observations(),
    oldWrapper: async (_target: TargetRecord, component: { name: string }) =>
      component.name === "stuck"
        ? never()
        : component.name === "fails"
          ? Promise.reject(new Error("unreadable"))
          : true,
  } as ObservationEffects;
  const listed = await Promise.race([
    oldWrappers({
      targetBusy: idle,
      store: {
        read: async () => ({
          targets: [target("shop", "stable", ["stuck", "web", "fails"])],
        }),
      } as never,
      observations: stuck,
      observationBudgetMs: 2000,
      observationDeadline: shortDeadline,
    }),
    Bun.sleep(1000).then(() => "held up"),
  ]);
  expect(listed).toMatchObject([{ services: ["web"] }]);
});

test("a busy Host whose probes take longer than a wrapper read, but not the whole budget, still lists its old wrappers", async () => {
  const slow = observations();
  expect(
    await oldWrappers({
      targetBusy: idle,
      store: {
        read: async () => ({ targets: [target("shop", "stable", ["web"])] }),
      } as never,
      observations: {
        ...slow,
        process: async (...asked) => {
          await Bun.sleep(600);
          return await slow.process(...asked);
        },
      },
      observationBudgetMs: 2000,
      observationDeadline: timerObservationDeadline,
    }),
  ).toMatchObject([{ services: ["web"] }]);
});

test("a second look that never ends is given up well before rig stops waiting for the reply", async () => {
  const steady = observations();
  let looks = 0;
  const started = performance.now();
  expect(
    await oldWrappers({
      targetBusy: idle,
      store: {
        read: async () => ({ targets: [target("shop", "stable", ["web"])] }),
      } as never,
      observations: {
        ...steady,
        process: async (...asked) =>
          ++looks === 1
            ? await steady.process(...asked)
            : await new Promise(() => {}),
      },
      observationBudgetMs: 2000,
      observationDeadline: timerObservationDeadline,
    }),
  ).toEqual([]);
  expect(performance.now() - started).toBeLessThan(1800);
});

/** Lists a Target's one Service, acting in `during` while its wrapper is being read, or its process looked at again. */
async function listedAfter(
  during: (world: {
    targets: TargetRecord[];
    process: { state: string; pid?: number; incarnation?: string };
    unreadable: boolean;
    building: boolean;
  }) => void,
  when: "wrapper read" | "second look" = "wrapper read",
) {
  const world = {
    targets: [target("shop", "stable", ["web"])],
    process: { state: "running", pid: 7, incarnation: "start-1" },
    unreadable: false,
    building: false,
  };
  let looks = 0;
  return await oldWrappers({
    targetBusy: () => world.building,
    store: {
      read: async () => {
        if (world.unreadable) throw new Error("unreadable");
        return { targets: [...world.targets] };
      },
    } as never,
    observations: {
      process: async () => {
        const observed = { ...world.process };
        if (++looks === 2 && when === "second look") during(world);
        return observed;
      },
      oldWrapper: async () => {
        if (when === "wrapper read") during(world);
        return true;
      },
    } as Partial<ObservationEffects> as ObservationEffects,
    observationBudgetMs: 2000,
    observationDeadline: shortDeadline,
  });
}
test("what changed while wrappers were read is left out of the list", async () => {
  const entry = [
    {
      project: "shop",
      target: "stable",
      services: ["web"],
      restart: "rig restart stable --project shop",
    },
  ];
  expect(await listedAfter(() => {})).toEqual(entry);
  const changed = (extra: Partial<TargetRecord>) => () =>
    listedAfter((world) => {
      world.targets = [target("shop", "stable", ["web"], extra)];
    });
  const now =
    (process: { state: string; pid?: number; incarnation?: string }) => () =>
      listedAfter((world) => {
        world.process = process as typeof world.process;
      });
  for (const [what, list] of Object.entries({
    "stopped, its status file left behind": now({ state: "stopped" }),
    unobservable: now({ state: "unknown" }),
    "started again": now({ state: "running", pid: 8, incarnation: "start-2" }),
    "a deploy": changed({ recovery: {} as never }),
    "a destroy": changed({ destructionPending: true }),
    "a down under way": changed({ desired: "stopped" }),
    "its Target is gone": () =>
      listedAfter((world) => {
        world.targets = [];
      }),
    "its Service is gone": () =>
      listedAfter((world) => {
        world.targets = [target("shop", "stable", ["other"])];
      }),
  }))
    expect([what, await list()]).toEqual([what, []]);
  // A state no longer readable says nothing at all.
  expect(
    await listedAfter((world) => {
      world.unreadable = true;
    }),
  ).toBeUndefined();
});

test("a deploy that begins as late as the second look, recorded or not yet, keeps its Target off the list", async () => {
  expect(
    await listedAfter((world) => {
      world.building = true;
    }, "second look"),
  ).toEqual([]);
  expect(
    await listedAfter((world) => {
      world.targets = [
        target("shop", "stable", ["web"], { recovery: {} as never }),
      ];
    }, "second look"),
  ).toEqual([]);
});

test("a deploy that begins after the list was read, while doctor still works, keeps its Target out of the report", async () => {
  let deploying = false;
  let finish!: () => void;
  const checks = new Promise<void>((resolve) => (finish = resolve));
  let reads = 0;
  const reply = withOldWrapperList(
    {
      targetBusy: () => deploying,
      store: {
        read: async () => {
          reads++;
          return { targets: [target("shop", "stable", ["web"])] };
        },
      } as never,
      observations: observations(),
      observationBudgetMs: 2000,
      observationDeadline: controlledDeadline(),
    },
    async () => {
      await checks;
      return { ok: true, checks: [] };
    },
  );
  while (reads < 2) await Bun.sleep(1);
  await Bun.sleep(5);
  deploying = true;
  finish();
  expect(await reply).toEqual({ ok: true, checks: [], oldWrappers: [] });
});

test("a Target being stopped is not told to restart, in doctor or status", async () => {
  expect(
    await read([target("shop", "stable", ["web"], { desired: "stopped" })]),
  ).toEqual([]);
  const entered = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const w = await runtimeWorld({
    name: "old-wrappers-down",
    config: parseProjectConfig({
      name: "demo",
      services: { web: { command: "serve" } },
      targets: { working: true },
    }),
    supervisor: () => {
      const starting = startingSupervisor();
      return {
        ...starting,
        oldWrapper: async () => true,
        async stop(key, request) {
          entered.resolve();
          await finish.promise;
          return await starting.stop(key, request);
        },
      };
    },
    startsAt: "2026-12-02T08:00:00.000Z",
    readinessDeadlineMs: 300,
  });
  try {
    const runtime = w.open();
    const command = (action: "up" | "down" | "status") =>
      runtime.command({ action, project: "demo", target: "working" });
    const listed = async () =>
      ((await runtime.command({ action: "doctor" })) as DoctorReport)
        .oldWrappers;
    const components = async () =>
      (
        (await command("status")) as {
          targets: { components: ComponentReport[] }[];
        }
      ).targets[0]!.components.map((c) => [c.state, c.oldWrapper]);
    await runtime.command({ action: "init", repoPath: w.repo });
    await command("up");
    expect(await listed()).toMatchObject([{ services: ["web"] }]);
    expect(await components()).toEqual([["running", true]]);
    const down = command("down");
    await entered.promise;
    expect(await listed()).toEqual([]);
    expect(await components()).toEqual([["stopping", undefined]]);
    finish.resolve();
    await down;
  } finally {
    finish.resolve();
    await rm(w.root, { recursive: true, force: true });
  }
});

test("a state read that never ends leaves the list out before rig stops waiting for doctor's reply", async () => {
  const deadlines: { budgetMs: number; expire: () => void }[] = [];
  let reads = 0;
  const listing = oldWrappers({
    targetBusy: idle,
    store: {
      read: async () =>
        ++reads === 1
          ? { targets: [target("shop", "stable", ["web"])] }
          : await never(),
    } as never,
    observations: observations(),
    observationBudgetMs: 2000,
    observationDeadline: {
      schedule(budgetMs, expire) {
        deadlines.push({ budgetMs, expire });
        return () => {};
      },
    },
  });
  while (reads < 2) await Bun.sleep(1);
  expect(deadlines[0]!.budgetMs).toBeLessThan(DEFAULT_READ_DEADLINE_MS);
  deadlines[0]!.expire();
  expect(await listing).toBeUndefined();
});

test("doctor's wait for the list begins with the command, not once its Project is selected", async () => {
  const budgets: number[] = [];
  const w = await runtimeWorld({
    name: "old-wrappers-deadline",
    config: parseProjectConfig({
      name: "demo",
      services: { web: { command: "serve" } },
      targets: { working: true },
    }),
    supervisor: () => startingSupervisor(),
    startsAt: "2026-12-02T08:00:00.000Z",
    readinessDeadlineMs: 300,
    dependencies: () => ({
      observationDeadline: {
        schedule(budgetMs, expire) {
          budgets.push(budgetMs);
          return timerObservationDeadline.schedule(budgetMs, expire);
        },
      },
    }),
  });
  try {
    const runtime = w.open();
    await runtime.command({ action: "init", repoPath: w.repo });
    budgets.length = 0;
    const read = w.store.read.bind(w.store);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    w.store.read = async () => {
      await held;
      return await read();
    };
    const reply = runtime.command({ action: "doctor", project: "demo" });
    await Bun.sleep(20);
    // No state was read yet, so no Project is selected.
    expect(budgets).toHaveLength(1);
    expect(budgets[0]!).toBeLessThan(DEFAULT_READ_DEADLINE_MS);
    release();
    expect(await reply).toMatchObject({ project: "demo", oldWrappers: [] });
  } finally {
    await rm(w.root, { recursive: true, force: true });
  }
});

test("a wrapper read that never ends changes nothing status and doctor say of the Services' health", async () => {
  const w = await runtimeWorld({
    name: "old-wrappers",
    config: parseProjectConfig({
      name: "demo",
      services: { web: { command: "serve" }, api: { command: "serve" } },
      targets: { working: true },
    }),
    supervisor: () => startingSupervisor(),
    startsAt: "2026-12-02T08:00:00.000Z",
    readinessDeadlineMs: 300,
    wrapEffects: (effects) => ({
      ...effects,
      observations: {
        ...effects.observations,
        oldWrapper: (_target, component) =>
          component.name === "web" ? never() : Promise.resolve(true),
      },
    }),
    dependencies: () => ({ observationBudgetMs: 50 }),
  });
  try {
    const runtime = w.open();
    await runtime.command({ action: "init", repoPath: w.repo });
    await runtime.command({ action: "up", project: "demo", target: "working" });
    const status = (await runtime.command({
      action: "status",
      project: "demo",
    })) as { targets: { components: ComponentReport[] }[] };
    expect(
      status.targets[0]!.components.map((c) => [c.name, c.state, c.oldWrapper]),
    ).toEqual([
      ["web", "running", undefined],
      ["api", "running", true],
    ]);
    const doctor = (await runtime.command({
      action: "doctor",
      project: "demo",
    })) as DoctorReport;
    expect(
      doctor.checks.filter((check) => /^working\/(web|api)$/.test(check.name)),
    ).toEqual([
      { name: "working/web", ok: true, message: "Component is running." },
      { name: "working/api", ok: true, message: "Component is running." },
    ]);
    expect(doctor.oldWrappers).toMatchObject([{ services: ["api"] }]);
  } finally {
    await rm(w.root, { recursive: true, force: true });
  }
});
/** Runs whatever it is asked to start. */
function startingSupervisor(): Supervisor {
  const processes = new Map<string, ProcessObservation>();
  return {
    observe: async (key) => processes.get(key) ?? { state: "stopped" },
    async ensureRunning({ key, incarnation }) {
      processes.set(key, {
        state: "running",
        pid: 6000 + processes.size,
        incarnation,
      });
      return { outcome: "started" };
    },
    async stop(key) {
      processes.delete(key);
      return { outcome: "stopped" };
    },
    async shutdown() {},
    async detach() {},
  };
}
