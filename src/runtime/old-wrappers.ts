import type { OldWrapperTarget } from "../domain/old-wrappers";
import { rigCommand } from "../domain/rig-command";
import type { RuntimeState } from "../domain/runtime";
import { boundedObservations } from "./bounded-observations";
import type { RuntimeDependencies } from "./contracts";

/** The running Services on the Host whose capture wrapper runs older code than this rigd's, by Project and Target. Job runs
 * use wrappers too, but end by themselves, so they are left out. So is a Target whose restart rigd refuses now, with a
 * deploy under way or unresolved or a destruction unfinished: that goes first, and its own check or warning says how.
 * Reads only; a Service that cannot be read is left out. Never rejects: undefined when runtime state cannot be read. */
export async function oldWrappers(
  deps: Pick<
    RuntimeDependencies,
    "store" | "observations" | "observationBudgetMs" | "observationDeadline"
  >,
): Promise<OldWrapperTarget[] | undefined> {
  const { observations } = deps;
  let targets: RuntimeState["targets"];
  try {
    targets = (await deps.store.read()).targets;
  } catch {
    return undefined;
  }
  if (!observations.oldWrapper) return [];
  const services = targets
    .filter((target) => !target.recovery && !target.destructionPending)
    .flatMap((target) =>
      target.plan.components.flatMap((component) =>
        component.kind === "managed" ? [{ target, component }] : [],
      ),
    );
  const observed = await boundedObservations(
    services.map(({ target, component }) => async (signal: AbortSignal) => {
      const { state } = await observations.process(target, component, signal);
      return (
        state === "running" &&
        (await observations.oldWrapper!(target, component))
      );
    }),
    deps.observationBudgetMs,
    deps.observationDeadline,
  );
  const old = services.filter((_, index) => {
    const result = observed[index]!;
    return result.kind === "completed" && result.value;
  });
  return targets
    .flatMap((target): OldWrapperTarget[] => {
      const names = old.flatMap((service) =>
        service.target === target ? [service.component.name] : [],
      );
      return names.length
        ? [
            {
              project: target.plan.project,
              target: target.name,
              services: names,
              restart: rigCommand("restart", { target }),
            },
          ]
        : [];
    })
    .sort((a, b) => a.project.localeCompare(b.project));
}
