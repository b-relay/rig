import type { ManagedComponent } from "../config/types";
import type { OldWrapperTarget } from "../domain/old-wrappers";
import { rigCommand } from "../domain/rig-command";
import type { TargetRecord } from "../domain/runtime";
import { boundedObservations } from "./bounded-observations";
import type { RuntimeDependencies } from "./contracts";
import type { DoctorReport } from "./doctor";
import type { OperationCoordinator } from "./operation-coordinator";
import type { TargetReport } from "./status";

type Deps = Pick<
  RuntimeDependencies,
  "observations" | "observationBudgetMs" | "observationDeadline"
>;
/** `targetBusy`: whether an Operation that may start or stop a Service holds or waits for a Target. */
type ListDeps = Deps &
  Pick<RuntimeDependencies, "store"> &
  Pick<OperationCoordinator, "targetBusy">;
interface Service {
  readonly target: TargetRecord;
  readonly component: ManagedComponent;
}
/** The most a reply waits for wrappers' revisions: advice never uses up the time a read has. */
const WRAPPER_READ_MS = 500;
/** The most it waits to see that their Services still run: long enough for a busy Host's probes, and short enough that all
 * the looks together leave rig's reply deadline room. */
const SECOND_LOOK_MS = 1000;

/** The most the whole Host list takes, its state reads included; past it the list is left out, so it never holds up doctor. */
const LIST_MS = 4000;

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

/** A listed Target, with its record so it can be judged again when the list is used. */
interface Listed {
  readonly target: TargetRecord;
  readonly entry: OldWrapperTarget;
}
/** The doctor report `doctor` makes, with the Host's old wrappers. Both begin now, so whatever time selecting a Project takes
 * is time the list has too, and the list never takes rig's whole wait for the reply. The list may be ready first, so a Target
 * an Operation has taken since is dropped from it. */
export async function withOldWrapperList(
  deps: ListDeps,
  doctor: () => Promise<DoctorReport>,
): Promise<DoctorReport> {
  const reading = readOldWrappers(deps);
  const report = await doctor();
  const listed = await reading;
  return listed
    ? {
        ...report,
        oldWrappers: listed
          .filter(({ target }) => !deps.targetBusy(target))
          .map(({ entry }) => entry),
      }
    : report;
}
/** The running Services on the Host whose capture wrapper runs older code than this rigd's, by Project and Target. Job runs
 * use wrappers too, but end by themselves, so they are left out. So is a Target not meant to run, one that an Operation may
 * be starting or stopping, or one whose restart rigd refuses now, with a deploy unresolved or a destruction unfinished: that
 * goes first, and its own check or warning says how. A stopped Service leaves its status file behind, so what is found old is looked at again, and
 * state is read last: one that changed, or cannot be seen still running, is left out too. Reads only. Never rejects:
 * undefined when runtime state cannot be read, or the whole list takes too long. */
export async function oldWrappers(
  deps: ListDeps,
): Promise<OldWrapperTarget[] | undefined> {
  return (await readOldWrappers(deps))?.map(({ entry }) => entry);
}
async function readOldWrappers(deps: ListDeps): Promise<Listed[] | undefined> {
  const [result] = await boundedObservations(
    [() => listOldWrappers(deps)],
    LIST_MS,
    deps.observationDeadline,
  );
  return result?.kind === "completed" ? result.value : undefined;
}
async function listOldWrappers(deps: ListDeps): Promise<Listed[]> {
  const { observations, store } = deps;
  const restartable = (targets: readonly TargetRecord[]) =>
    targets.filter(
      (target) =>
        target.desired === "running" &&
        !target.recovery &&
        !target.destructionPending &&
        !deps.targetBusy(target),
    );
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
  const again = await answers(
    old,
    process,
    Math.min(deps.observationBudgetMs, SECOND_LOOK_MS),
    deps,
  );
  const listed = old.filter(
    ({ observed }, index) =>
      again[index]?.state === "running" &&
      again[index].pid === observed.pid &&
      again[index].incarnation === observed.incarnation,
  );
  // Last, so an Operation that began during the looks is seen.
  return restartable((await store.read()).targets)
    .flatMap((target): Listed[] => {
      const services = managedServices([target])
        .filter(({ component }) =>
          listed.some(
            (service) =>
              service.target.id === target.id &&
              service.target.desired === target.desired &&
              service.component.name === component.name,
          ),
        )
        .map(({ component }) => component.name);
      return services.length
        ? [
            {
              target,
              entry: {
                project: target.plan.project,
                target: target.name,
                services,
                restart: rigCommand("restart", { target }),
              },
            },
          ]
        : [];
    })
    .sort((a, b) => a.entry.project.localeCompare(b.entry.project));
}
