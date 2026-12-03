# Rig Command Reference

Every command, argument, and flag of `rig` and `rigd`. The
[guide](rig-guide.md) explains what the commands do; this page is the map.

Every command answers `-h` and `--help`. `rig` and `rigd` also answer `-V` and
`--version`, and print help when run with no arguments.

## rig

```
rig
├─ init                             write rig.yaml and register the Project
│    --project <name>               identity (default: existing config, then repo name)
│    --path <path>                  repository to initialize (default ".")
│    --production-branch <branch>
│    --create-git                   run git init when the directory is not a repository
│    --domain <domain>              stable Target domain; Previews get <first label>-<name>
│    --service <name>  --command <command>  --port <port>  --healthcheck <test>
│    --tool <name>     --bin <path>     --tool-build <command>
│
├─ list                             all Projects on this Host
│    --json
├─ status                           all Targets of one Project
│    --project <name>   --json
├─ doctor                           Host checks, plus Project checks when in one
│    --project <name>   --json
├─ config                           show the validated rig.yaml and its path
│    --project <name>   --json
├─ activity [operation]             what Rig did, newest last, or one Operation by id (looked up on the whole Host)
│    --project <name>               another Project's (default: the one this directory is in)
│    --all                          every Project's, and rigd's own administration
│    --target <name>                only this Target's: working, stable or a Preview's name
│    --action <action>              only this action, such as deploy, crash or job
│    --outcome <outcome>            only this outcome, such as failed
│    --since <time>  --until <time> 1h, 15m, 2d … back from now, or an ISO time with a zone
│    --lines <count>                default 20, at most 10000, counted after filtering
│    --json                         one record per line (JSON Lines)
├─ monitor                          CPU and memory of one Project, redrawn every sample on a terminal
│    --project <name>
│    --all                          every Project, Rig itself and the Host's total
│    --since <time>  --until <time> the window the median and peak cover (default: the last 1h);
│                                   a duration back from now or an ISO time; with --until it prints once
│    --json                         print the report once
│
├─ deploy [target] [branch]         target: "stable" (default) or "preview"
│    --project <name>
│    --force                        redeploy the same Commit
│    --no-up                        deploy without starting
│    --deployment <name>            name the Preview yourself; other commands select it by this name
│
├─ up      [target] [branch]        target: "working" (default), "stable" or "preview"
├─ restart [target] [branch]
├─ down    [target] [branch]
│    --project <name>   --deployment <name>
│    --destroy                      down only: delete a Preview and its own data
│    --kill                         down and restart: skip stop_timeout (SIGTERM, SIGKILL after 1.5 s),
│                                   and cut short a stop already running on the Target
│
├─ run <job> [target] [branch]      start a scheduled job now; target: "stable" (default), "working" or "preview"
│    --project <name>   --deployment <name>
│
├─ backup
│  ├─ list [job] [target] [branch]  kept backups, each job's newest first: time, size, the run that made them;
│  │                                every Target's unless one is named
│  │    --project <name>   --deployment <name>   --json
│  └─ restore <job> <id|latest> [target] [branch]
│                                   run the job's backup.restore once against a backup, then wait;
│                                   target: "stable" (default), "working" or "preview"
│       --project <name>   --deployment <name>
│       --yes                       restore without asking
│
├─ logs [target] [branch]
│    --project <name>   --deployment <name>
│    --follow                       stream until interrupted, after the matching history
│    --lines <count>                default 50, at most 10000, counted after filtering
│    --service <name>               only this Service's, Tool's or job's lines, or setup's; repeatable
│    --stream stdout|stderr         only this stream
│    --since <time>  --until <time> 1h, 15m, 2d … back from now, or an ISO time with a zone;
│                                   --until cannot be combined with --follow
│    --full                         print every line whole (default: shortened past 2,000 characters)
│    --json                         one entry per line (JSON Lines)
│
├─ rename <name>                    new identity, 1 to 128 characters, not one a registered Project has in
│                                   any case; the Project must be stopped; its env files move with it
│    --project <name>               current identity
├─ repoint <path>                   new repository path; the Project must be stopped
│    --project <name>
├─ forget <name>                    drop a stopped Project's registration and withdraw its routes; its Tools stay
│
├─ proxy                            Rig's own Caddy: its job and every served hostname, proxy.routes included
│    --json
│  ├─ reload                        withdraw routes whose Target no longer exists, then apply Host config's proxy
│  │                                section (proxy.routes, ports, certificates) as it is now; without Rig's own
│  │                                Caddy it only withdraws
│  ├─ verify                        TLS handshake per served hostname; exits 1 when any is not ready
│  │   --port <port>                default: the HTTPS port Caddy last accepted, not a pending
│  │                                proxy.ports.https edit; that setting when none was recorded
│  │   --wait <seconds>             keep checking failing hostnames this long
│  │   --staging-ok                 accept certificates from a staging CA
│  │   --json                       { ready, hostnames, error? }; still exits 1 when not ready
│  └─ token                         store the DNS API token read from a pipe (pbpaste | rig proxy token)
│
├─ dns                              your Cloudflare records, with the proxy's token (ADR 0018)
│  ├─ list [zone]                   every zone's records, and where each served hostname points. A zone it cannot
│  │                                read is warned of (--json: unreadableZones) and it exits 0, unless none can be
│  │                                read. A named zone reads only that zone, not its child zones (another only to
│  │                                follow a CNAME), and exits 1 when that zone cannot be read
│  │   --json
│  ├─ set <name> <type> <content>   create, or change the one A/AAAA/CNAME of that name; TXT/MX/CAA add one
│  │   --ttl <seconds|auto>         default: the record's own, else auto
│  │   --proxied / --no-proxied     A, AAAA, CNAME only
│  │   --priority <number>          MX (default: 0 for a null MX, else the record's own, else 10)
│  │   --comment <text>
│  │   --add                        add another record of that name and type
│  │   --replace                    TXT, MX, CAA: change the one record there instead of adding
│  │   --zone <zone>                makes the name relative to this zone (needed for a dotted one)
│  │   -y, --yes                    write without asking (required without a terminal)
│  └─ delete <name> <type>          delete the record of that name and type
│      --content <content>          pick one of several
│      --zone <zone>
│      -y, --yes
│
└─ help [command...]                for example: rig help backup restore
```

