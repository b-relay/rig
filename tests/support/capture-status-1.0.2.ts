/* What rigd 1.0.2 reads a capture wrapper's status file with, as `git show v1.0.2:src/providers/capture-status.ts` prints it
 * without its descriptions: a rigd rolled back to it still starts Services with, and reads the status of, today's wrapper.
 * CI checks out no tags, so it is kept here rather than read from Git. */
import { z } from "zod";
export const statusSchema = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("running"),
    pid: z.number().int().positive(),
  }),
  z.object({
    state: z.literal("failed"),
    message: z.string(),
  }),
  z.object({
    state: z.literal("stopped"),
    pid: z.number().int().positive(),
    message: z.string(),
  }),
]);
