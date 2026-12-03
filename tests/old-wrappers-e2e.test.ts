import { expect, test } from "bun:test";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { rigFixture } from "./support/rig-fixture";

const SERVER = `Bun.serve({ hostname: "127.0.0.1", port: Number(process.env.PORT), fetch: () => new Response("ok") });\n`;

test("Services that run under an old capture wrapper show in status, doctor and rigd install until they are restarted", async () => {
  const f = await rigFixture();
  try {
    const run = `exec '${process.execPath}' server.ts`;
    await writeFile(join(f.repo, "server.ts"), SERVER);
    await writeFile(
      join(f.repo, "rig.yaml"),
      `name: demo
targets: { stable: true }
services:
  db:
    command: ${run}
    ports: { http: auto }
    environment: { PORT: "\${port}" }
    watch: []
  web:
    command: ${run}
    ports: { http: auto }
    environment: { PORT: "\${port}" }
jobs:
  nightly:
    command: sleep 300
    schedule: "17 3 * * *"
`,
    );
    await f.git(["init", "-b", "main"]);
    await f.commit();
    expect(await f.rigd(["install"])).toMatchObject({ code: 0 });
    expect(await f.rig(["init"])).toMatchObject({ code: 0 });
    expect(await f.rig(["deploy", "stable"])).toMatchObject({ code: 0 });
    expect(await f.rig(["run", "nightly", "stable"])).toMatchObject({
      code: 0,
    });
    const doctor = async () => {
      const { code, stdout } = await f.rig(["doctor", "--json"]);
      const { ok, oldWrappers } = JSON.parse(stdout);
      return { code, ok, oldWrappers };
    };
    const listed = (services: string[]) => [
      {
        project: "demo",
        target: "stable",
        services,
        restart: "rig restart stable --project demo",
      },
    ];
    const current = await doctor();
    expect(current.oldWrappers).toEqual([]);
    const status = async () => (await f.rig(["status"])).stdout;
    expect(await status()).not.toContain("capture wrapper");

    /** Every wrapper that runs, the job run's included, becomes one from before revisions. */
    const age = async () => {
      const capture = join(f.root, "capture");
      let aged = 0;
      for (const name of await readdir(capture)) {
        if (!name.endsWith(".status.json")) continue;
        const { revision: _, ...rest } = JSON.parse(
          await readFile(join(capture, name), "utf8"),
        );
        await writeFile(join(capture, name), JSON.stringify(rest));
        aged++;
      }
      expect(aged).toBe(3);
    };
    await age();
    // Advice: doctor passes or fails, and exits, as it did.
    expect(await doctor()).toEqual({
      ...current,
      oldWrappers: listed(["db", "web"]),
    });
    expect((await status()).match(/^ {4}Old capture wrapper; /gm)).toHaveLength(
      2,
    );
    // From outside any Project too.
    const outside = (await f.rig(["doctor"], f.base)).stdout;
    expect(outside).toContain("Project checks were skipped");
    expect(outside).toEndWith(
      "  demo\n    stable: db, web\n      rig restart stable --project demo\n",
    );

    // A deploy keeps db under the wrapper it has, and gives web a new one.
    await writeFile(join(f.repo, "server.ts"), `// v2\n${SERVER}`);
    await f.commit();
    expect((await f.rig(["deploy", "stable"])).stdout).toContain("kept db");
    expect((await doctor()).oldWrappers).toEqual(listed(["db"]));

    // An upgrade replaces rigd and leaves the Services running; the install that does it ends with the list.
    const record = join(f.root, "daemon", "install.json");
    const installation = JSON.parse(await readFile(record, "utf8"));
    await writeFile(
      record,
      JSON.stringify({ ...installation, version: "1.0.2+000000000000" }),
    );
    const replaced = await f.rigd(["install"]);
    expect(replaced.code).toBe(0);
    expect(replaced.stdout).toContain("(replaced rigd 1.0.2+000000000000");
    expect(replaced.stdout).not.toContain("Warning: Services");
    expect(replaced.stdout).toEndWith(
      "  demo\n    stable: db\n      rig restart stable --project demo\n",
    );
    const unchanged = await f.rigd(["install"]);
    expect(unchanged.stdout).not.toContain("capture wrapper");

    // The command it names replaces the wrapper.
    const { restart } = (await doctor()).oldWrappers[0];
    expect(await f.rig(restart.split(" ").slice(1))).toMatchObject({ code: 0 });
    expect((await doctor()).oldWrappers).toEqual([]);

    // A stopped Service has no wrapper to replace, whatever its last one left.
    await age();
    expect(await f.rig(["down", "stable"])).toMatchObject({ code: 0 });
    expect((await doctor()).oldWrappers).toEqual([]);
    expect(await status()).not.toContain("capture wrapper");
  } finally {
    await f.cleanup();
  }
}, 120000);