## rigd

```
rigd
├─ install                          install and verify the daemon, and Rig's Caddy with a proxy section;
│                                   with daemon.start: boot, prints one sudo line per system job, once
├─ status                           installed, running, reachable
├─ upgrade [version]                install the latest release (or the one named, to roll back) through
│                                   that release's install script: rig, rigd and the dashboard; an
│                                   installed release missing any of them, or rigd serving it, again
│    --check                        only say whether that release differs from the one installed, or
│                                   is installed incompletely
├─ uninstall                        refused while Targets run or await recovery; prints the sudo
│                                   line that removes a system job
└─ capture <request-file>           internal; see below
```

`rigd capture` is not a user command. `rigd`'s child supervisor runs
`rigd capture <request-file>` for each Service, and for each run of a job
(scheduled, `rig run` or `rig backup restore`), instead of its own command. The
wrapper starts it as its child, writes its output to the Target logs, and
records its status and exit, so how it ended is known even when `rigd` was not
there to see it. The request file is a small JSON document `rigd` writes for
it: its command, working directory, environment, and log directory.

## Behavior The Tree Does Not Show

- Target names are fixed: `working`, `stable`, and `preview <branch>` (or
  `preview --deployment <name>` for one deployed with its own name) for a
  Preview. The word after `preview` is a Branch, with one exception: with no
  job before it, `rig backup list preview stable` (or `preview working`) lists
  the job `preview` in that Target. List a whole Preview of a Branch named
  `stable` or `working` by its name, `rig backup list preview --deployment
<name>`; `rig status` shows each Preview's name.
- `backup` and `dns` without a subcommand print their help, as `rig` does.
- A hint that names a command for a Target gives it whole, with the Target's own
  selector and `--project` for the Project it is about, so it works from any
  directory (and from Activity or the dashboard). A usage error retypes your
  command corrected, with `--project` only when you gave it.
