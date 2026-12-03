import { expect, test } from "bun:test";
import { renderResult, renderStatus } from "../src/cli/output";
import { generatedPreviewName } from "../src/domain/target-selector";
import type { TargetRecord } from "../src/domain/runtime";
import { oldWrappers } from "../src/runtime/old-wrappers";
import { unresolvedRecoveryReport } from "../src/runtime/recorded-status";
import { observeTargets, type ObservationEffects } from "../src/runtime/status";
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
    process: async (_target, component) => ({ state: state(component.name) }),
    oldWrapper: async (_target, component) => component.name !== "current",
    artifact: async () => "installed",
    health: async () => ({ ready: true }),
  }) as Partial<ObservationEffects> as ObservationEffects;
const read = (targets: TargetRecord[], effects = observations()) =>
  oldWrappers({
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
  const [report] = await observeTargets(
    [target("shop", "stable", ["web", "current", "down"])],
    observations((service) => (service === "down" ? "stopped" : "running")),
    2000,
    controlledDeadline(),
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
