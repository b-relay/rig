import type { ManagedComponent } from "../config/types";
import type { OldWrapperTarget } from "../domain/old-wrappers";
import { rigCommand } from "../domain/rig-command";
import type { TargetRecord } from "../domain/runtime";
import { boundedObservations } from "./bounded-observations";
import type { RuntimeDependencies } from "./contracts";
import type { TargetReport } from "./status";

type Deps = Pick<
  RuntimeDependencies,
  "observations" | "observationBudgetMs" | "observationDeadline"
>;
interface Service {
  readonly target: TargetRecord;
  readonly component: ManagedComponent;
}
/** The most a reply waits for wrappers' revisions: advice never uses up the time a read has. */
const WRAPPER_READ_MS = 500;
/** The most it waits to see that their Services still run: long enough for a busy Host's probes, and short enough that all
 * the looks together leave rig's reply deadline room. */
const SECOND_LOOK_MS = 1000;

/** What `read` answers for each item within `budgetMs`; undefined for one that failed or did not answer in time. */
async function answers<T, R>(
  items: readonly T[],
  read: (item: T, signal: AbortSignal) => Promise<R>,
  budgetMs: number,
  deps: Pick<Deps, "observationDeadline">,
): Promise<(R | undefined)[]> {
  const results = await boundedObservations(
    items.map((item) => (signal: AbortSignal) => read(item, signal)),
    budgetMs,
    deps.observationDeadline,
  );
  return results.map((result) =>
    result.kind === "completed" ? result.value : undefined,
  );
}
/** Those of `services`, each seen running, whose capture wrapper runs old code. */
async function withOldWrapper<S extends Service>(
  services: readonly S[],
  deps: Deps,
): Promise<S[]> {
  const { observations } = deps;
  if (!observations.oldWrapper) return [];
  const old = await answers(
    services,
    ({ target, component }) => observations.oldWrapper!(target, component),
    Math.min(deps.observationBudgetMs, WRAPPER_READ_MS),
    deps,
  );
  return services.filter((_, index) => old[index]);
}
function managedServices(targets: readonly TargetRecord[]): Service[] {
  return targets.flatMap((target) =>
    target.plan.components.flatMap((component) =>
      component.kind === "managed" ? [{ target, component }] : [],
    ),
  );
}

/** The reports of `targets`, in the same order, with each Service they say runs marked when its wrapper is old. Read once
 * the reports are made, so it changes nothing else they say. */
export async function withOldWrapperMarks(
  targets: readonly TargetRecord[],
  reports: readonly TargetReport[],
  deps: Deps,
): Promise<TargetReport[]> {
  const running = managedServices(targets).flatMap((service) => {
    const report = reports[targets.indexOf(service.target)]?.components.find(
      (component) => component.name === service.component.name,
    );
    // Only the report of a running process has its pid.
    return report?.pid === undefined ? [] : [{ ...service, report }];
  });
  const old = new Set(
    (await withOldWrapper(running, deps)).map(({ report }) => report),
  );
  return reports.map((report) => ({
    ...report,
    components: report.components.map((component) =>
      old.has(component) ? { ...component, oldWrapper: true } : component,
    ),
  }));
}

/** The running Services on the Host whose capture wrapper runs older code than this rigd's, by Project and Target. Job runs
 * use wrappers too, but end by themselves, so they are left out. So is a Target whose restart rigd refuses now, with a
 * deploy under way or unresolved or a destruction unfinished: that goes first, and its own check or warning says how.
 * A stopped Service leaves its status file behind, so what is found old is looked at again: one that changed, or cannot be
 * seen still running, is left out too. Reads only. Never rejects: undefined when runtime state cannot be read. */
export async function oldWrappers(
  deps: Deps & Pick<RuntimeDependencies, "store">,
): Promise<OldWrapperTarget[] | undefined> {
  const { observations, store } = deps;
  try {
    const first = managedServices(restartable((await store.read()).targets));
    if (!observations.oldWrapper) return [];
    const process = ({ target, component }: Service, signal: AbortSignal) =>
      observations.process(target, component, signal);
    const seen = await answers(first, process, deps.observationBudgetMs, deps);
    const old = await withOldWrapper(
      first.flatMap((service, index) =>
        seen[index]?.state === "running"
          ? [{ ...service, observed: seen[index] }]
          : [],
      ),
      deps,
    );
    if (!old.length) return [];
    const targets = restartable((await store.read()).targets);
    const still = managedServices(targets).flatMap((service) => {
      const before = old.find(
        ({ target, component }) =>
          target.id === service.target.id &&
          target.desired === service.target.desired &&
          component.name === service.component.name,
      );
      return before ? [{ ...service, observed: before.observed }] : [];
    });
    const again = await answers(
      still,
      process,
      Math.min(deps.observationBudgetMs, SECOND_LOOK_MS),
      deps,
    );
    const listed = still.filter(
      ({ observed }, index) =>
        again[index]?.state === "running" &&
        again[index].pid === observed.pid &&
        again[index].incarnation === observed.incarnation,
    );
    return targets
      .flatMap((target): OldWrapperTarget[] => {
        const services = listed.flatMap((service) =>
          service.target === target ? [service.component.name] : [],
        );
        return services.length
          ? [
              {
                project: target.plan.project,
                target: target.name,
                services,
                restart: rigCommand("restart", { target }),
              },
            ]
          : [];
      })
      .sort((a, b) => a.project.localeCompare(b.project));
  } catch {
    return undefined;
  }
}
/** Pure: the Targets rigd would restart now. */
function restartable(targets: readonly TargetRecord[]): TargetRecord[] {
  return targets.filter(
    (target) => !target.recovery && !target.destructionPending,
  );
}
