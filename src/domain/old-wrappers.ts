import { z } from "zod";

/** A Target with Services whose capture wrapper runs older code than rigd's, and the command that replaces those wrappers. */
export const oldWrapperTargetSchema = z
  .object({
    project: z.string().describe("The Project the Target belongs to."),
    target: z
      .string()
      .describe("The Target's name: working, stable or a Preview's name."),
    services: z
      .array(z.string())
      .describe("Its running Services whose capture wrapper runs old code."),
    restart: z
      .string()
      .describe(
        "The command that replaces those wrappers. It restarts every Service of the Target.",
      ),
  })
  .passthrough();
export type OldWrapperTarget = z.infer<typeof oldWrapperTargetSchema>;