- `up`, `down`, `restart`, and `logs` without a Target act on `working`;
  `deploy` without one deploys `stable`. A Preview is never a default. `rig
status` takes no Target.
- A Target must be on in `rig.yaml` (`targets.<name>: true` or a settings map;
  without a `targets` key every Target is off). `up`, `restart`, `deploy`, and
  `logs` of a never-run Target refuse an off one with `TARGET_OFF`, naming the
  line to add; `down`, `logs` and `status` still reach one that is off but
  recorded, and `doctor` names the line that turns it back on.
- `deploy` defaults `[branch]` to the Production branch for the stable Target
  and to the current Branch for `preview`. The stable Target accepts only the
  Production branch; `preview` refuses it.
- Deploying the Commit that is already deployed does nothing without `--force`.
- A deploy's line says what it did with each Service, and its Activity entry
  says the same:
  `melody stable deployed main@470a510 (was 83496f8): restarted api (files), db (definition); kept search`.
  `started` names a Service new to the plan. Each restart gives its reason:
  `definition`, `environment`, `files`, `dependency <Service>`, `unhealthy`,
  `not-running`, `unobserved`, `unrecorded`, or `requested` (`--force`). A
  `--no-up` deploy starts nothing, so its line has no such part.
- `--project` is needed only outside the Project's repository.
- Reads take `--json`; actions do not. `list`, `status`, `doctor`, `config`,
  `monitor`, `proxy`, `proxy verify`, `dns list` and `backup list` print one
  JSON document;
  `activity` and `logs` print JSON Lines, one record per line, for a file a
  program reads record by record. An action (`deploy`, `up`, `down`,
  `restart`, `run`, `backup restore` and the rest) answers with its exit code
  and a line saying what it did. [Output for programs](#output-for-programs)
  is the contract a program reading them can rely on.
- `down`, `status`, `logs` and `activity` run where `rig.yaml` cannot be read
  (an unknown field, broken YAML, or the file removed) still reach the Project
  registered there, as `--project` does: `down` stops the recorded Target and
  warns that it was stopped as recorded, with the config's problem. The
  Project reached is the nearest one registered around the directory, never
  one above it or outside its repository: in a Project registered inside
  another whose `rig.yaml` is gone, it is the inner one, and an unregistered
  inner `rig.yaml` that fails is refused rather than answered for by the outer
  one. `up`, `restart`, `deploy` and the rest still fail on the config.
- `activity` and `logs` print a bounded number of records (20 and 50 by
  default) and say on stderr when they left matching ones out, such as
  `showing 20 of 340 records; --lines or --until to see more`, so stdout redirected to a
  file holds only the records. `logs` shortens a line past 2,000 characters,
  ending it `… (61,440 more characters)` (in JSON, the entry's `omitted`);
  `--full` prints it whole.
- `run` starts one run of a job from `jobs` in `rig.yaml` and answers once it
  started; it never waits for the run to end. Without a Target it means
  `stable`, where jobs are scheduled by default; it runs the job in any Target
  that is on and deployed, whatever the job's `targets` schedule. It is refused with `JOB_RUNNING` while a
  run of the job is going (runs never overlap), with `JOB_UNKNOWN` for a job the
  Target's plan does not have (the hint names the jobs it has, or the command
  that plans it again), with `JOB_UNAVAILABLE` for a stopped Target, and with
  `TARGET_OFF` for an off Target. `down` and `down --destroy` fail with
  `JOB_STOP_UNVERIFIED` when a job run cannot be confirmed stopped; `down`
  still stops the Services first, and `--destroy` changes nothing. `down` withholds
  the Target's routed paths before it stops anything, so its hostnames answer
  `503` and never reach a program that takes a freed port; when Rig's Caddy
  cannot be made to, `down` stops nothing and fails `ROUTE_WITHHOLD`. `status` lists each
  Target's jobs with their last and next run, `activity` has one `job` entry
  per ended run, and `logs --service <job>` reads a job's output.
- `backup list` and `backup restore` work on backup jobs (`backup:` under a
  job, ADR 0017). `run` of a backup job makes a backup as the schedule does.
  `backup restore` resolves `latest`, asks for confirmation unless `--yes`
  (refused with `RESTORE_CONFIRMATION` without a terminal), starts the job's
  `restore` command as a run of the job, and waits for it to end: it exits 1
  with `RESTORE_FAILED` unless it succeeded, and Ctrl-C stops only the wait.
  It is refused with `JOB_RUNNING` while a run or restore of the job goes,
  `BACKUP_NO_RESTORE` for a job without `restore`, `BACKUP_NOT_CONFIGURED`
  for a job without `backup`, `BACKUP_UNKNOWN` for an id that is not kept,
  `BACKUP_EXPIRED` for one the retention of a run that just ended let go, and
  `BACKUP_MISSING` for a backup whose directory was deleted. It never stops
  Services.
- `status` runs no health check for a Service with a `healthcheck`: it shows
  the result `rigd`'s ongoing checks cached, such as
  `web  healthy · checked 12s ago` or
  `api  unhealthy 3/3 · HTTP 503 · restarted 1 time`. `doctor` reports an
  unhealthy Service from the same result. Becoming unhealthy, becoming
  healthy again, and each health restart are in `rig activity`.
- `status` marks a running Service whose capture wrapper runs an older `rigd`'s
  code, and `doctor` lists every one on the Host with the `restart` command for
  its Target, which restarts every Service of that Target. It is advice:
  `doctor` still passes. In JSON it is `oldWrapper` on the Service in `status`,
  and `oldWrappers` in `doctor`: one entry per Target, with its `project`,
  `target`, `services` and `restart` command. `oldWrappers` is empty when there
  are none, and absent when `rigd` could not read them in time.
- `--destroy` is its own confirmation; there is no prompt and no `--yes`.
- `forget` withdraws every route the Project's Targets publish before it drops
  the registration. When one cannot be withdrawn it is refused with the proxy's
  code (`PROXY_UNREACHABLE`, `ROUTE_RELOAD`, …) and changes nothing; run it
  again once the hint's fix is done. A route whose Target no longer exists is
  withdrawn when rigd starts, before a `deploy`, `up` or `restart` publishes a
  route, and by `rig proxy reload`; `doctor` names one as `route-owners`. When
  `providers.caddy.caddyfile` puts the route file outside `RIG_ROOT`, where
  another root may write too, only `rig proxy reload` withdraws them.
- `forget` leaves the Project's Tools in `<RIG_ROOT>/bin`, where they keep
  running, and names them in a warning. Dropping the registration releases
  them: the next `deploy`, `up` or `restart` that publishes a Tool of the same
  name, from any Project (`rig` and `rigd`: only the repository that published
  them, identified by its root commits), replaces it,
  unless its bytes changed since Rig published it (`ARTIFACT_CHANGED`; move or
  delete the file, except `rig` and `rigd`: never move or delete those, but put
  back the bytes Rig recorded by renaming a copy over them). `doctor` names a Tool whose Target no longer exists as
  `tool-owners`, failing only for a changed one.
- `logs --service` takes a Service, Tool or job name from `rig.yaml`, or `setup`
  for dependency installation; an unknown name fails as `USAGE` and lists the
  Target's names. `--since` and `--until` are inclusive, and leave out lines
  with no recorded time (the files launchd wrote for a job under an older
  Rig). A time is a duration back from now (`90s`, `15m`, `1h`, `2d`, `1w`, or
  combined as `1h30m`) or an ISO time with a zone (`2026-09-28T03:00:00Z`,
  `2026-09-28T05:00:00+02:00`). How much history exists to filter depends on
  the Host `logs` settings (see the guide's Logs section).
- `init` writes one Service (`--service` with `--command`) or one Tool (`--tool`
  with `--bin`). The Service gets one port, `http`, so a `--domain` routes to it
  without a `proxy` line, and `--healthcheck` becomes its `healthcheck.test` (the
  old `--ready` is refused with that hint). A Tool's `bin` is the executable's path inside the
  repository; Rig copies it into `<RIG_ROOT>/bin` as `<tool>` for the stable
  Target, `<tool>-dev` for the working Target and `<tool>-<preview name>` for a
  Preview, so it must be
  self-contained or name its checkout itself (`dirname "$0"` is
  `<RIG_ROOT>/bin`). A source file (`.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`,
  `.cjs`) is published instead as a shim that runs it in place with the bun
  `rigd install` recorded, so its relative imports resolve.
- `RIG_ROOT` is the only environment switch: an absolute path, `~/.rig` by
  default. There are no `--state-root` or `--config` overrides.

## Output For Programs

What a read prints with `--json` is meant to be parsed. A program can rely on
this:

- Stdout holds only the report: one JSON document, or for `activity` and
  `logs` one JSON object per line. What a read left out
  (`showing 20 of 340 records`) and progress go to stderr.
- An empty result is a report: `{"projects":[]}`, or no lines at all from
  `activity` and `logs`. It exits 0.
- A failed read prints one `{"error":{"code","message","hint"}}` document on
  stdout instead, and exits non-zero; for JSON Lines it comes after the last
  whole record, and is the last line. This holds for every failure, including
  one before the command could run, such as a `RIG_ROOT` that is not a
  directory or cannot be written. `operationId` and `diagnosticPath` appear
  only for an internal fault. Text mode prints the message and hint on stderr.
- rig checks each reply from rigd against the report it expects, so a reply
  from a mismatched or faulty rigd fails as `DAEMON_PROTOCOL` with exit 1,
  never as a partial, empty or `null` report. A reply that never arrived whole
  is not that: past the read's deadline it fails as `DAEMON_TIMEOUT`, whether
  or not rigd had begun answering, and a connection that closes part-way
  through it fails as `DAEMON_INTERRUPTED`.
- Exit 0: the report is complete. Exit 1: the read failed (`doctor` also exits
  1 when a check failed, with its whole report on stdout). Exit 130: it was
  interrupted. Ctrl-C or SIGTERM before rigd answered prints a `CANCELLED`
  error saying nothing was printed; a second Ctrl-C while `rig` still waits
  for a reader to take its output gives up on the rest, which may cut the
  last line, so a program must treat any exit but 0 (and 1 from `doctor`) as
  an incomplete report.
- A slow reader gets every byte: `rig` waits while the pipe is full rather than
  failing or cutting a record, and exits only once its reader took everything.
  A reader that goes away (`| head`) ends the command with its usual exit; a
  `logs --follow` notices it at its next poll. A write that fails for any other
  reason (a full disk, a file size limit, a stdout not open for writing) ends
  it with exit 1 and a message on stderr saying its output is incomplete (with
  the error, such as `EFBIG`), and nothing is added to what stdout already
  holds.
- `logs --follow` has no end of its own. Ctrl-C, SIGTERM or the reader going
  away end it with exit 0, always after a whole record; rigd failing ends it
  with an error line and exit 1.

`status` and `list` name what they report by stable id: a Project's `id` in
`list` and `projectId` in `status`, and each Target's `id` in `status`, the same
`projectId` and `targetId` as `monitor`'s series. A Preview destroyed and created
again under its name has a new `id`, so its series and its earlier one's can be
told apart; a Target only `rig.yaml` names yet has none.

`status` also says what `rigd` would refuse as things stand, with the `code`,
`message` and `hint` the command fails with. `targets[].refusals` is keyed by
`up`, `restart`, `deploy`, `run` and `restore`; the report's own `refusals` by
`rename`, `repoint` and `forget`, and is left out of a status narrowed to one
Target. A command not listed can still fail for what only running it finds out,
such as a run of the job already going, and the state can change before the command
runs: `rigd` decides again then.

Compatibility: the fields each read prints are the contract. Fields are added,
never renamed, retyped or removed within a major version, so a program must
ignore fields it does not know and treat an optional field as possibly
absent. Open vocabularies (an Activity
`action` or `outcome`, Caddy's `state`, a DNS `verdict`) can gain words. Times
are ISO 8601 in UTC (`Z`) except `monitor`, whose times are Unix seconds;
`durationMs` is milliseconds and memory is bytes. Use `rig` and `rigd` of the
same version; the output carries no schema version of its own.
