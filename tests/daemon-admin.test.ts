import { test, expect } from "bun:test";
import {
  mkdtemp,
  rm,
  writeFile,
  readFile,
  mkdir,
  stat,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DaemonAdmin } from "../src/daemon/admin";
import { processExists } from "../src/daemon/host";
import { acquireProcessLock } from "../src/adapters/process-lock";

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

test("an empty daemon command fails before acquiring a startup log", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-invalid-"));
  try {
    const admin = new DaemonAdmin({
      root,
      command: [],
      mode: "process",
      userHome: root,
    });
    await expect(admin.install()).rejects.toMatchObject({
      code: "DAEMON_COMMAND",
    });
    await expect(
      readFile(join(root, "daemon", "startup.log")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("daemon install starts a real service; status notices exit; uninstall preserves project state", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-"));
  const script = join(root, "child.ts");
  const hostModule = join(import.meta.dir, "../src/daemon/host.ts");
  await writeFile(
    script,
    `import { runDaemonHost } from ${JSON.stringify(hostModule)}; await runDaemonHost({root:process.env.RIG_ROOT!,handle:async()=>({ready:true}),shutdown:async()=>{},port:0});`,
  );
  const admin = new DaemonAdmin({
    root,
    command: [process.execPath, script],
    mode: "process",
    userHome: root,
  });
  try {
    await admin.install();
    expect(await admin.status()).toMatchObject({
      installed: true,
      running: true,
      reachable: true,
    });
    await writeFile(join(root, "precious-data"), "preserve me");
    await admin.uninstall();
    expect(await admin.status()).toMatchObject({
      installed: false,
      running: false,
      reachable: false,
    });
    expect(await readFile(join(root, "precious-data"), "utf8")).toBe(
      "preserve me",
    );
  } finally {
    await admin.uninstall().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
}, 15000);

test("a cleanly stopped daemon uninstalls without a running rigd: the installation and its credential are removed", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-stopped-"));
  const script = join(root, "child.ts");
  const hostModule = join(import.meta.dir, "../src/daemon/host.ts");
  await writeFile(
    script,
    `import { runDaemonHost } from ${JSON.stringify(hostModule)}; await runDaemonHost({root:process.env.RIG_ROOT!,handle:async()=>({ready:true}),shutdown:async()=>{},port:0});`,
  );
  const admin = new DaemonAdmin({
    root,
    command: [process.execPath, script],
    mode: "process",
    userHome: root,
  });
  try {
    await admin.install();
    const address = JSON.parse(
      await readFile(join(root, "daemon", "address.json"), "utf8"),
    ) as { pid: number };
    process.kill(address.pid, "SIGTERM");
    const deadline = Date.now() + 5000;
    while (processExists(address.pid) && Date.now() < deadline)
      await Bun.sleep(50);
    expect(processExists(address.pid)).toBe(false);
    expect(await admin.status()).toMatchObject({
      installed: true,
      running: false,
      reachable: false,
    });
    expect(await admin.uninstall()).toMatchObject({
      outcome: "uninstalled",
      installed: false,
      running: false,
    });
    await expect(
      readFile(join(root, "daemon", "install.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
    await expect(
      readFile(join(root, "auth", "control-plane.token")),
    ).rejects.toMatchObject({ code: "ENOENT" });
    expect(await admin.status()).toMatchObject({
      installed: false,
      running: false,
      reachable: false,
    });
  } finally {
    await admin.uninstall().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
}, 15000);
test("a reachable daemon whose install record is missing is adopted by install and stopped by uninstall", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-unmarked-"));
  const script = join(root, "child.ts");
  const hostModule = join(import.meta.dir, "../src/daemon/host.ts");
  await writeFile(
    script,
    `import { runDaemonHost } from ${JSON.stringify(hostModule)}; await runDaemonHost({root:process.env.RIG_ROOT!,handle:async()=>({ready:true}),shutdown:async()=>{},port:0});`,
  );
  const admin = new DaemonAdmin({
    root,
    command: [process.execPath, script],
    mode: "process",
    userHome: root,
  });
  try {
    await admin.install();
    await rm(join(root, "daemon", "install.json"));
    expect(await admin.status()).toMatchObject({
      installed: false,
      running: true,
      reachable: true,
    });
    expect(await admin.install()).toMatchObject({
      outcome: "installed",
      installed: true,
      reachable: true,
    });
    expect(
      JSON.parse(await readFile(join(root, "daemon", "install.json"), "utf8")),
    ).toMatchObject({ mode: "process" });
    await rm(join(root, "daemon", "install.json"));
    const address = JSON.parse(
      await readFile(join(root, "daemon", "address.json"), "utf8"),
    ) as { pid: number };
    expect(await admin.uninstall()).toMatchObject({
      outcome: "uninstalled",
      installed: false,
      running: false,
    });
    expect(processExists(address.pid)).toBe(false);
    expect(await admin.status()).toMatchObject({
      installed: false,
      running: false,
      reachable: false,
    });
  } finally {
    await admin.uninstall().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
}, 15000);
test("a process-mode install gives rigd the login basics plus its own variables, never the installer's secrets", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-env-"));
  const script = join(root, "child.ts");
  await writeFile(
    script,
    `import { runDaemonHost } from ${JSON.stringify(join(import.meta.dir, "../src/daemon/host.ts"))}; import {writeFile} from 'node:fs/promises'; await writeFile(process.env.RIG_ROOT+'/env.json', JSON.stringify(process.env)); await runDaemonHost({root:process.env.RIG_ROOT!,handle:async()=>({ready:true}),shutdown:async()=>{},port:0});`,
  );
  const admin = new DaemonAdmin({
    root,
    command: [process.execPath, script],
    mode: "process",
    userHome: root,
  });
  process.env.RIG_TEST_INSTALLER_SECRET = "hunter2";
  try {
    await admin.install();
    const env = JSON.parse(
      await readFile(join(root, "env.json"), "utf8"),
    ) as Record<string, string>;
    expect(env).not.toHaveProperty("RIG_TEST_INSTALLER_SECRET");
    expect(env).toMatchObject({
      RIG_ROOT: root,
      RIG_DAEMON_CHILD: "1",
      PATH: process.env.PATH!,
      HOME: process.env.HOME!,
    });
  } finally {
    delete process.env.RIG_TEST_INSTALLER_SECRET;
    await admin.uninstall().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
}, 15000);

test("installation is reachable while initial Target reconciliation is still pending", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-slow-"));
  const script = join(root, "child.ts");
  await writeFile(
    script,
    `import { runDaemonHost } from ${JSON.stringify(join(import.meta.dir, "../src/daemon/host.ts"))}; await runDaemonHost({root:process.env.RIG_ROOT!,handle:async()=>({ready:true}),start:async()=>{await new Promise(()=>{})},shutdown:async()=>{},port:0});`,
  );
  const admin = new DaemonAdmin({
    root,
    command: [process.execPath, script],
    mode: "process",
    userHome: root,
  });
  try {
    expect(await admin.install()).toMatchObject({
      running: true,
      reachable: true,
    });
    await admin.uninstall();
  } finally {
    try {
      const owner = JSON.parse(
        await readFile(join(root, "daemon", "owner.json"), "utf8"),
      );
      process.kill(owner.pid, "SIGKILL");
    } catch {}
    await rm(root, { recursive: true, force: true });
  }
}, 10000);

test("status treats a dead recorded pid as a stopped daemon without contacting its port", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-stale-"));
  const received: string[] = [];
  const foreign = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      received.push(request.headers.get("authorization") ?? "none");
      return Response.json({
        instanceId: "fixture",
        pid: 2147483647,
        running: true,
      });
    },
  });
  try {
    await mkdir(join(root, "daemon"), { recursive: true });
    await mkdir(join(root, "auth"), { recursive: true });
    await writeFile(
      join(root, "daemon", "address.json"),
      JSON.stringify({
        port: foreign.port,
        pid: 2147483647,
        instanceId: "fixture",
      }),
    );
    await writeFile(join(root, "auth", "control-plane.token"), "secret");
    const admin = new DaemonAdmin({
      root,
      command: [process.execPath, "unused"],
      mode: "process",
      userHome: root,
    });
    expect(await admin.status()).toEqual({
      installed: false,
      running: false,
      reachable: false,
    });
    expect(received).toEqual([]);
  } finally {
    await foreign.stop(true);
    await rm(root, { recursive: true, force: true });
  }
});

test("reinstalling with no daemon running rotates the control-plane token", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-rotate-"));
  const admin = new DaemonAdmin({
    root,
    command: [process.execPath, await daemonScript(root)],
    mode: "process",
    userHome: root,
  });
  const tokenPath = join(root, "auth", "control-plane.token");
  try {
    await admin.install();
    const first = await readFile(tokenPath, "utf8");
    expect(await admin.install()).toMatchObject({ outcome: "unchanged" });
    expect(await readFile(tokenPath, "utf8")).toBe(first);
    // The daemon dies without cleaning up; its address record goes stale.
    const address = JSON.parse(
      await readFile(join(root, "daemon", "address.json"), "utf8"),
    ) as { pid: number };
    process.kill(address.pid, "SIGKILL");
    while (processExists(address.pid)) await Bun.sleep(20);
    expect(await admin.status()).toMatchObject({
      running: false,
      reachable: false,
    });
    await admin.install();
    expect(await readFile(tokenPath, "utf8")).not.toBe(first);
    expect(await admin.status()).toMatchObject({ reachable: true });
  } finally {
    await admin.uninstall().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
}, 20000);

test("owner evidence recorded without process identity names the files to remove, and uninstall refuses to signal the pid", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-owner-"));
  try {
    await mkdir(join(root, "daemon"));
    const owner = join(root, "daemon", "owner.json");
    await writeFile(
      owner,
      JSON.stringify({ pid: process.pid, instanceId: crypto.randomUUID() }),
    );
    const admin = new DaemonAdmin({
      root,
      command: [],
      mode: "process",
      userHome: root,
    });
    expect(await admin.status()).toEqual({
      installed: false,
      running: true,
      reachable: false,
      warnings: [expect.stringContaining(owner)],
    });
    await expect(admin.install()).rejects.toMatchObject({
      code: "DAEMON_UNREACHABLE",
      hint: expect.stringContaining(owner),
    });
    await writeFile(
      join(root, "daemon", "install.json"),
      JSON.stringify({ mode: "process", command: [] }),
    );
    await expect(admin.uninstall()).rejects.toMatchObject({
      code: "DAEMON_UNCERTAIN",
      hint: expect.stringContaining(owner),
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test("a recorded pid that now belongs to another process is a stopped daemon: nothing is contacted or signalled, and install and uninstall proceed", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-reused-"));
  const received: string[] = [];
  const foreign = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      received.push(request.headers.get("authorization") ?? "none");
      return Response.json({
        instanceId: "fixture",
        pid: process.pid,
        running: true,
      });
    },
  });
  try {
    await mkdir(join(root, "daemon"));
    await mkdir(join(root, "auth"));
    await writeFile(join(root, "auth", "control-plane.token"), "secret");
    const reused = {
      pid: process.pid,
      instanceId: crypto.randomUUID(),
      startedAt: "Thu Jan  1 00:00:00 1970",
    };
    await writeFile(join(root, "daemon", "owner.json"), JSON.stringify(reused));
    await writeFile(
      join(root, "daemon", "address.json"),
      JSON.stringify({ ...reused, port: foreign.port }),
    );
    const admin = new DaemonAdmin({
      root,
      command: [],
      mode: "process",
      userHome: root,
    });
    expect(await admin.status()).toEqual({
      installed: false,
      running: false,
      reachable: false,
    });
    expect(received).toEqual([]);
    // Past the liveness check: the next failure is the empty command.
    await expect(admin.install()).rejects.toMatchObject({
      code: "DAEMON_COMMAND",
    });
    await writeFile(
      join(root, "daemon", "install.json"),
      JSON.stringify({ mode: "process", command: [] }),
    );
    expect(await admin.uninstall()).toMatchObject({ outcome: "uninstalled" });
  } finally {
    await foreign.stop(true);
    await rm(root, { recursive: true, force: true });
  }
});
test("rigd startup reclaims a lease whose pid was reused, and refuses one recorded without identity by naming the file", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-lease-"));
  const script = join(root, "child.ts");
  await mkdir(join(root, "daemon"));
  await mkdir(join(root, "auth"));
  await writeFile(join(root, "auth", "control-plane.token"), "test-secret");
  await writeFile(
    script,
    `import { runDaemonHost } from ${JSON.stringify(join(import.meta.dir, "../src/daemon/host.ts"))}; await runDaemonHost({root:process.env.RIG_ROOT!,port:0,handle:async()=>({}),shutdown:async()=>{}});`,
  );
  const start = () =>
    Bun.spawn([process.execPath, script], {
      cwd: root,
      env: { ...process.env, RIG_ROOT: root },
      stdout: "ignore",
      stderr: "pipe",
    });
  const owner = join(root, "daemon", "owner.json");
  try {
    await writeFile(
      owner,
      JSON.stringify({ pid: process.pid, instanceId: crypto.randomUUID() }),
    );
    const refused = start();
    expect(await refused.exited).not.toBe(0);
    const stderr = await new Response(refused.stderr).text();
    expect(stderr).toContain("DAEMON_RUNNING");
    expect(stderr).toContain(owner);
    await writeFile(
      owner,
      JSON.stringify({
        pid: process.pid,
        instanceId: crypto.randomUUID(),
        startedAt: "Thu Jan  1 00:00:00 1970",
      }),
    );
    const child = start();
    try {
      const deadline = Date.now() + 10000;
      let address: { pid: number } | undefined;
      while (!address && Date.now() < deadline) {
        address = await readFile(join(root, "daemon", "address.json"), "utf8")
          .then((text) => JSON.parse(text) as { pid: number })
          .catch(() => undefined);
        if (!address) await Bun.sleep(50);
      }
      expect(address).toMatchObject({ pid: child.pid });
      expect(JSON.parse(await readFile(owner, "utf8"))).toMatchObject({
        pid: child.pid,
        startedAt: expect.stringMatching(/\d{4}$/),
      });
    } finally {
      child.kill();
      await child.exited;
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 20000);

test("corrupt ownership evidence refuses installation without replacing evidence", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-corrupt-"));
  try {
    await mkdir(join(root, "daemon"));
    await writeFile(join(root, "daemon", "owner.json"), "broken");
    const admin = new DaemonAdmin({
      root,
      command: [],
      mode: "process",
      userHome: root,
    });
    await expect(admin.install()).rejects.toMatchObject({
      code: "DAEMON_STATE",
    });
    expect(await readFile(join(root, "daemon", "owner.json"), "utf8")).toBe(
      "broken",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("failed daemon stop cancels uninstall quiescence and preserves installation", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-stop-"));
  const script = join(root, "child.ts");
  await writeFile(
    script,
    `import { runDaemonHost } from ${JSON.stringify(join(import.meta.dir, "../src/daemon/host.ts"))}; import {writeFile} from 'node:fs/promises'; await runDaemonHost({root:process.env.RIG_ROOT!,port:0,shutdown:async()=>{},handle:async(command)=>{if(command.action==='cancel-uninstall')await writeFile(process.env.RIG_ROOT+'/cancelled','yes');return {ready:true}}});process.removeAllListeners('SIGTERM');process.on('SIGTERM',()=>{});`,
  );
  const admin = new DaemonAdmin({
    root,
    command: [process.execPath, script],
    mode: "process",
    userHome: root,
    stopTimeoutMs: 100,
  });
  try {
    await admin.install();
    await expect(admin.uninstall()).rejects.toMatchObject({
      code: "DAEMON_STOP",
    });
    expect(await readFile(join(root, "cancelled"), "utf8")).toBe("yes");
    expect(await admin.status()).toEqual({
      installed: true,
      running: true,
      reachable: true,
      version: expect.any(String),
    });
  } finally {
    try {
      const owner = JSON.parse(
        await readFile(join(root, "daemon", "owner.json"), "utf8"),
      );
      process.kill(owner.pid, "SIGKILL");
    } catch {}
    await rm(root, { recursive: true, force: true });
  }
});

test("failed initial reconciliation shuts down and releases only owned daemon evidence", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-start-failure-"));
  const script = join(root, "child.ts");
  await mkdir(join(root, "auth"));
  await writeFile(join(root, "auth", "control-plane.token"), "test-secret");
  await writeFile(
    script,
    `import { runDaemonHost } from ${JSON.stringify(join(import.meta.dir, "../src/daemon/host.ts"))}; import {writeFile} from 'node:fs/promises'; await runDaemonHost({root:process.env.RIG_ROOT!,port:0,handle:async()=>({}),start:async()=>{throw new Error('reconciliation failure')},shutdown:async()=>{await writeFile(process.env.RIG_ROOT+'/shutdown','yes')}});`,
  );
  const child = Bun.spawn([process.execPath, script], {
    cwd: root,
    env: { ...process.env, RIG_ROOT: root },
    stdout: "ignore",
    stderr: "pipe",
  });
  try {
    expect(await child.exited).toBe(1);
    expect(await readFile(join(root, "shutdown"), "utf8")).toBe("yes");
    await expect(
      readFile(join(root, "daemon", "owner.json"), "utf8"),
    ).rejects.toMatchObject({ code: "ENOENT" });
    await expect(
      readFile(join(root, "daemon", "address.json"), "utf8"),
    ).rejects.toMatchObject({ code: "ENOENT" });
    expect(
      await readFile(join(root, "auth", "control-plane.token"), "utf8"),
    ).toBe("test-secret");
  } finally {
    child.kill();
    await child.exited;
    await rm(root, { recursive: true, force: true });
  }
});

test("rejected recovery readiness preserves daemon installation and credentials", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-recovery-"));
  const script = join(root, "child.ts");
  await writeFile(
    script,
    `import { runDaemonHost } from ${JSON.stringify(join(import.meta.dir, "../src/daemon/host.ts"))};
     import { RigError } from ${JSON.stringify(join(import.meta.dir, "../src/domain/errors.ts"))};
     import { access } from 'node:fs/promises';
     await runDaemonHost({root:process.env.RIG_ROOT!,port:0,shutdown:async()=>{},handle:async(command)=>{
       if(command.action==='prepare-uninstall') {
         try { await access(process.env.RIG_ROOT+'/recovered'); }
         catch { throw new RigError('DEPLOY_RECOVERY','Cannot uninstall rigd while Targets have unresolved deployment recovery.','Run rig down for each affected Target to finish recovery, then retry uninstall.'); }
       }
       return {ready:true};
     }});`,
  );
  const admin = new DaemonAdmin({
    root,
    command: [process.execPath, script],
    mode: "process",
    userHome: root,
  });
  try {
    await admin.install();
    const installationPath = join(root, "daemon", "install.json");
    const tokenPath = join(root, "auth", "control-plane.token");
    const installation = await readFile(installationPath, "utf8");
    const token = await readFile(tokenPath, "utf8");
    await expect(admin.uninstall()).rejects.toMatchObject({
      code: "DEPLOY_RECOVERY",
      hint: expect.stringContaining("rig down"),
    });
    expect(await admin.status()).toEqual({
      installed: true,
      running: true,
      reachable: true,
      version: expect.any(String),
    });
    expect(await readFile(installationPath, "utf8")).toBe(installation);
    expect(await readFile(tokenPath, "utf8")).toBe(token);
    await writeFile(join(root, "recovered"), "yes");
    await expect(admin.uninstall()).resolves.toMatchObject({
      outcome: "uninstalled",
      installed: false,
      running: false,
      reachable: false,
    });
  } finally {
    await writeFile(join(root, "recovered"), "yes");
    await admin.uninstall().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
}, 15000);

import { spawn, type ChildProcess } from "node:child_process";
import { symlink } from "node:fs/promises";
import { inspectHost } from "../src/adapters/host-inspection";
import { renderResult } from "../src/cli/output";
import { stableExecutablePath } from "../src/cli/entry-environment";

async function daemonScript(root: string): Promise<string> {
  const script = join(root, "child.ts");
  const hostModule = join(import.meta.dir, "../src/daemon/host.ts");
  await writeFile(
    script,
    `import { runDaemonHost } from ${JSON.stringify(hostModule)}; await runDaemonHost({root:process.env.RIG_ROOT!,handle:async()=>({ready:true,ok:true,checks:[],oldWrappers:[]}),shutdown:async()=>{},port:0});`,
  );
  return script;
}
/** Stands in for launchd: bootstrap starts the job's program, bootout stops it; nothing touches the real launchd. */
function fakeLaunchd(root: string, script: string, failure?: string) {
  const calls: string[][] = [];
  let child: ChildProcess | undefined;
  return {
    calls,
    async launchctl(args: readonly string[]) {
      calls.push([...args]);
      if (args[0] === "bootstrap") {
        if (failure) return { code: 5, stderr: failure };
        child = spawn(process.execPath, [script], {
          env: { ...process.env, RIG_ROOT: root, RIG_DAEMON_CHILD: "1" },
          detached: true,
          stdio: "ignore",
        });
        await new Promise((resolve) => child!.once("spawn", resolve));
        child.unref();
        return { code: 0, stderr: "" };
      }
      if (args[0] === "bootout") {
        if (!child)
          return { code: 3, stderr: "Boot-out failed: 3: No such process" };
        try {
          process.kill(child.pid!, "SIGTERM");
        } catch {}
        child = undefined;
        return { code: 0, stderr: "" };
      }
      return { code: 0, stderr: "" };
    },
  };
}
const label = (root: string) =>
  `com.b-relay.rigd.${Bun.hash(root).toString(16)}`;

test("launchd install is crash-only and throttled, and a failed bootstrap reports launchctl's reason and leaves nothing installed", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-launchd-"));
  const script = await daemonScript(root);
  const plist = join(root, "Library", "LaunchAgents", `${label(root)}.plist`);
  try {
    const broken = fakeLaunchd(
      root,
      script,
      "Bootstrap failed: 5: Input/output error",
    );
    const failing = new DaemonAdmin({
      root,
      command: [process.execPath, script],
      mode: "launchd",
      userHome: root,
      uid: 501,
      launchctl: broken.launchctl,
    });
    await expect(failing.install()).rejects.toMatchObject({
      code: "LAUNCHD",
      message: expect.stringContaining("Input/output error"),
      details: {
        code: 5,
        stderr: expect.stringContaining("Input/output error"),
      },
    });
    await expect(readFile(plist)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await failing.status()).toMatchObject({
      installed: false,
      running: false,
      reachable: false,
    });

    const launchd = fakeLaunchd(root, script);
    const admin = new DaemonAdmin({
      root,
      command: [process.execPath, script],
      mode: "launchd",
      userHome: root,
      uid: 501,
      launchctl: launchd.launchctl,
    });
    try {
      expect(await admin.install()).toMatchObject({
        outcome: "installed",
        reachable: true,
      });
      const content = await readFile(plist, "utf8");
      expect(content).toContain(
        "<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>",
      );
      expect(content).toContain(
        "<key>ThrottleInterval</key><integer>10</integer>",
      );
      expect(content).toContain(
        `<string>${process.execPath}</string><string>${script}</string>`,
      );
      expect(launchd.calls.at(-1)).toEqual(["bootstrap", "gui/501", plist]);
      expect(await admin.uninstall()).toMatchObject({
        outcome: "uninstalled",
        installed: false,
      });
      expect(launchd.calls.at(-1)).toEqual([
        "bootout",
        `gui/501/${label(root)}`,
      ]);
      await expect(readFile(plist)).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await launchd.launchctl(["bootout", `gui/501/${label(root)}`]);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a launchd job that never became reachable can be uninstalled and status names its missing executable", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-stuck-"));
  const plist = join(root, "Library", "LaunchAgents", `${label(root)}.plist`);
  try {
    await mkdir(join(root, "daemon"), { recursive: true });
    await mkdir(join(root, "Library", "LaunchAgents"), { recursive: true });
    const command = [join(root, "Cellar", "bun"), join(root, "rigd.ts")];
    const bun = join(root, "removed", "bun");
    await writeFile(
      join(root, "daemon", "install.json"),
      JSON.stringify({ mode: "launchd", command, bun }),
    );
    await writeFile(plist, "<plist/>");
    const launchd = fakeLaunchd(root, "");
    const admin = new DaemonAdmin({
      root,
      command,
      mode: "launchd",
      userHome: root,
      uid: 501,
      launchctl: launchd.launchctl,
    });
    const status = await admin.status();
    expect(status).toMatchObject({
      installed: true,
      running: false,
      reachable: false,
    });
    expect(status.warnings).toHaveLength(1);
    expect(status.warnings?.[0]).toContain(command[0]!);
    expect(renderResult("daemon-status", status)).toContain(
      `Warning: ${status.warnings?.[0]}`,
    );
    const doctor = (await inspectHost(root)).find(
      (check) => check.name === "daemon-executable",
    );
    expect(doctor).toMatchObject({ ok: false, reason: "missing-executable" });
    expect(doctor?.message).toContain(command[0]!);
    // The recorded bun for source-file Tools is gone too.
    expect(
      (await inspectHost(root)).find((check) => check.name === "tool-bun"),
    ).toMatchObject({
      ok: false,
      reason: "missing-executable",
      message: expect.stringContaining(bun),
      hint: expect.stringContaining("rigd install"),
    });

    expect(await admin.uninstall()).toMatchObject({
      outcome: "uninstalled",
      installed: false,
      warnings: [expect.stringContaining("not reachable")],
    });
    expect(launchd.calls).toEqual([["bootout", `gui/501/${label(root)}`]]);
    await expect(readFile(plist)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(
      readFile(join(root, "daemon", "install.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("doctor reports a recorded bun that is now a directory as tool-bun, and passes a runnable one", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-bun-dir-"));
  try {
    await mkdir(join(root, "daemon"), { recursive: true });
    const record = (bun: string) =>
      writeFile(
        join(root, "daemon", "install.json"),
        JSON.stringify({ mode: "process", command: [process.execPath], bun }),
      );
    // A directory is searchable, so an X_OK check alone would call it executable.
    const directory = join(root, "bun-dir");
    await mkdir(directory);
    await record(directory);
    expect(
      (await inspectHost(root)).find((check) => check.name === "tool-bun"),
    ).toMatchObject({
      ok: false,
      reason: "missing-executable",
      message: expect.stringContaining(directory),
    });
    await record(process.execPath);
    expect(
      (await inspectHost(root)).find((check) => check.name === "tool-bun"),
    ).toBeUndefined();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an installation record rigd cannot read is named with its repair by rigd status and doctor while rigd still serves, and that repair clears both", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-record-"));
  const script = join(root, "child.ts");
  const hostModule = join(import.meta.dir, "../src/daemon/host.ts");
  await writeFile(
    script,
    `import { runDaemonHost } from ${JSON.stringify(hostModule)}; await runDaemonHost({root:process.env.RIG_ROOT!,handle:async()=>({ready:true}),shutdown:async()=>{},port:0});`,
  );
  const admin = new DaemonAdmin({
    root,
    command: [process.execPath, script],
    mode: "process",
    userHome: root,
  });
  const path = join(root, "daemon", "install.json");
  const repair =
    "Delete it, then run rigd install, which records the rigd that is running, or starts one when none is.";
  const installation = async () =>
    (await inspectHost(root)).find(
      (check) => check.name === "daemon-installation",
    );
  try {
    await admin.install();
    expect(await installation()).toBeUndefined();
    for (const [damage, state, problem] of [
      ["not-json", "invalid", "is not valid JSON"],
      ['{"mode":"elsewhere"}', "invalid", "has an invalid value at mode"],
      [undefined, "unreadable", "cannot be read"],
    ] as const) {
      await rm(path, { recursive: true });
      // A directory in its place cannot be read as a file.
      await (damage === undefined ? mkdir(path) : writeFile(path, damage));
      const refusal = {
        code: "DAEMON_INSTALL_STATE",
        message: `The installation record ${path} is ${state}.`,
        hint: expect.stringMatching(
          new RegExp(`^${path} ${problem}.*\\. ${repair}$`),
        ),
      };
      const status = await admin.status();
      expect(status).toMatchObject({
        installed: true,
        running: true,
        reachable: true,
      });
      expect(status.warnings).toEqual([
        expect.stringMatching(
          new RegExp(
            `^The installation record ${path} is ${state}\\. ${path} ${problem}.*\\. ${repair}$`,
          ),
        ),
      ]);
      expect(await installation()).toEqual({
        name: "daemon-installation",
        ok: false,
        message: `${refusal.message} rigd install and rigd uninstall refuse to run until it is repaired.`,
        reason: "installation-corrupt",
        hint: refusal.hint,
      });
      // What doctor says: both refuse it, with the same hint.
      await expect(admin.install()).rejects.toMatchObject(refusal);
      await expect(admin.uninstall()).rejects.toMatchObject(refusal);
    }
    // The repair: the next install adopts the rigd that still serves, and both reports are clear.
    await rm(path, { recursive: true });
    expect(await admin.install()).toMatchObject({
      outcome: "installed",
      reachable: true,
    });
    expect((await admin.status()).warnings).toBeUndefined();
    expect(await installation()).toBeUndefined();
    expect(await admin.uninstall()).toMatchObject({ outcome: "uninstalled" });
  } finally {
    await admin.uninstall().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
}, 20000);

test("the daemon command prefers the PATH entry that resolves to the running executable", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-exec-"));
  try {
    await mkdir(join(root, "cellar"));
    await mkdir(join(root, "bin"));
    await mkdir(join(root, "other"));
    await symlink(process.execPath, join(root, "cellar", "bun"));
    await symlink(join(root, "cellar", "bun"), join(root, "bin", "bun"));
    await writeFile(join(root, "other", "bun"), "#!/bin/sh\n", { mode: 0o755 });
    expect(
      await stableExecutablePath(process.execPath, join(root, "bin")),
    ).toBe(join(root, "bin", "bun"));
    expect(
      await stableExecutablePath(process.execPath, join(root, "other")),
    ).toBe(process.execPath);
    expect(
      await stableExecutablePath(process.execPath, join(root, "empty")),
    ).toBe(process.execPath);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a startup lock a crashed startup left is taken; a live holder is refused with the lock named and the failure recorded", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-guard-"));
  const script = join(root, "child.ts");
  const guard = join(root, "daemon", "acquiring.lock");
  await mkdir(join(root, "daemon"), { recursive: true });
  await mkdir(join(root, "auth"));
  await writeFile(join(root, "auth", "control-plane.token"), "test-secret");
  await writeFile(
    script,
    `import { runDaemonHost } from ${JSON.stringify(join(import.meta.dir, "../src/daemon/host.ts"))}; await runDaemonHost({root:process.env.RIG_ROOT!,port:0,handle:async()=>({}),shutdown:async()=>{}});`,
  );
  const start = () =>
    Bun.spawn([process.execPath, script], {
      cwd: root,
      env: { ...process.env, RIG_ROOT: root },
      stdout: "ignore",
      stderr: "pipe",
    });
  const startsAndServes = async () => {
    const child = start();
    try {
      const deadline = Date.now() + 10000;
      let address: { pid: number } | undefined;
      while (!address && Date.now() < deadline) {
        address = await readFile(join(root, "daemon", "address.json"), "utf8")
          .then((text) => JSON.parse(text) as { pid: number })
          .catch(() => undefined);
        if (!address) await Bun.sleep(50);
      }
      expect(address).toMatchObject({ pid: child.pid });
      // Serving, it no longer holds the startup lock, and removed it.
      expect(await exists(guard)).toBe(false);
    } finally {
      child.kill();
      await child.exited;
    }
    await rm(join(root, "daemon", "address.json"), { force: true });
    await rm(join(root, "daemon", "owner.json"), { force: true });
  };
  try {
    // A crashed startup holds no lock, whatever its file records.
    for (const left of [
      JSON.stringify({
        pid: process.pid,
        startedAt: "Thu Jan  1 00:00:00 1970",
      }),
      JSON.stringify({ pid: 2147483647, startedAt: "x" }),
      "",
    ]) {
      await writeFile(guard, left);
      await startsAndServes();
    }
    // A live holder: refused, naming its pid and the lock.
    const held = await acquireProcessLock(guard);
    if (!("lock" in held)) throw new Error("refused");
    try {
      const child = start();
      expect(await child.exited).not.toBe(0);
      const stderr = await new Response(child.stderr).text();
      expect(stderr).toContain("DAEMON_START_LOCK");
      expect(stderr).toContain(guard);
      expect(stderr).toContain(`pid ${process.pid}`);
      expect(
        JSON.parse(
          await readFile(join(root, "daemon", "startup-failure.json"), "utf8"),
        ),
      ).toMatchObject({
        code: "DAEMON_START_LOCK",
        hint: expect.stringContaining(guard),
      });
      // The refused startup left the holder's lock alone.
      expect(JSON.parse(await readFile(guard, "utf8"))).toMatchObject({
        pid: process.pid,
      });
    } finally {
      await held.lock.release();
    }
    await startsAndServes();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);

test("install reports the daemon's own startup failure as soon as it is recorded instead of a generic timeout", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-startfail-"));
  const script = join(root, "child.ts");
  const guard = join(root, "daemon", "acquiring.lock");
  await mkdir(join(root, "daemon"), { recursive: true });
  const held = await acquireProcessLock(guard);
  if (!("lock" in held)) throw new Error("refused");
  await writeFile(
    script,
    `import { runDaemonHost } from ${JSON.stringify(join(import.meta.dir, "../src/daemon/host.ts"))}; await runDaemonHost({root:process.env.RIG_ROOT!,port:0,handle:async()=>({}),shutdown:async()=>{}});`,
  );
  const admin = new DaemonAdmin({
    root,
    command: [process.execPath, script],
    mode: "process",
    userHome: root,
  });
  try {
    const began = Date.now();
    const error = await admin.install().then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(Date.now() - began).toBeLessThan(4000);
    expect(error).toMatchObject({
      code: "DAEMON_START",
      message: expect.stringContaining(
        "Another startup owns the daemon acquisition lock",
      ),
      hint: expect.stringContaining(guard),
      details: { startup: { code: "DAEMON_START_LOCK" } },
    });
    expect(await admin.status()).toMatchObject({
      installed: false,
      running: false,
    });
  } finally {
    await held.lock.release();
    await admin.uninstall().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
}, 20000);
test("corrupt daemon records never mask a startup error, never block a clean release of this daemon's own records, and a corrupt lease with nothing running is reclaimed", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-corrupt-records-"));
  const script = join(root, "child.ts");
  const daemon = join(root, "daemon");
  await mkdir(daemon, { recursive: true });
  await writeFile(
    script,
    `import { runDaemonHost } from ${JSON.stringify(join(import.meta.dir, "../src/daemon/host.ts"))}; await runDaemonHost({root:process.env.RIG_ROOT!,port:0,handle:async()=>({}),shutdown:async()=>{}});`,
  );
  const start = () =>
    Bun.spawn([process.execPath, script], {
      cwd: root,
      env: { ...process.env, RIG_ROOT: root },
      stdout: "ignore",
      stderr: "pipe",
    });
  const awaitAddress = async (pid: number) => {
    const deadline = Date.now() + 10000;
    let address: { pid: number } | undefined;
    while (!address && Date.now() < deadline) {
      address = await readFile(join(daemon, "address.json"), "utf8")
        .then((text) => JSON.parse(text) as { pid: number })
        .catch(() => undefined);
      if (!address) await Bun.sleep(50);
    }
    expect(address).toMatchObject({ pid });
  };
  try {
    // No token: startup fails after the lease is taken, while address.json is corrupt.
    await writeFile(join(daemon, "address.json"), "null");
    let child = start();
    expect(await child.exited).not.toBe(0);
    let stderr = await new Response(child.stderr).text();
    expect(stderr).toContain("DAEMON_MISSING");
    expect(stderr).not.toMatch(/TypeError|SyntaxError/);
    await expect(readFile(join(daemon, "owner.json"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    expect(await readFile(join(daemon, "address.json"), "utf8")).toBe("null");
    await rm(join(daemon, "address.json"));

    // A corrupt lease with nothing running is reclaimed, and the new lease is valid.
    await mkdir(join(root, "auth"));
    await writeFile(join(root, "auth", "control-plane.token"), "test-secret");
    await writeFile(join(daemon, "owner.json"), "{broken");
    child = start();
    await awaitAddress(child.pid);
    expect(
      JSON.parse(await readFile(join(daemon, "owner.json"), "utf8")),
    ).toMatchObject({ pid: child.pid });

    // Records corrupted while running are left alone; this daemon still releases its own and exits cleanly.
    await writeFile(join(daemon, "owner.json"), "null");
    child.kill("SIGTERM");
    expect(await child.exited).toBe(0);
    await expect(readFile(join(daemon, "address.json"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    expect(await readFile(join(daemon, "owner.json"), "utf8")).toBe("null");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 20000);
test("rigd install replaces a reachable daemon recorded by another build of the same release and reports it; a current daemon is unchanged", async () => {
  const { RIG_BUILD, RIG_VERSION } = await import("../src/domain/version");
  const root = await mkdtemp(join(tmpdir(), "rig-admin-upgrade-"));
  const script = join(root, "child.ts");
  const hostModule = join(import.meta.dir, "../src/daemon/host.ts");
  await writeFile(
    script,
    `import { runDaemonHost } from ${JSON.stringify(hostModule)}; await runDaemonHost({root:process.env.RIG_ROOT!,handle:async()=>({ready:true}),shutdown:async()=>{},port:0});`,
  );
  const marker = join(root, "daemon", "install.json");
  const admin = new DaemonAdmin({
    root,
    command: [process.execPath, script],
    mode: "process",
    userHome: root,
  });
  const recordedPid = async () =>
    (
      JSON.parse(
        await readFile(join(root, "daemon", "address.json"), "utf8"),
      ) as { pid: number }
    ).pid;
  try {
    await admin.install();
    expect(JSON.parse(await readFile(marker, "utf8"))).toMatchObject({
      version: RIG_BUILD,
    });
    const first = await recordedPid();
    expect(await admin.install()).toMatchObject({ outcome: "unchanged" });
    expect(await recordedPid()).toBe(first);

    await writeFile(
      marker,
      JSON.stringify({
        mode: "process",
        command: [process.execPath, script],
        version: `${RIG_VERSION}+0000000ffff0`,
      }),
    );
    expect(await admin.status()).toMatchObject({
      installed: true,
      reachable: true,
      version: RIG_BUILD,
    });
    expect(await admin.install()).toMatchObject({
      outcome: "installed",
      reachable: true,
      replaced: { pid: first, version: `${RIG_VERSION}+0000000ffff0` },
      // This rigd answers no doctor report, which fails nothing.
      warnings: expect.arrayContaining([
        "Services with an old capture wrapper could not be listed: rigd returned an invalid response. Run rig doctor to see them.",
      ]),
    });
    expect(processExists(first)).toBe(false);
    expect(await recordedPid()).not.toBe(first);
    expect(JSON.parse(await readFile(marker, "utf8"))).toMatchObject({
      version: RIG_BUILD,
    });
    expect(await admin.status()).toMatchObject({
      installed: true,
      running: true,
      reachable: true,
      version: RIG_BUILD,
    });
  } finally {
    await admin.uninstall().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
}, 20000);
test("rigd install succeeds and warns when the rigd it started could not read which Services have an old capture wrapper", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-unlisted-"));
  const script = join(root, "child.ts");
  const hostModule = join(import.meta.dir, "../src/daemon/host.ts");
  await writeFile(
    script,
    `import { runDaemonHost } from ${JSON.stringify(hostModule)}; await runDaemonHost({root:process.env.RIG_ROOT!,handle:async()=>({ok:false,checks:[]}),shutdown:async()=>{},port:0});`,
  );
  const admin = new DaemonAdmin({
    root,
    command: [process.execPath, script],
    mode: "process",
    userHome: root,
  });
  try {
    expect(await admin.install()).toMatchObject({
      outcome: "installed",
      warnings: expect.arrayContaining([
        "Services with an old capture wrapper could not be listed: rigd could not read them. Run rig doctor to see them.",
      ]),
    });
  } finally {
    await admin.uninstall().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
}, 20000);
test("rigd install says nothing of old wrappers when it only adopts a rigd of another build", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-adopted-"));
  const script = join(root, "child.ts");
  const module = (name: string) =>
    JSON.stringify(join(import.meta.dir, "../src", name));
  await writeFile(
    script,
    `import { mock } from "bun:test"; import * as version from ${module("domain/version.ts")}; mock.module(${module("domain/version.ts")}, () => ({...version, RIG_BUILD: "1.2.0+older"})); const { runDaemonHost } = await import(${module("daemon/host.ts")}); await runDaemonHost({root:process.env.RIG_ROOT!,handle:async()=>({ok:true,checks:[]}),shutdown:async()=>{},port:0});`,
  );
  const admin = new DaemonAdmin({
    root,
    command: [process.execPath, script],
    mode: "process",
    userHome: root,
  });
  try {
    await admin.install();
    await rm(join(root, "daemon", "install.json"));
    const adopted = await admin.install();
    expect(adopted).toMatchObject({
      outcome: "installed",
      version: "1.2.0+older",
    });
    expect(JSON.stringify(adopted)).not.toContain("old capture wrapper");
  } finally {
    await admin.uninstall().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
}, 20000);
test("rigd install records the bun for source-file Tools, a different bun (or none) replaces the daemon so it runs with the new one, and finding none is a warning", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-bun-"));
  const script = await daemonScript(root);
  const marker = join(root, "daemon", "install.json");
  const admin = (bun?: string) =>
    new DaemonAdmin({
      root,
      command: [process.execPath, script],
      mode: "process",
      userHome: root,
      ...(bun ? { bun } : {}),
    });
  const recorded = async () =>
    JSON.parse(await readFile(marker, "utf8")) as { bun?: string };
  try {
    const first = await admin("/first/bin/bun").install();
    expect(first).toMatchObject({ outcome: "installed" });
    expect(first.warnings).toBeUndefined();
    expect((await recorded()).bun).toBe("/first/bin/bun");
    expect(await admin("/first/bin/bun").install()).toMatchObject({
      outcome: "unchanged",
    });
    expect(await admin("/second/bin/bun").install()).toMatchObject({
      outcome: "installed",
      replaced: { pid: expect.any(Number) },
    });
    expect((await recorded()).bun).toBe("/second/bin/bun");
    expect(await admin().install()).toMatchObject({
      outcome: "installed",
      replaced: { pid: expect.any(Number) },
      warnings: [expect.stringContaining("BUN_NOT_FOUND")],
    });
    expect(await recorded()).not.toHaveProperty("bun");
    // An adopted daemon's bun is unknown, so none is recorded and the next install with a bun replaces it.
    await rm(marker);
    expect(await admin("/third/bin/bun").install()).toMatchObject({
      outcome: "installed",
      warnings: [
        expect.stringContaining(
          "run rigd install again to restart it with /third/bin/bun",
        ),
      ],
    });
    expect(await recorded()).not.toHaveProperty("bun");
    expect(await admin("/third/bin/bun").install()).toMatchObject({
      outcome: "installed",
      replaced: { pid: expect.any(Number) },
    });
    expect((await recorded()).bun).toBe("/third/bin/bun");
  } finally {
    await admin()
      .uninstall()
      .catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
}, 20000);
test("status names a serving daemon of another build and tells the user to upgrade it", async () => {
  const { RIG_BUILD, RIG_VERSION } = await import("../src/domain/version");
  const { processStartTime } = await import("../src/daemon/process-identity");
  const root = await mkdtemp(join(tmpdir(), "rig-admin-skew-"));
  const instanceId = crypto.randomUUID();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () =>
      Response.json({
        instanceId,
        pid: process.pid,
        running: true,
        version: `${RIG_VERSION}+0000000ffff0`,
      }),
  });
  try {
    await mkdir(join(root, "daemon"));
    await mkdir(join(root, "auth"));
    await writeFile(join(root, "auth", "control-plane.token"), "secret");
    const owner = {
      pid: process.pid,
      instanceId,
      startedAt: await processStartTime(process.pid),
    };
    await writeFile(join(root, "daemon", "owner.json"), JSON.stringify(owner));
    await writeFile(
      join(root, "daemon", "address.json"),
      JSON.stringify({ ...owner, port: server.port }),
    );
    await writeFile(
      join(root, "daemon", "install.json"),
      JSON.stringify({
        mode: "process",
        command: [],
        version: `${RIG_VERSION}+0000000ffff0`,
      }),
    );
    const admin = new DaemonAdmin({
      root,
      command: [],
      mode: "process",
      userHome: root,
    });
    const status = await admin.status();
    expect(status).toMatchObject({
      installed: true,
      running: true,
      reachable: true,
      version: `${RIG_VERSION}+0000000ffff0`,
    });
    expect(status.warnings).toEqual([expect.stringContaining("rigd install")]);
    expect(status.warnings?.[0]).toContain("+0000000ffff0");
    expect(status.warnings?.[0]).toContain(RIG_BUILD);
    expect(renderResult("daemon-status", status)).toContain(
      `Version    ${RIG_VERSION}+0000000ffff0`,
    );
  } finally {
    server.stop(true);
    await rm(root, { recursive: true, force: true });
  }
});
test("SIGTERM lets an in-flight command finish and answer before the daemon closes its connections", async () => {
  const { DaemonClient } = await import("../src/daemon/client");
  const root = await mkdtemp(join(tmpdir(), "rig-admin-graceful-"));
  const script = join(root, "child.ts");
  await mkdir(join(root, "daemon"), { recursive: true });
  await mkdir(join(root, "auth"));
  await writeFile(join(root, "auth", "control-plane.token"), "test-secret");
  await writeFile(
    script,
    `import { runDaemonHost } from ${JSON.stringify(join(import.meta.dir, "../src/daemon/host.ts"))};
     await runDaemonHost({root:process.env.RIG_ROOT!,port:0,handle:async()=>{await Bun.sleep(1500);return {done:true};},shutdown:async()=>{}});`,
  );
  const child = Bun.spawn([process.execPath, script], {
    cwd: root,
    env: { ...process.env, RIG_ROOT: root },
    stdout: "ignore",
    stderr: "pipe",
  });
  try {
    const deadline = Date.now() + 10000;
    let address: { port: number } | undefined;
    while (!address && Date.now() < deadline) {
      address = await readFile(join(root, "daemon", "address.json"), "utf8")
        .then((text) => JSON.parse(text) as { port: number })
        .catch(() => undefined);
      if (!address) await Bun.sleep(50);
    }
    const client = new DaemonClient({
      port: address!.port,
      token: "test-secret",
    });
    const inFlight = client.command({ action: "up" });
    await Bun.sleep(300);
    child.kill("SIGTERM");
    expect(await inFlight).toEqual({ done: true });
    expect(await child.exited).toBe(0);
    await expect(
      readFile(join(root, "daemon", "address.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  } finally {
    child.kill();
    await child.exited;
    await rm(root, { recursive: true, force: true });
  }
}, 20000);

test("an unusable credential beside a live daemon is named by status and refuses install; with no daemon, install reissues it", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-token-"));
  const admin = new DaemonAdmin({
    root,
    command: [process.execPath, await daemonScript(root)],
    mode: "process",
    userHome: root,
  });
  const tokenPath = join(root, "auth", "control-plane.token");
  try {
    await admin.install();
    const issued = await readFile(tokenPath, "utf8");
    await writeFile(tokenPath, "");
    expect(await admin.status()).toMatchObject({
      running: true,
      reachable: false,
      warnings: [
        expect.stringContaining(
          `The daemon credential at ${tokenPath} is empty.`,
        ),
      ],
    });
    const refused = await admin.install().catch((error) => error);
    expect(refused).toMatchObject({ code: "DAEMON_UNREACHABLE" });
    expect(refused.message).toContain("credential");
    expect(refused.hint).toContain(tokenPath);
    expect(await readFile(tokenPath, "utf8")).toBe("");
    await writeFile(tokenPath, issued);
    await admin.uninstall();
    // No daemon runs now, so an empty credential left behind is simply replaced.
    await mkdir(join(root, "auth"), { recursive: true });
    await writeFile(tokenPath, "");
    expect(await admin.install()).toMatchObject({ outcome: "installed" });
    expect((await readFile(tokenPath, "utf8")).length).toBeGreaterThan(20);
    expect(await admin.status()).toMatchObject({ reachable: true });
  } finally {
    await admin.uninstall().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
}, 20000);
test("rigd install restarts a running rigd that serves the dashboard elsewhere than Host config now asks: another port, or none", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-dashboard-"));
  const script = join(root, "child.ts");
  const hostModule = join(import.meta.dir, "../src/daemon/host.ts");
  // A rigd serving the dashboard on 4280.
  await writeFile(
    script,
    `import { runDaemonHost } from ${JSON.stringify(hostModule)}; await runDaemonHost({root:process.env.RIG_ROOT!,handle:async()=>({ready:true}),shutdown:async()=>{},port:0,dashboard:"http://127.0.0.1:4280"});`,
  );
  const admin = (asked: string | undefined) =>
    new DaemonAdmin({
      root,
      command: [process.execPath, script],
      mode: "process",
      userHome: root,
      dashboard: async () => asked,
    });
  try {
    expect(await admin("http://127.0.0.1:4280").install()).toMatchObject({
      outcome: "installed",
      dashboard: "http://127.0.0.1:4280",
    });
    expect(await admin("http://127.0.0.1:4280").install()).toMatchObject({
      outcome: "unchanged",
    });
    for (const asked of ["http://127.0.0.1:5001", undefined])
      expect(await admin(asked).install()).toMatchObject({
        outcome: "installed",
        replaced: { pid: expect.any(Number) },
      });
  } finally {
    await admin(undefined)
      .uninstall()
      .catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
test("rigd status warns while the dashboard rigd runs is not served, saying why", async () => {
  const root = await mkdtemp(join(tmpdir(), "rig-admin-dashboard-down-"));
  const script = join(root, "child.ts");
  const hostModule = join(import.meta.dir, "../src/daemon/host.ts");
  const problem =
    "The dashboard exited with code 1, and another program holds 127.0.0.1:4280; rigd starts it again in 4 s.";
  await writeFile(
    script,
    `import { runDaemonHost } from ${JSON.stringify(hostModule)}; await runDaemonHost({root:process.env.RIG_ROOT!,handle:async()=>({ready:true}),shutdown:async()=>{},port:0,dashboard:"http://127.0.0.1:4280",dashboardProblem:()=>${JSON.stringify(problem)}});`,
  );
  const admin = new DaemonAdmin({
    root,
    command: [process.execPath, script],
    mode: "process",
    userHome: root,
    dashboard: async () => "http://127.0.0.1:4280",
  });
  try {
    await admin.install();
    expect(await admin.status()).toMatchObject({
      reachable: true,
      dashboard: "http://127.0.0.1:4280",
      warnings: [`Dashboard: ${problem}`],
    });
  } finally {
    await admin.uninstall().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
